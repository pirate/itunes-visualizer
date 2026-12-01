#!/usr/bin/env python3
"""Inspect installed Music C++ RTTI, authenticated vtables, and sampled functions.

This reads Apple's binary without modifying or attaching to the running app.
The system dyld_info tool decodes chained fixups because on-disk arm64e pointers
contain authentication and relocation metadata, not ordinary virtual addresses.
Original disassembly and machine-readable tables are written under local/.
"""
import argparse
from bisect import bisect_right
from collections import defaultdict
import hashlib
from pathlib import Path
import re
import struct
import subprocess

DEFAULT_BINARY = Path('/System/Applications/Music.app/Contents/MacOS/Music')


class MachO:
    def __init__(self, path, architecture):
        raw = path.read_bytes()
        self.sha256 = hashlib.sha256(raw).hexdigest()
        if raw[:4] == b'\xca\xfe\xba\xbe':
            count = struct.unpack_from('>I', raw, 4)[0]
            wanted = {'arm64': 0, 'arm64e': 2, 'arm64e.x1': 12}[architecture]
            matches = []
            for index in range(count):
                cpu, subtype, offset, size, _ = struct.unpack_from('>5I', raw, 8 + index * 20)
                if cpu == 0x100000c and subtype & 0xffffff == wanted:
                    matches.append((offset, size))
            if len(matches) != 1:
                raise ValueError(f'Expected one {architecture} slice, found {len(matches)}')
            offset, size = matches[0]
            raw = raw[offset:offset + size]
        if raw[:4] != b'\xcf\xfa\xed\xfe':
            raise ValueError('Expected a little-endian 64-bit Mach-O')
        self.data = raw
        self.segments, self.sections = [], []
        commands = struct.unpack_from('<I', raw, 16)[0]
        position = 32
        for _ in range(commands):
            command, size = struct.unpack_from('<II', raw, position)
            if size < 8 or position + size > len(raw):
                raise ValueError('Invalid Mach-O load command bounds')
            if command == 0x19:
                name, va, length, offset, file_size = struct.unpack_from('<16s4Q', raw, position + 8)
                name = name.rstrip(b'\0').decode()
                self.segments.append((name, va, length, offset, file_size))
                nsects = struct.unpack_from('<I', raw, position + 64)[0]
                for index in range(nsects):
                    field = position + 72 + index * 80
                    section, segment, address, section_size = struct.unpack_from('<16s16sQQ', raw, field)
                    self.sections.append((segment.rstrip(b'\0').decode(), section.rstrip(b'\0').decode(), address, section_size))
            position += size
        self.base = next(va for name, va, *_ in self.segments if name == '__TEXT')
        self.code = next((va, va + size) for seg, sect, va, size in self.sections if (seg, sect) == ('__TEXT', '__text'))

    def legacy_bindings(self):
        """Decode bind opcodes when a Mach-O predates chained fixups."""
        position = 32
        info = None
        for _ in range(struct.unpack_from('<I', self.data, 16)[0]):
            command, size = struct.unpack_from('<II', self.data, position)
            if command in (0x22, 0x80000022):
                info = struct.unpack_from('<12I', self.data, position)
            position += size
        if info is None:
            return None
        bindings = {}
        # dyld_info on macOS 27.2 prints wrong symbol names for G-Force's four
        # weak binds, overwriting operator new/delete with Foundation objects.
        # Decode the stream's own names instead; native dladdr confirms them.
        for start, size, lazy in [(info[4], info[5], False), (info[6], info[7], False), (info[8], info[9], True)]:
            data = self.data[start:start + size]
            cursor, segment, offset, symbol, addend, kind = 0, 0, 0, '', 0, 1

            def leb(signed=False):
                nonlocal cursor
                value, shift = 0, 0
                while True:
                    byte = data[cursor]; cursor += 1
                    value |= (byte & 127) << shift
                    shift += 7
                    if not byte & 128:
                        return value - (1 << shift) if signed and byte & 64 else value

            def bind():
                if kind != 1 or addend:
                    raise ValueError('Unsupported legacy bind type or addend')
                # Linkers encode backwards address deltas as wrapping uint64
                # ULEBs. Match dyld's arithmetic before indexing the segment.
                address = self.segments[segment][1] + (offset & 0xffffffffffffffff)
                bindings[address] = 'import/' + symbol

            while cursor < len(data):
                byte = data[cursor]; cursor += 1
                opcode, immediate = byte & 240, byte & 15
                if opcode == 0:
                    if not lazy:
                        break
                    segment, offset, symbol, addend, kind = 0, 0, '', 0, 1
                elif opcode in (0x10, 0x30):
                    pass  # Library ordinals do not change a symbol's host ABI.
                elif opcode == 0x20:
                    leb()
                elif opcode == 0x40:
                    end = data.index(0, cursor)
                    symbol = data[cursor:end].decode(); cursor = end + 1
                elif opcode == 0x50:
                    kind = immediate
                elif opcode == 0x60:
                    addend = leb(True)
                elif opcode == 0x70:
                    segment, offset = immediate, leb()
                elif opcode == 0x80:
                    offset += leb()
                elif opcode == 0x90:
                    bind(); offset += 8
                elif opcode == 0xa0:
                    bind(); offset += leb() + 8
                elif opcode == 0xb0:
                    bind(); offset += immediate * 8 + 8
                elif opcode == 0xc0:
                    count, skip = leb(), leb()
                    for _ in range(count):
                        bind(); offset += skip + 8
                else:
                    raise ValueError(f'Unsupported legacy bind opcode {opcode:#x}')
        return bindings

    def offset(self, address):
        for _, va, _, offset, size in self.segments:
            if va <= address < va + size:
                return offset + address - va
        raise ValueError(f'Address {address:#x} is not file-backed')

    def string(self, address):
        offset = self.offset(address)
        end = self.data.find(b'\0', offset, offset + 4096)
        if end < 0:
            raise ValueError('Unterminated string')
        return self.data[offset:end].decode('utf-8')

    def uint32(self, address):
        return struct.unpack_from('<I', self.data, self.offset(address))[0]

    def objc_selectors(self, fixups):
        """Resolve selector references in the linker's ARM64 Objective-C stubs."""
        selectors = {}
        for segment, section, address, size in self.sections:
            if (segment, section) != ('__TEXT', '__objc_stubs'):
                continue
            for stub in range(address, address + size, 32):
                page_instruction, load_instruction = self.uint32(stub), self.uint32(stub + 4)
                # These stubs load x1 (the Objective-C selector argument) with
                # ADRP/LDR before tail-calling objc_msgSend. Decode only that
                # verified instruction form; unfamiliar stubs remain unnamed.
                if page_instruction & 0x9f00001f != 0x90000001 or load_instruction & 0xffc003ff != 0xf9400021:
                    continue
                immediate = ((page_instruction >> 5) & 0x7ffff) << 2 | ((page_instruction >> 29) & 3)
                if immediate & (1 << 20):
                    immediate -= 1 << 21
                reference = (stub & ~0xfff) + (immediate << 12) + ((load_instruction >> 10) & 0xfff) * 8
                target = fixups.get(reference)
                if isinstance(target, int):
                    selectors[stub] = self.string(target)
        return selectors


def command_output(args):
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('binary', nargs='?', type=Path, default=DEFAULT_BINARY)
    parser.add_argument('--arch', choices=['arm64', 'arm64e', 'arm64e.x1'], default='arm64e')
    parser.add_argument('--output', type=Path, default=Path('local/music'))
    parser.add_argument('--sample', type=Path)
    parser.add_argument('--address', action='append', default=[], help='Image-relative offset to inspect (repeatable)')
    parser.add_argument('--class-regex', default='TForce|Deltafield|Wave[Ff]orm|ParticleFunctor|ColorMap|CLUT|Visualizer|Renderer|Metal')
    parser.add_argument('--disassemble', action='store_true', help='Extract original functions containing --address offsets')
    parser.add_argument('--image', type=Path, help='Write mapped segments with decoded rebases for an ARM64 interpreter')
    args = parser.parse_args()
    image = MachO(args.binary, args.arch)
    args.output.mkdir(parents=True, exist_ok=True)
    products = {}
    for mode in ('fixups', 'function_starts', 'objc'):
        products[mode] = command_output(['xcrun', 'dyld_info', '-arch', args.arch, '-' + mode, str(args.binary)])
        (args.output / (mode.replace('_', '-') + '.txt')).write_text(products[mode])
    fixups, reverse = {}, defaultdict(list)
    for line in products['fixups'].splitlines():
        # Older ARM64 bundles use lazy symbol pointers instead of chained
        # authenticated imports. Both need the same host binding in WebAssembly.
        match = re.search(r'(0x[0-9A-Fa-f]+)\s+((?:(?:auth|lazy)-)?(?:rebase|bind))\s+(.+)', line)
        if not match:
            continue
        source, kind, target = int(match[1], 16), match[2], match[3]
        if kind.endswith('rebase'):
            target = int(target.split()[0], 16)
            reverse[target].append(source)
        fixups[source] = target

    legacy = image.legacy_bindings()
    if legacy is not None:
        fixups = {address: target for address, target in fixups.items() if isinstance(target, int)}
        fixups.update(legacy)

    if args.image:
        # A flat interpreter needs the same segment layout and rebased pointers
        # that dyld supplies. Instruction bytes remain untouched. Imported symbols
        # are left null until the host provides their actual ABI implementation.
        end = max(va + length for name, va, length, _, _ in image.segments if name != '__PAGEZERO')
        mapped = bytearray(end - image.base)
        for name, va, _, offset, size in image.segments:
            if name != '__PAGEZERO' and size:
                mapped[va-image.base:va-image.base+size] = image.data[offset:offset+size]
        imports = ['address\tsymbol']
        for address, target in fixups.items():
            if isinstance(target, int):
                struct.pack_into('<Q', mapped, address-image.base, target)
            else:
                struct.pack_into('<Q', mapped, address-image.base, 0)
                imports.append(f'{address:#x}\t{target}')
        args.image.parent.mkdir(parents=True, exist_ok=True)
        args.image.write_bytes(mapped)
        args.image.with_suffix('.imports.tsv').write_text('\n'.join(imports) + '\n')

    classes = {}
    for address, target in fixups.items():
        if not isinstance(target, str) or 'class_type_info' not in target:
            continue
        name_address = fixups.get(address + 8)
        if not isinstance(name_address, int):
            continue
        # libc++abi marks non-unique RTTI names with the high pointer bit. This
        # flag belongs to type_info, so remove it only for the name lookup.
        mangled = image.string(name_address & 0x7fffffffffffffff)
        match = re.fullmatch(r'(\d+)([A-Za-z_][A-Za-z_0-9]*)', mangled)
        if not match or len(match[2]) != int(match[1]):
            continue
        bases = []
        if '__si_class_type_info' in target:
            bases = [fixups.get(address + 16)]
        elif '__vmi_class_type_info' in target:
            count = image.uint32(address + 20)
            if count > 1024:
                raise ValueError('Unexpected C++ base count')
            bases = [fixups.get(address + 24 + index * 16) for index in range(count)]
        classes[address] = {'name': match[2], 'bases': bases, 'vtables': []}

    methods = defaultdict(list)
    for address, info in classes.items():
        for reference in reverse[address]:
            pointer = reference + 8
            slots = []
            # A typeinfo reference is a vtable header only when followed by code
            # pointers. Base-class RTTI references point to data, so are excluded.
            while True:
                target = fixups.get(pointer + 8 * len(slots))
                if isinstance(target, int) and image.code[0] <= target < image.code[1]:
                    slots.append(target)
                elif isinstance(target, str) and '__cxa_pure_virtual' in target:
                    slots.append(target)
                else:
                    break
            if slots:
                info['vtables'].append((pointer, slots))
                for slot, target in enumerate(slots):
                    if isinstance(target, int):
                        methods[target].append(f"{info['name']} vtable {pointer:#x} slot {slot}")

    selected = {address for address, info in classes.items() if re.search(args.class_regex, info['name'])}
    # Include descendants such as EchoFunctor whose names omit their role.
    while True:
        extended = selected | {address for address, info in classes.items() if any(base in selected for base in info['bases'])}
        if extended == selected:
            break
        selected = extended
    class_lines = ['class\ttypeinfo\tbases']
    vtable_lines = ['class\tvtable\tslot\tfunction']
    for address in sorted(selected, key=lambda value: classes[value]['name']):
        info = classes[address]
        bases = [classes.get(base, {}).get('name', hex(base) if isinstance(base, int) else str(base)) for base in info['bases']]
        class_lines.append(f"{info['name']}\t{address:#x}\t{'; '.join(bases)}")
        for pointer, slots in info['vtables']:
            for slot, target in enumerate(slots):
                vtable_lines.append(f"{info['name']}\t{pointer:#x}\t{slot}\t{hex(target) if isinstance(target, int) else target}")
    (args.output / 'classes.tsv').write_text('\n'.join(class_lines) + '\n')
    (args.output / 'vtables.tsv').write_text('\n'.join(vtable_lines) + '\n')

    starts = sorted(int(match[1], 16) for match in re.finditer(r'^\s+(0x[0-9A-Fa-f]+)\s', products['function_starts'], re.MULTILINE))
    objc = {int(match[1], 16): match[2] for match in re.finditer(r'^\s+(0x[0-9A-Fa-f]+)\s+([-+]\[.+\])$', products['objc'], re.MULTILINE)}
    # Local Objective-C classes must execute their own IMPs. Export their native
    # allocation sizes and method addresses so the host only supplies OS classes.
    objc_classes = ['address\tclass\tinstance_size\tsuperclass']
    for _, section, address, size in image.sections:
        if section != '__objc_classlist':
            continue
        for entry in range(address, address + size, 8):
            cls = fixups.get(entry)
            if not isinstance(cls, int):
                continue
            ro = fixups.get(cls + 32)
            if not isinstance(ro, int):
                continue
            ro &= ~7
            name_address = fixups.get(ro + 24)
            if not isinstance(name_address, int):
                continue
            name = image.string(name_address)
            instance_size = image.uint32(ro + 8)
            superclass = fixups.get(cls + 8, 0)
            superclass = hex(superclass) if isinstance(superclass, int) else superclass
            objc_classes.append(f'{cls:#x}\t{name}\t{instance_size}\t{superclass}')
    (args.output / 'objc-classes.tsv').write_text('\n'.join(objc_classes) + '\n')
    objc_methods = ['class\tkind\tselector\taddress']
    for address, method in objc.items():
        match = re.fullmatch(r'([-+])\[([^ ]+) (.+)\]', method)
        if match:
            objc_methods.append(f'{match[2]}\t{match[1]}\t{match[3]}\t{address:#x}')
    (args.output / 'objc-methods.tsv').write_text('\n'.join(objc_methods) + '\n')
    requested = {image.base + int(value, 0) for value in args.address}
    sampled = set()
    if args.sample:
        sampled = {image.base + int(match[1], 16) for match in re.finditer(r'\(in Music\)\s+load address 0x[0-9a-f]+ \+ (0x[0-9a-f]+)', args.sample.read_text())}
    rows = ['address\tfunction_start\toffset\tobjc_method\tcpp_vtable_slots']
    selected_starts = set()
    for address in sorted(requested | sampled):
        index = bisect_right(starts, address) - 1
        if index < 0:
            continue
        start = starts[index]
        rows.append(f"{address:#x}\t{start:#x}\t{address-start:#x}\t{objc.get(start, '')}\t{'; '.join(methods[start])}")
        if address in requested:
            selected_starts.add(start)
    (args.output / 'sample-functions.tsv').write_text('\n'.join(rows) + '\n')
    selectors = image.objc_selectors(fixups)
    (args.output / 'objc-stubs.tsv').write_text('address\tselector\n' + ''.join(f'{address:#x}\t{name}\n' for address, name in sorted(selectors.items())))
    if args.disassemble and selected_starts:
        commands = ['lldb', '--batch', '-o', f'target create "{args.binary}" --arch {args.arch}']
        for start in sorted(selected_starts):
            index = bisect_right(starts, start)
            end = starts[index] if index < len(starts) else image.code[1]
            commands.extend(['-o', f'disassemble --start-address {start:#x} --end-address {end:#x}'])
        disassembly = command_output(commands)
        (args.output / 'functions.asm').write_text(disassembly)
        annotated = []
        for line in disassembly.splitlines():
            match = re.search(r'\b(?:bl|b)\s+(0x[0-9a-f]+)', line)
            if match and int(match[1], 16) in selectors:
                line += ' ; objc_msgSend ' + selectors[int(match[1], 16)]
            annotated.append(line)
        (args.output / 'functions-annotated.asm').write_text('\n'.join(annotated) + '\n')
    print(f'Source: {args.binary}\nSHA-256: {image.sha256}\nArchitecture: {args.arch}\nPreferred base: {image.base:#x}')
    print(f'{len(selected)} classes, {len(vtable_lines)-1} virtual method entries, {len(rows)-1} sampled/requested addresses')
    print(f'Output: {args.output}')


if __name__ == '__main__':
    main()
