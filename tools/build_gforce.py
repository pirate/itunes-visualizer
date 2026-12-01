#!/usr/bin/env python3
"""Build the browser host around the checked G-Force 5.9.8 snapshot."""
import argparse
import hashlib
from pathlib import Path
import shutil
import subprocess
import tempfile
from package_music import ESBUILD_VERSION

ROOT = Path(__file__).resolve().parent.parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, default=ROOT / 'wasm/gforce/assets')
    parser.add_argument('--output', type=Path, default=ROOT / 'public/gforce')
    args = parser.parse_args()
    source, output = args.source.resolve(), args.output.resolve()
    if not any(directory in output.parents for directory in [ROOT / 'public', ROOT / 'local']):
        parser.error('Output must be a dedicated directory under public/ or local/')
    files = {}
    for line in (source / 'SHA256SUMS').read_text().splitlines():
        expected, name = line.split('  ', 1)
        path = (source / name).resolve()
        if path.is_symlink() or source not in path.parents:
            raise ValueError(f'Invalid package input: {name}')
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError(f'Snapshot hash mismatch: {name}')
        files[name] = data
    output.parent.mkdir(parents=True, exist_ok=True)
    # Validate and bundle before replacing generated output, so a failed build
    # never leaves a mixture of old host code and a different native snapshot.
    with tempfile.TemporaryDirectory(prefix='.gforce-', dir=output.parent) as temporary:
        staging = Path(temporary) / 'gforce'; staging.mkdir()
        for name, data in files.items():
            target = staging / name; target.parent.mkdir(parents=True, exist_ok=True); target.write_bytes(data)
        subprocess.run(['npx', '--yes', f'esbuild@{ESBUILD_VERSION}', str(ROOT / 'wasm/gforce/load.js'),
                        '--bundle', '--format=esm', '--target=es2022', f'--outfile={staging / "load.js"}'], check=True, cwd=ROOT)
        sums = ''.join(f'{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.relative_to(staging).as_posix()}\n'
                       for path in sorted(staging.rglob('*')) if path.is_file())
        (staging / 'SHA256SUMS').write_text(sums)
        if output.exists(): shutil.rmtree(output)
        shutil.move(str(staging), output)
    print(f'Packaged G-Force 5.9.8 in {output}')


if __name__ == '__main__':
    main()
