#!/usr/bin/env python3
"""Snapshot libvDSP and a native FFT setup from this process into ignored local/.

The dyld cache spreads a library's text and data across distant addresses. Keep
those original virtual addresses in the manifest instead of rewriting ARM64
instructions or FFT tables. No other process is attached to or read.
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


class SplitComplex(ctypes.Structure):
    _fields_ = [('realp', ctypes.POINTER(ctypes.c_float)),
                ('imagp', ctypes.POINTER(ctypes.c_float))]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=Path('local/accelerate'))
    parser.add_argument('--exponent', type=int, default=9)
    args = parser.parse_args()
    if platform.system() != 'Darwin' or platform.machine() != 'arm64':
        raise SystemExit('This extractor requires an Apple Silicon Mac')
    if not 1 <= args.exponent <= 16:
        raise SystemExit('FFT exponent must be between 1 and 16')
    args.output.mkdir(parents=True, exist_ok=True)
    system = ctypes.CDLL(None)
    accelerate = ctypes.CDLL('/System/Library/Frameworks/Accelerate.framework/Accelerate')
    system.dladdr.argtypes = [ctypes.c_void_p, ctypes.POINTER(DlInfo)]
    system.mach_vm_read_overwrite.argtypes = [ctypes.c_uint32, ctypes.c_uint64,
                                            ctypes.c_uint64, ctypes.c_void_p,
                                            ctypes.POINTER(ctypes.c_uint64)]
    system.malloc_zone_from_ptr.argtypes = [ctypes.c_void_p]
    system.malloc_zone_from_ptr.restype = ctypes.c_void_p
    system.malloc_size.argtypes = [ctypes.c_void_p]
    system.malloc_size.restype = ctypes.c_size_t
    task = ctypes.c_uint32.in_dll(system, 'mach_task_self_').value

    def read(address, length):
        # mach_vm_read_overwrite reports unmapped pages without dereferencing an
        # arbitrary candidate pointer in Python. The task port is our own task.
        buffer = ctypes.create_string_buffer(length)
        copied = ctypes.c_uint64()
        error = system.mach_vm_read_overwrite(task, address, length, buffer, ctypes.byref(copied))
        if error or copied.value != length:
            raise ValueError(f'Cannot read own mapping {address:#x}+{length:#x}: {error}')
        return buffer.raw

    def lookup(address):
        info = DlInfo()
        return info if system.dladdr(address, ctypes.byref(info)) else None

    functions = ['vDSP_create_fftsetup', 'vDSP_fft_zrip', 'vDSP_destroy_fftsetup']
    function_addresses = {name: ctypes.cast(getattr(accelerate, name), ctypes.c_void_p).value for name in functions}
    info = lookup(function_addresses['vDSP_fft_zrip'])
    header = read(info.base, 16384)
    if header[:4] != b'\xcf\xfa\xed\xfe':
        raise ValueError('Loaded libvDSP does not have a 64-bit Mach-O header')
    segments, instructions = [], []
    position = 32
    for _ in range(struct.unpack_from('<I', header, 16)[0]):
        command, length = struct.unpack_from('<II', header, position)
        if command == 0x19:
            name, address, size, _, file_size = struct.unpack_from('<16s4Q', header, position + 8)
            segments.append((name.rstrip(b'\0').decode(), address, size, file_size))
            for index in range(struct.unpack_from('<I', header, position + 64)[0]):
                section = position + 72 + index * 80
                section_name, _, section_address, section_size = struct.unpack_from('<16s16sQQ', header, section)
                if section_name.rstrip(b'\0') in (b'__text', b'__stubs'):
                    instructions.append((section_address, section_size))
        position += length
    text_address = next(address for name, address, *_ in segments if name == '__TEXT')
    slide = info.base - text_address
    initial_data = [(name, address + slide, read(address + slide, size))
                    for name, address, size, _ in segments if name == '__DATA_DIRTY']

    accelerate.vDSP_create_fftsetup.argtypes = [ctypes.c_ulong, ctypes.c_int]
    accelerate.vDSP_create_fftsetup.restype = ctypes.c_void_p
    accelerate.vDSP_fft_zrip.argtypes = [ctypes.c_void_p, ctypes.POINTER(SplitComplex),
                                      ctypes.c_long, ctypes.c_ulong, ctypes.c_int]
    accelerate.vDSP_destroy_fftsetup.argtypes = [ctypes.c_void_p]
    setup = accelerate.vDSP_create_fftsetup(args.exponent, 0)
    if not setup:
        raise RuntimeError('Native FFT setup failed')
    half = 1 << (args.exponent - 1)
    real, imag = (ctypes.c_float * half)(), (ctypes.c_float * half)()
    split = SplitComplex(real, imag)
    # Exercise the actual entrypoint before dumping mutable dispatch data so
    # CPU-feature selection and lazy initialization reflect a working call.
    accelerate.vDSP_fft_zrip(setup, ctypes.byref(split), 1, args.exponent, 1)

    regions = []
    manifest = ['name\taddress\tcache_address\tsize\tfile\tsha256']

    def save(name, address, size, cache_address=None):
        data = read(address, size)
        filename = name + '.bin'
        (args.output / filename).write_bytes(data)
        regions.append((name, address, data))
        manifest.append(f'{name}\t{address:#x}\t{cache_address:#x}' if cache_address is not None else f'{name}\t{address:#x}\t')
        manifest[-1] += f'\t{size:#x}\t{filename}\t{hashlib.sha256(data).hexdigest()}'
        return data

    try:
        initial_manifest = ['name\taddress\tsize\tfile']
        for name, address, data in initial_data:
            filename = 'libvDSP.initial.' + name + '.bin'
            (args.output / filename).write_bytes(data)
            initial_manifest.append(f'{name}\t{address:#x}\t{len(data):#x}\t{filename}')
        (args.output / 'initial-segments.tsv').write_text('\n'.join(initial_manifest) + '\n')
        for name, address, size, _ in segments:
            # __LINKEDIT describes the shared cache's enormous shared symbol
            # area, not executable FFT state. Dump mapped program segments only.
            if name != '__LINKEDIT' and size:
                save('libvDSP.' + name, address + slide, size, address)
        text = next(data for name, _, data in regions if name == 'libvDSP.__TEXT')
        referenced = {}
        for offset in range(0, len(text) - 3, 4):
            if not any(start <= text_address + offset < start + size for start, size in instructions):
                continue
            instruction = struct.unpack_from('<I', text, offset)[0]
            if instruction & 0x9f000000 != 0x90000000:
                continue
            immediate = ((instruction >> 5) & 0x7ffff) << 2 | ((instruction >> 29) & 3)
            if immediate & (1 << 20):
                immediate -= 1 << 21
            pc = info.base + offset
            target = (pc & ~0xfff) + immediate * 4096
            if not any(start <= target and target + 4096 <= start + len(data) for _, start, data in regions):
                referenced.setdefault(target, []).append(pc)
        references = ['instruction\tpage\treadable']
        for target, instructions in sorted(referenced.items()):
            try:
                save(f'page-{target - slide:x}', target, 4096, target - slide)
                readable = True
            except ValueError:
                readable = False
            references.extend(f'{pc:#x}\t{target:#x}\t{int(readable)}' for pc in instructions)
        (args.output / 'adrp.tsv').write_text('\n'.join(references) + '\n')

        # FFTSetup is opaque to callers but owns allocated twiddle tables.
        # malloc_zone_from_ptr checks allocation ownership before reading each
        # reachable allocation. Bound the traversal to this small native setup.
        pending, seen, total = [setup], set(), 0
        while pending:
            address = pending.pop()
            if address in seen:
                continue
            seen.add(address)
            if not system.malloc_zone_from_ptr(address):
                continue
            size = system.malloc_size(address)
            if not size:
                continue
            total += size
            if total > 16 * 1024 * 1024 or len(seen) > 4096:
                raise ValueError('FFT setup allocation traversal exceeded its bound')
            data = save(f'allocation-{address:x}', address, size)
            for offset in range(0, len(data) - 7, 8):
                pointer = struct.unpack_from('<Q', data, offset)[0]
                if 0x100000000 <= pointer < 0x10000000000 and pointer % 16 == 0:
                    pending.append(pointer)

        pointers = ['address\traw_pointer\ttarget\tcache_target\timage\tsymbol']
        for name, address, data in regions:
            if name == 'libvDSP.__TEXT':
                continue
            # Raw bytes stay intact. Record verified image pointers separately:
            # arm64e stores pointer-authentication bits above the address, and
            # a later loader must resolve those without modifying instructions.
            for offset in range((-address) % 8, len(data) - 7, 8):
                raw = struct.unpack_from('<Q', data, offset)[0]
                pointer = raw & 0x0000ffffffffffff
                if not 0x100000000 <= pointer < 0x10000000000:
                    continue
                target_info = lookup(pointer)
                if target_info:
                    pointers.append(f'{address + offset:#x}\t{raw:#x}\t{pointer:#x}\t{pointer - slide:#x}\t{target_info.name.decode()}\t{(target_info.symbol or b"").decode()}')
        (args.output / 'pointers.tsv').write_text('\n'.join(pointers) + '\n')
        (args.output / 'segments.tsv').write_text('\n'.join(manifest) + '\n')
        symbols = ['symbol\taddress\tcache_address']
        symbols.extend(f'{name}\t{address:#x}\t{address-slide:#x}' for name, address in function_addresses.items())
        symbols.append(f'FFTSetup\t{setup:#x}\t')
        (args.output / 'symbols.tsv').write_text('\n'.join(symbols) + '\n')
        (args.output / 'source.txt').write_text(f'{info.name.decode()}\nmacOS {platform.mac_ver()[0]}\nslide {slide:#x}\nFFT log2N {args.exponent}\n')
        print(f'Extracted {len(regions)} mappings, {sum(len(data) for _, _, data in regions)} bytes to {args.output}')
    finally:
        accelerate.vDSP_destroy_fftsetup(setup)


if __name__ == '__main__':
    main()
