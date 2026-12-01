#!/usr/bin/env python3
"""Map G-Force's ARM64 bundle and its original initialization/API entrypoints."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re
import struct
import subprocess
import sys
from inspect_music import MachO
from package_gforce import DEFAULT_SOURCE, package

ROOT = Path(__file__).resolve().parent.parent

DEFAULT_STANDALONE = ROOT / 'local/g-force-5.9.8/expanded/com.soundspectrum.G-Force.apps.pkg/Payload/G-Force/G-Force Standalone.app/Contents/MacOS/Standalone'


def standalone_parameters(path):
    """Preserve the shipped Standalone host's options and validated AEPs message."""
    macho = MachO(path, 'arm64')
    # These two original MOV instructions identify the Message selector at the
    # pinned 5.9.8 post-Create call site. Reject a different host executable,
    # rather than silently extracting an unrelated string from fixed offsets.
    if macho.uint32(0x100006438) != 0x528a0e61 or macho.uint32(0x10000643c) != 0x72a828a1:
        raise ValueError('Unexpected Standalone post-Create AEPs call')
    options = macho.string(0x100011f02)
    if options.split() != ['Host="Standalone"', 'Realtime=1', 'FSFlags=2', 'Kybd=1', 'Mouse=1', 'HostAudio=0']:
        raise ValueError('Unexpected Standalone Create options')
    return [('Standalone.options.txt', options.encode()),
            ('Standalone.parameters.bin', macho.string(0x100011c90).encode() + b'\0')]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, default=DEFAULT_SOURCE)
    parser.add_argument('--standalone', type=Path, default=DEFAULT_STANDALONE)
    parser.add_argument('--output', type=Path, default=ROOT / 'local/g-force-5.9.8/assets')
    args = parser.parse_args()
    source, output = args.source.resolve(), args.output.resolve()
    binary = source / 'G-Force.bundle/Contents/MacOS/G-Force'
    resources = package(source)
    if resources['version'] != '5.9.8':
        raise ValueError('Expected G-Force 5.9.8')
    inspection = output.parent / 'inspection'
    raw_image = output.parent / 'G-Force.arm64.bin'
    subprocess.run([sys.executable, str(ROOT / 'tools/inspect_music.py'), str(binary), '--arch', 'arm64',
                    '--output', str(inspection), '--image', str(raw_image)], check=True)
    macho = MachO(binary, 'arm64')
    image = bytearray(raw_image.read_bytes())
    base = 0x100000000
    slide = base - macho.base
    bindings = macho.legacy_bindings()
    # ADRP-relative instructions need no rewriting when the whole image moves.
    # Only pointers described by Mach-O rebases receive the load-address slide.
    for line in (inspection / 'fixups.txt').read_text().splitlines():
        match = re.search(r'(0x[0-9A-Fa-f]+)\s+rebase\s+(0x[0-9A-Fa-f]+)', line)
        if match:
            address, target = int(match[1], 16), int(match[2], 16)
            if address not in bindings:
                struct.pack_into('<Q', image, address - macho.base, target + slide)
    initializers = []
    for _, section, address, size in macho.sections:
        if section == '__mod_init_func':
            initializers.extend(hex(struct.unpack_from('<Q', image, offset)[0]) for offset in range(address - macho.base, address - macho.base + size, 8))
    symbols = subprocess.check_output(['/usr/bin/nm', '-arch', 'arm64', '-gU', str(binary)], text=True)
    entrypoints = {name: hex(int(address, 16) + slide) for address, name in re.findall(r'^([0-9a-f]+) T _(GetSSVisualAPI|ReleaseSSVisualAPI)$', symbols, re.M)}
    if len(entrypoints) != 2 or len(initializers) != 6:
        raise ValueError('Unexpected G-Force entrypoints or initialization layout')
    manifest = {key: resources[key] for key in ['version', 'distribution', 'build']}
    manifest.update(architecture='arm64', base=hex(base), sha256=hashlib.sha256(binary.read_bytes()).hexdigest(),
                    initializers=initializers, entrypoints=entrypoints)
    imports = 'address\tsymbol\n' + ''.join(f'{address + slide:#x}\t{symbol}\n' for address, symbol in sorted(bindings.items()))
    output.mkdir(parents=True, exist_ok=True)
    for name, content in [('G-Force.arm64.bin', image), ('G-Force.arm64.imports.tsv', imports.encode()),
                          ('resources.json', json.dumps(resources, separators=(',', ':'), ensure_ascii=False).encode()),
                          *standalone_parameters(args.standalone)]:
        (output / (name + '.gz')).write_bytes(gzip.compress(content, compresslevel=9, mtime=0))
    subprocess.run([str(ROOT / 'local/fonttools/bin/python'), str(ROOT / 'tools/extract_fonts.py'),
                    '--gforce', '--output', str(output)], check=True)
    provenance = output / 'source.txt'
    standalone = args.standalone.resolve()
    source_name = standalone.relative_to(ROOT) if standalone.is_relative_to(ROOT) else standalone
    with provenance.open('a') as stream:
        stream.write(f'Standalone\t{source_name}\t{hashlib.sha256(standalone.read_bytes()).hexdigest()}\tARM64 options 0x100011f02; AEPs parameters 0x100011c90\n')
    (output / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    sums = ''.join(f'{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n' for path in sorted(output.iterdir()) if path.is_file() and path.name != 'SHA256SUMS')
    (output / 'SHA256SUMS').write_text(sums)
    print(f"Packaged G-Force {resources['version']} {resources['distribution']}: {output}")


if __name__ == '__main__':
    main()
