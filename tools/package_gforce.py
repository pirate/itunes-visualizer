#!/usr/bin/env python3
"""Package the installed G-Force resource tree without changing its contents."""
import argparse
import base64
import gzip
import hashlib
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SOURCE = ROOT / 'local/g-force-5.9.8/expanded/com.soundspectrum.G-Force.support.pkg/Payload/Application Support/SoundSpectrum/G-Force'


def package(source):
    source = source.resolve()
    engine = (source / 'Resources/engine.txt').read_text()
    metadata = dict(re.findall(r'^([A-Z_]+)="([^"]*)"', engine, re.M))
    if metadata.get('PRODUCT_NAME') != 'G-Force':
        raise ValueError('The resource tree is not a G-Force installation')
    files, directories = {}, []
    for path in sorted(source.rglob('*')):
        name = path.relative_to(source).as_posix()
        # Following symlinks would silently import files outside the official
        # payload. Fail explicitly so a new installer layout gets reviewed.
        if path.is_symlink():
            raise ValueError(f'Unsupported resource symlink: {name}')
        if path.is_dir():
            directories.append(name)
        elif path.is_file():
            data = path.read_bytes()
            # Empty Gold trial entries are meaningful: preserve them exactly,
            # rather than inventing or substituting missing configurations.
            files[name] = {'data': base64.b64encode(data).decode('ascii'),
                           'sha256': hashlib.sha256(data).hexdigest(),
                           'mode': path.stat().st_mode & 0o777,
                           'mtime': int(path.stat().st_mtime)}
    return {'version': metadata['VERSION_STR'], 'distribution': metadata['DISTRO'],
            'build': metadata['BUILD_NUMBER'], 'directories': directories, 'files': files}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, default=DEFAULT_SOURCE)
    parser.add_argument('--output', type=Path, default=ROOT / 'local/g-force-5.9.8/resources.json.gz')
    args = parser.parse_args()
    result = package(args.source)
    encoded = json.dumps(result, separators=(',', ':'), ensure_ascii=False).encode()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes(gzip.compress(encoded, compresslevel=9, mtime=0))
    print(f"G-Force {result['version']} {result['distribution']}: {len(result['files'])} files, {args.output.stat().st_size} compressed bytes → {args.output}")


if __name__ == '__main__':
    main()
