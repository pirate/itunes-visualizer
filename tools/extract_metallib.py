#!/usr/bin/env python3
"""Extract unchanged AIR bitcode from a locally installed Music.app metallib.

The output remains local because it contains the installed application's code.
LLVM disassembles the original instructions; optional air2 compilation translates
those instructions to WGSL without substituting hand-written visual effects.
"""

import argparse
import hashlib
from pathlib import Path
import re
import shutil
import struct
import subprocess


DEFAULT_SOURCE = Path('/System/Applications/Music.app/Contents/Resources/default.metallib')
WRAPPER_MAGIC = b'\xde\xc0\x17\x0b'
BITCODE_MAGIC = b'BC\xc0\xde'


def extract_modules(data):
    """Yield the LLVM wrapper offset and its exact bitcode payload.

    LLVM's standard wrapper carries its own offset and size. Checking both the
    bounds and inner magic avoids interpreting incidental bytes as a module.
    """
    if data[:4] != b'MTLB':
        raise ValueError('Expected an MTLB metallib file')
    position = 0
    while True:
        offset = data.find(WRAPPER_MAGIC, position)
        if offset < 0:
            return
        position = offset + len(WRAPPER_MAGIC)
        if offset + 20 > len(data):
            continue
        _, version, start, size, _ = struct.unpack_from('<5I', data, offset)
        begin, end = offset + start, offset + start + size
        if version != 0 or start < 20 or end > len(data) or size < 4:
            continue
        if data[begin:begin + 4] != BITCODE_MAGIC:
            continue
        yield offset, data[begin:end]
        position = end


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', nargs='?', type=Path, default=DEFAULT_SOURCE)
    parser.add_argument('--output', type=Path, default=Path('local/metal'))
    parser.add_argument('--llvm-dis', default=shutil.which('llvm-dis'))
    parser.add_argument('--air2', help='Optional air2 executable to compile original AIR to WGSL')
    parser.add_argument('--function', action='append', help='Only compile this original function (repeatable)')
    args = parser.parse_args()
    if not args.llvm_dis:
        homebrew = Path('/opt/homebrew/opt/llvm/bin/llvm-dis')
        if homebrew.is_file():
            args.llvm_dis = str(homebrew)
    if not args.llvm_dis:
        parser.error('llvm-dis is required; pass --llvm-dis /path/to/llvm-dis')

    data = args.source.read_bytes()
    modules = list(extract_modules(data))
    if not modules:
        parser.error('No valid LLVM bitcode wrappers found')
    args.output.mkdir(parents=True, exist_ok=True)
    print(f'Source: {args.source}')
    print(f'SHA-256: {hashlib.sha256(data).hexdigest()}')
    failures = []
    names = set()
    for index, (offset, bitcode) in enumerate(modules):
        # Keep filenames independent of embedded names until LLVM has validated
        # the module. This also prevents an unexpected name from escaping output.
        path = args.output / f'{index:03}.bc'
        path.write_bytes(bitcode)
        llvm_path = path.with_suffix('.ll')
        subprocess.run([args.llvm_dis, str(path), '-o', str(llvm_path)], check=True)
        llvm_text = llvm_path.read_text()
        match = re.search(r'^source_filename = "([A-Za-z0-9_]+)"$', llvm_text, re.MULTILINE)
        name = match[1] if match else f'{index:03}'
        names.add(name)
        print(f'{index:03}  0x{offset:08x}  {len(bitcode):6} bytes  {name}')
        if args.air2 and (not args.function or name in args.function):
            wgsl_path = args.output / f'{name}.wgsl'
            # A failed compiler run must not leave an older successful artifact
            # that could be mistaken for code from this installed Music version.
            wgsl_path.unlink(missing_ok=True)
            result = subprocess.run([
                args.air2, 'compile', str(args.source), '--function', name,
                '--target', 'wgsl', '--workgroup', '64,1,1',
                '-o', str(wgsl_path),
            ], capture_output=True, text=True)
            if result.returncode:
                failures.append(name)
                print(f'  WGSL compilation failed: {result.stderr.strip()}')
            else:
                print('  WGSL compiled from original AIR')
    missing = set(args.function or []) - names
    if missing:
        parser.error(f'Functions absent from metallib: {", ".join(sorted(missing))}')
    if failures:
        raise SystemExit(f'WGSL compilation failed for {len(failures)} functions: {", ".join(failures)}')


if __name__ == '__main__':
    main()
