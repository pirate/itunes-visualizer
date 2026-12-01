#!/usr/bin/env python3
"""Convert the installed CoreText overlay faces to WOFF2 without subsetting."""
import argparse
import hashlib
from pathlib import Path
from fontTools.ttLib import TTCollection, TTFont
from fontTools.varLib.instancer import instantiateVariableFont

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output', type=Path, default=Path('local/fonts'))
parser.add_argument('--gforce', action='store_true', help='Convert the original variable system font used by G-Force')
args = parser.parse_args()
args.output.mkdir(parents=True, exist_ok=True)
if args.gforce:
    source = Path('/System/Library/Fonts/SFNS.ttf')
    font = TTFont(source, recalcTimestamp=False)
    glyphs = font.getGlyphOrder()
    # G-Force requests several sizes and weights from the same system family.
    # Keep its original variation axes so optical size is not frozen at 13pt.
    font.flavor = 'woff2'
    target = args.output / 'SFNS.woff2'
    font.save(target)
    axes = lambda value: [(axis.axisTag, axis.minValue, axis.defaultValue, axis.maxValue) for axis in value['fvar'].axes]
    with TTFont(target) as decoded:
        if decoded.getGlyphOrder() != glyphs or axes(decoded) != axes(font):
            raise ValueError('WOFF2 conversion changed the variable system font')
    (args.output / 'source.txt').write_text(f'SFNS\t{source}\t{hashlib.sha256(source.read_bytes()).hexdigest()}\t{len(glyphs)} glyphs\n')
    print(f'{target}: {target.stat().st_size:,} bytes, {len(glyphs)} original glyphs')
    raise SystemExit(0)
menlo_path = Path('/System/Library/Fonts/Menlo.ttc')
collection = TTCollection(menlo_path, recalcTimestamp=False)
menlo = next(font for font in collection.fonts if font['name'].getDebugName(6) == 'Menlo-Regular')
system_path = Path('/System/Library/Fonts/SFNS.ttf')
system = TTFont(system_path, recalcTimestamp=False)
# The installed CoreText selects wght=700, opsz=17 for EmphasizedSystem at
# 13 points (its minimum optical size). Pin the remaining axes to their original
# defaults; this materializes the requested face rather than synthetic bold.
axes = {axis.axisTag: axis.defaultValue for axis in system['fvar'].axes}
axes.update(wght=700, opsz=17)
if not {'wght', 'opsz'}.issubset({axis.axisTag for axis in system['fvar'].axes}):
    raise ValueError('Installed system font has unexpected variation axes')
original_glyphs = system.getGlyphOrder()
system = instantiateVariableFont(system, axes, inplace=True)
if system.getGlyphOrder() != original_glyphs:
    raise ValueError('Font instancing changed the original glyph inventory')
helvetica_path = Path('/System/Library/Fonts/Helvetica.ttc')
helvetica_collection = TTCollection(helvetica_path, recalcTimestamp=False)
helvetica = next(font for font in helvetica_collection.fonts if font['name'].getDebugName(6) == 'Helvetica')
lines = []
for name, font, source in [('Menlo-Regular', menlo, menlo_path), ('SFNS-Bold', system, system_path), ('Helvetica', helvetica, helvetica_path)]:
    font.recalcTimestamp = False
    font.flavor = 'woff2'
    target = args.output / f'{name}.woff2'
    font.save(target)
    # WOFF2 is a transport conversion. Preserve every glyph, including the
    # original localization coverage, instead of subsetting current UI strings.
    with TTFont(target) as decoded:
        if decoded.getGlyphOrder() != font.getGlyphOrder():
            raise ValueError(f'WOFF2 conversion changed glyph inventory: {name}')
    lines.append(f'{name}\t{source}\t{hashlib.sha256(source.read_bytes()).hexdigest()}\t{len(font.getGlyphOrder())} glyphs')
    print(f'{target}: {target.stat().st_size:,} bytes, {len(font.getGlyphOrder())} original glyphs')
(args.output / 'source.txt').write_text('\n'.join(lines) + f'\nSFNS-Bold axes: {axes}\n')
