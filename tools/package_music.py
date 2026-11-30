#!/usr/bin/env python3
"""Verify original Music assets and package its browser runtime for static hosting."""
import argparse
import csv
import gzip
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent.parent
ESBUILD_VERSION = '0.25.12'


def local_assets():
    # Resolve and validate every original asset before replacing an existing
    # package. Manifests, rather than directory globs, exclude probes and stale
    # snapshots that happen to remain beside the extracted runtime files.
    files = {}

    def include(source, destination, compress=False, expected=None):
        source = source.resolve()
        if ROOT not in source.parents or not source.is_file():
            raise ValueError(f'Missing package input: {source}')
        data = source.read_bytes()
        if expected and hashlib.sha256(data).hexdigest() != expected:
            raise ValueError(f'Snapshot hash mismatch: {source}')
        files[destination + ('.gz' if compress else '')] = gzip.compress(data, compresslevel=9, mtime=0) if compress else data

    generated = ROOT / 'local/generated'
    for name in ['Music.arm64e.bin', 'Music.arm64e.imports.tsv', 'Music.strings.json', 'Music.resources.json']:
        include(generated / name, name, True)
    for name in ['objc-classes.tsv', 'objc-methods.tsv']:
        include(ROOT / 'local/music' / name, name, True)
    for directory in ['math', 'accelerate']:
        source = ROOT / 'local' / directory
        manifests = ['segments.tsv', 'symbols.tsv', 'pointers.tsv', 'source.txt']
        if directory == 'accelerate':
            manifests.append('initial-segments.tsv')
        for name in manifests:
            include(source / name, f'{directory}/{name}', True)
        for name in ['segments.tsv'] + (['initial-segments.tsv'] if directory == 'accelerate' else []):
            for row in csv.DictReader((source / name).read_text().splitlines(), delimiter='\t'):
                path = Path(row['file'])
                if path.name != str(path):
                    raise ValueError(f'Invalid snapshot filename: {path}')
                if (source / path).stat().st_size != int(row['size'], 0):
                    raise ValueError(f'Snapshot size mismatch: {path}')
                include(source / path, f'{directory}/{path}', True, row.get('sha256'))
    for name in ['Menlo-Regular.woff2', 'SFNS-Bold.woff2', 'Helvetica.woff2', 'source.txt']:
        include(ROOT / 'local/fonts' / name, f'fonts/{name}')
    shaders = ROOT / 'local/metal'
    manifest = json.loads((shaders / 'manifest.json').read_text())
    include(shaders / 'manifest.json', 'metal/manifest.json')
    for function in manifest['functions']:
        name = function.get('wgsl')
        if not name or Path(name).name != name:
            raise ValueError(f'Shader is not compiled: {function["name"]}')
        if function['stage'] == 'compute' and '@binding(63)' not in (shaders / name).read_text():
            raise ValueError(f'Shader lacks exact dispatch dimensions: {name}')
        include(shaders / name, f'metal/{name}')
    return files


def stored_assets():
    source = ROOT / 'wasm/music/assets'
    files = {}
    # The same SHA256SUMS format is used for extracted inputs and published
    # output, so Ubuntu can reject damaged snapshots without macOS libraries.
    for line in (source / 'SHA256SUMS').read_text().splitlines():
        expected, name = line.split('  ', 1)
        path = (source / name).resolve()
        if source not in path.parents or path.is_symlink():
            raise ValueError(f'Invalid package input: {name}')
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError(f'Snapshot hash mismatch: {name}')
        files[name] = data
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT / 'public/music')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--snapshot', action='store_true', help='Refresh checked original assets from local extraction')
    mode.add_argument('--local', action='store_true', help='Package local extraction without refreshing checked assets')
    args = parser.parse_args()
    output = (ROOT / 'wasm/music/assets') if args.snapshot else args.output.resolve()
    if not args.snapshot and not any(directory in output.parents for directory in [ROOT / 'public', ROOT / 'local']):
        parser.error('Output must be a dedicated directory under public/ or local/')
    output.parent.mkdir(parents=True, exist_ok=True)
    files = local_assets() if args.snapshot or args.local else stored_assets()
    if not args.snapshot:
        files['music.wasm'] = (ROOT / 'local/generated/music.wasm').read_bytes()
    with tempfile.TemporaryDirectory(prefix='.music-', dir=output.parent) as temporary:
        staging = Path(temporary) / 'music'
        staging.mkdir()
        for name, data in files.items():
            target = staging / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        # One pinned ESM bundle avoids sequential module fetch stalls while
        # retaining the existing runtime modules as the only implementation.
        if not args.snapshot:
            subprocess.run(['npx', '--yes', f'esbuild@{ESBUILD_VERSION}', str(ROOT / 'wasm/music/load.js'),
                        '--bundle', '--format=esm', '--target=es2022', f'--outfile={staging / "load.js"}'], check=True, cwd=ROOT)
        sums = ''.join(f'{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.relative_to(staging).as_posix()}\n'
                       for path in sorted(staging.rglob('*')) if path.is_file())
        (staging / 'SHA256SUMS').write_text(sums)
        # All validation and bundling succeeded. Only this generated package is
        # replaced; the surrounding public site remains owned by build_site.py.
        if output.exists():
            shutil.rmtree(output)
        shutil.move(str(staging), output)
    size = sum(path.stat().st_size for path in output.rglob('*') if path.is_file())
    print(f'Packaged {len(files) + (1 if args.snapshot else 2)} files ({size:,} bytes) in {output}')


if __name__ == '__main__':
    main()
