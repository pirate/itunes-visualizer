#!/usr/bin/env python3
"""Extract this Mac's original system math code and tables for ARM64 execution.

Keep the dyld cache's virtual addresses so ADRP instructions and relative
branches execute unchanged. Output uses the same manifests as Accelerate.
"""
import argparse
import ctypes
import hashlib
from pathlib import Path
import platform
import struct


class DlInfo(ctypes.Structure):
    _fields_ = [('name', ctypes.c_char_p), ('base', ctypes.c_void_p),
                ('symbol', ctypes.c_char_p), ('address', ctypes.c_void_p)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=Path('local/math'))
    args = parser.parse_args()
    if platform.system() != 'Darwin' or platform.machine() != 'arm64':
        raise SystemExit('This extractor requires an Apple Silicon Mac')
    args.output.mkdir(parents=True, exist_ok=True)
    system = ctypes.CDLL(None)
    accelerate = ctypes.CDLL('/System/Library/Frameworks/Accelerate.framework/Accelerate')
    system.dladdr.argtypes = [ctypes.c_void_p, ctypes.POINTER(DlInfo)]
    system.mach_vm_read_overwrite.argtypes = [ctypes.c_uint32, ctypes.c_uint64,
        ctypes.c_uint64, ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint64)]
    task = ctypes.c_uint32.in_dll(system, 'mach_task_self_').value

    def read(address, size):
        data = ctypes.create_string_buffer(size)
        copied = ctypes.c_uint64()
        result = system.mach_vm_read_overwrite(task, address, size, data, ctypes.byref(copied))
        if result or copied.value != size:
            raise ValueError(f'Cannot read own mapping {address:#x}+{size:#x}: {result}')
        return data.raw

    def lookup(address):
        info = DlInfo()
        return info if system.dladdr(address, ctypes.byref(info)) else None

    names = ['_simd_pow_d2', '_simd_sin_d2', '_simd_cos_d2', '__sincos_stret', '__sincosf_stret', '__exp10f', '__exp10']
    names += [name + suffix for name in ['sin', 'cos', 'tan', 'sqrt', 'exp', 'log',
        'floor', 'ceil', 'fabs', 'pow', 'atan2', 'acos', 'asin', 'atan', 'exp2', 'log2', 'fmod']
        for suffix in ['', 'f']]
    names += ['acosh', 'asinh', 'atanh', 'copysign', 'cosh', 'expm1', 'sinh', 'tanh',
        'frexp', 'ldexp', 'modf', 'hypot', 'hypotf', 'log10', 'log10f']
    functions = {name: ctypes.cast(getattr(system, name), ctypes.c_void_p).value for name in names}
    info = lookup(functions['_simd_pow_d2'])
    if not info or not info.name.endswith(b'/libsystem_m.dylib'):
        raise ValueError('SIMD pow is not in the expected system math library')
    if any(lookup(address).base != info.base for address in functions.values()):
        raise ValueError('Math entrypoints span multiple images')
    header = read(info.base, 16384)
    if header[:4] != b'\xcf\xfa\xed\xfe':
        raise ValueError('Expected a loaded 64-bit Mach-O header')
    segments, instructions = [], []
    position = 32
    for _ in range(struct.unpack_from('<I', header, 16)[0]):
        command, length = struct.unpack_from('<II', header, position)
        if command == 0x19:
            name, address, size = struct.unpack_from('<16sQQ', header, position + 8)
            segments.append((name.rstrip(b'\0').decode(), address, size))
            for index in range(struct.unpack_from('<I', header, position + 64)[0]):
                section = position + 72 + index * 80
                name, _, address, size = struct.unpack_from('<16s16sQQ', header, section)
                if name.rstrip(b'\0') in (b'__text', b'__stubs'):
                    instructions.append((address, size))
        position += length
    text_address = next(address for name, address, _ in segments if name == '__TEXT')
    slide = info.base - text_address
    regions = []
    manifest = ['name\taddress\tcache_address\tsize\tfile\tsha256']

    def save(name, address, size):
        data = read(address, size)
        filename = name + '.bin'
        (args.output / filename).write_bytes(data)
        regions.append((name, address, data))
        manifest.append(f'{name}\t{address:#x}\t{address-slide:#x}\t{size:#x}\t{filename}\t{hashlib.sha256(data).hexdigest()}')

    for name, address, size in segments:
        if name != '__LINKEDIT' and size:
            save('libsystem_m.' + name, address + slide, size)
    # Music imports the vfp.h register-vector API, not the vv* array API.
    # Its original libvMisc wrappers use dyld branch islands to reach libm;
    # retain both the wrappers and those island/GOT pages unchanged.
    vectors = ['vatan2f', 'vsincosf', 'vsqrtf']
    vector_addresses = {name: ctypes.cast(getattr(accelerate, name), ctypes.c_void_p).value for name in vectors}
    vector_info = lookup(vector_addresses['vatan2f'])
    if not vector_info or not vector_info.name.endswith(b'/libvMisc.dylib'):
        raise ValueError('Unexpected native vector math image')
    vector_header = read(vector_info.base, 16384)
    position = 32
    for _ in range(struct.unpack_from('<I', vector_header, 16)[0]):
        command, length = struct.unpack_from('<II', vector_header, position)
        if command == 0x19:
            name, address, size = struct.unpack_from('<16sQQ', vector_header, position + 8)
            name = name.rstrip(b'\0').decode()
            if name == '__TEXT' and vector_info.base - address != slide:
                raise ValueError('Math libraries have inconsistent shared-cache slides')
            if name != '__LINKEDIT' and size:
                save('libvMisc.' + name, address + slide, size)
        position += length
    functions.update(vector_addresses)
    references = {}
    for start, size in instructions:
        data = read(start + slide, size)
        for offset in range(0, len(data) - 3, 4):
            instruction = struct.unpack_from('<I', data, offset)[0]
            if instruction & 0x9f000000 != 0x90000000:
                continue
            immediate = ((instruction >> 5) & 0x7ffff) << 2 | ((instruction >> 29) & 3)
            if immediate & (1 << 20):
                immediate -= 1 << 21
            pc = start + slide + offset
            target = (pc & ~0xfff) + immediate * 4096
            if not any(address <= target and target + 4096 <= address + len(data) for _, address, data in regions):
                references.setdefault(target, []).append(pc)
    # Follow direct control flow only from the requested wrappers. Scanning
    # arbitrary data as ARM instructions could manufacture spurious targets.
    pending, visited = list(vector_addresses.values()), set()
    while pending:
        pc = pending.pop()
        if pc in visited:
            continue
        visited.add(pc)
        if len(visited) > 20000:
            raise ValueError('Vector wrapper control-flow traversal exceeded its bound')
        page = pc & ~0xfff
        if not any(address <= pc and pc + 4 <= address + len(data) for _, address, data in regions):
            references.setdefault(page, []).append(pc)
        instruction = struct.unpack('<I', read(pc, 4))[0]
        if instruction & 0x9f000000 == 0x90000000:
            immediate = ((instruction >> 5) & 0x7ffff) << 2 | ((instruction >> 29) & 3)
            if immediate & (1 << 20):
                immediate -= 1 << 21
            target = page + immediate * 4096
            if not any(address <= target and target + 4096 <= address + len(data) for _, address, data in regions):
                references.setdefault(target, []).append(pc)
        if instruction & 0x7c000000 == 0x14000000:  # B / BL
            immediate = instruction & 0x3ffffff
            if immediate & (1 << 25):
                immediate -= 1 << 26
            pending.append(pc + immediate * 4)
            if instruction & 0x80000000:
                pending.append(pc + 4)
        elif instruction & 0xff000010 == 0x54000000 or instruction & 0x7e000000 == 0x34000000:
            immediate = (instruction >> 5) & 0x7ffff  # B.cond / CBZ / CBNZ
            if immediate & (1 << 18):
                immediate -= 1 << 19
            pending.extend([pc + immediate * 4, pc + 4])
        elif instruction & 0x7e000000 == 0x36000000:  # TBZ / TBNZ
            immediate = (instruction >> 5) & 0x3fff
            if immediate & (1 << 13):
                immediate -= 1 << 14
            pending.extend([pc + immediate * 4, pc + 4])
        elif instruction & 0xfe000000 != 0xd6000000:  # BR / RET / authenticated branches
            pending.append(pc + 4)
    adrp = ['instruction\tpage\treadable']
    for target, callers in sorted(references.items()):
        try:
            save(f'page-{target-slide:x}', target, 4096)
            readable = 1
        except ValueError:
            readable = 0
        adrp.extend(f'{pc:#x}\t{target:#x}\t{readable}' for pc in callers)
    pointers = ['address\traw_pointer\ttarget\tcache_target\timage\tsymbol']
    for name, address, data in regions:
        if name.endswith('.__TEXT'):
            continue
        # Only dladdr-verified pointers are candidates for stripping PAC. Raw
        # snapshots retain their original bytes and hashes for verification.
        for offset in range((-address) % 8, len(data) - 7, 8):
            raw = struct.unpack_from('<Q', data, offset)[0]
            target = raw & 0x0000ffffffffffff
            if not 0x100000000 <= target < 0x10000000000:
                continue
            target_info = lookup(target)
            if target_info:
                pointers.append(f'{address+offset:#x}\t{raw:#x}\t{target:#x}\t{target-slide:#x}\t{target_info.name.decode()}\t{(target_info.symbol or b"").decode()}')
    (args.output / 'segments.tsv').write_text('\n'.join(manifest) + '\n')
    (args.output / 'pointers.tsv').write_text('\n'.join(pointers) + '\n')
    (args.output / 'adrp.tsv').write_text('\n'.join(adrp) + '\n')
    (args.output / 'symbols.tsv').write_text('symbol\taddress\tcache_address\n' + ''.join(
        f'{name}\t{address:#x}\t{address-slide:#x}\n' for name, address in functions.items()))
    (args.output / 'source.txt').write_text(f'{info.name.decode()}\n{vector_info.name.decode()}\nmacOS {platform.mac_ver()[0]}\nslide {slide:#x}\n')
    print(f'Extracted {len(functions)} entrypoints, {len(regions)} mappings, {sum(len(data) for _, _, data in regions)} bytes')


if __name__ == '__main__':
    main()
