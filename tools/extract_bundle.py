#!/usr/bin/env python3
"""Extract installed Music bundle translations and property lists for its OS bridge."""
import argparse
import json
import plistlib
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--app', type=Path, default=Path('/System/Applications/Music.app'))
parser.add_argument('--locale', default='en')
parser.add_argument('--output', type=Path, default=Path('local/generated'))
args = parser.parse_args()
resources = args.app / 'Contents/Resources'
args.output.mkdir(parents=True, exist_ok=True)
tables = {path.stem: plistlib.loads(path.read_bytes()) for path in (resources / f'{args.locale}.lproj').glob('*.strings')}
# Decode the shipped plist, preserving its exact key-to-integer mapping; the
# original machine-code initializer builds the runtime localization dictionary.
files = {'LocalizableStringsMap.plist': plistlib.loads((resources / 'LocalizableStringsMap.plist').read_bytes())}
for name, data in [('Music.strings.json', tables), ('Music.resources.json', files)]:
    target = args.output / name
    target.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
    print(f'{target}: {target.stat().st_size} bytes')
