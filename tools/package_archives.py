#!/usr/bin/env python3
"""Build independent static ZIPs and record every served asset into WARC/WACZ.

Run with a Python environment containing Markdown, requests, warcio and wacz.
The inputs are the existing public build and the approved README, unchanged.
"""
import functools
import base64
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote
from zipfile import ZipFile, ZIP_DEFLATED

import markdown
from warcio.capture_http import capture_http
from warcio.archiveiterator import ArchiveIterator
import requests

ROOT = Path(__file__).resolve().parent.parent
REVISION = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
OUTPUT = ROOT / 'local/internetarchive'
SITE = OUTPUT / 'site'
TITLES = {'music': 'iTunes Classic Visualizer — Music.app 1.7.2', 'gforce': 'G-Force 5.9.8'}
IDENTIFIERS = {'music': 'itunes-classic-visualizer-music-1.7.2-browser', 'gforce': 'g-force-5.9.8-browser'}


def replace_once(text, before, after):
    # Fail if the application changes instead of silently making an incomplete
    # standalone build with a missing dependency or the wrong default engine.
    if text.count(before) != 1:
        raise ValueError(f'Expected one occurrence: {before!r}')
    return text.replace(before, after)


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build(mode):
    target = SITE / mode
    target.mkdir(parents=True, exist_ok=False)
    for name in ('audio-worklet.js', 'style.css', 'NOTICE'):
        shutil.copy2(ROOT / name, target / name)
    shutil.copytree(ROOT / 'assets', target / 'assets')
    shutil.copytree(ROOT / 'public' / mode, target / mode)
    if mode == 'gforce':
        # Both engines use the same interpreter and native libm snapshot.
        # Preserve their paths so the original loader needs no URL adaptation.
        shutil.copytree(ROOT / 'public/music/math', target / 'music/math')
        shutil.copy2(ROOT / 'public/music/music.wasm', target / 'music/music.wasm')
    shutil.copy2(ROOT / 'README.md', target / 'README.md')
    # Package the committed player, not unrelated edits in another active chat.
    app = subprocess.check_output(['git', 'show', f'{REVISION}:app.js'], cwd=ROOT, text=True)
    app = replace_once(app, "import { createVisualizer } from './music/load.js';", "async function createVisualizer(...args) {\n  const module = await import('./music/load.js');\n  return module.createVisualizer(...args);\n}")
    app = replace_once(app, "await selectVisualizer('music');", f"await selectVisualizer('{mode}');")
    # Replay rewrites fetched JavaScript for window scope, which prevents an
    # AudioWorklet from registering its processor. Embed the unchanged module
    # bytes in a data URL so the audio thread receives the original code without
    # either network rewriting or the replay service worker's Blob URL mapping.
    worklet = base64.b64encode((ROOT / 'audio-worklet.js').read_bytes()).decode()
    app = replace_once(app, "await audioContext.audioWorklet.addModule(new URL('./audio-worklet.js', import.meta.url));", f"await audioContext.audioWorklet.addModule('data:text/javascript;base64,{worklet}');")
    # Local audio and microphone capture are self-contained. Remove the radio
    # entry point, including its DOM writes, rather than archiving a live stream.
    app = re.sub(r"^.*\$\('#radio'\).*\n", '', app, flags=re.M)
    (target / 'app.js').write_text(app)
    page = (ROOT / 'index.html').read_text()
    page = re.sub(r'    <div class="visualizer-controls".*?</div>\n', '', page, flags=re.S)
    page = re.sub(r'^.*<button id="radio".*\n', '', page, flags=re.M)
    page = page.replace('Play the radio, open an audio file, or use your microphone.', 'Open an audio file or use your microphone.')
    page = page.replace('Choose the Classic Visualizer from Music.app or G-Force 5.9.8 to run in your browser.', 'This page runs Classic Visualizer from Music.app 1.7.2 in your browser.' if mode == 'music' else 'This page runs G-Force 5.9.8 in your browser.')
    page = page.replace('<title>iTunes Classic Visualizer</title>', f'<title>{TITLES[mode]}</title>')
    page = page.replace('class="title" href="./">iTunes Classic Visualizer', f'class="title" href="./">{TITLES[mode]}')
    # Render the previously approved history verbatim, including its references
    # and local images. Its text remains available after GitHub goes away.
    history = markdown.markdown((ROOT / 'README.md').read_text(), extensions=['tables', 'fenced_code', 'toc'])
    page = re.sub(r'<article id="history">.*?</article>', lambda _: f'<article id="history">{history}</article>', page, flags=re.S)
    (target / 'index.html').write_text(page)
    with (target / 'style.css').open('a') as stream:
        stream.write('\narticle img{max-width:100%;height:auto}article table{display:block;overflow-x:auto;border-collapse:collapse}article td,article th{padding:8px 12px;border-bottom:1px solid var(--border);text-align:left}article pre{overflow-x:auto}\n')
    (target / 'SHA256SUMS').write_text(''.join(f'{sha256(p)}  {p.relative_to(target)}\n' for p in sorted(target.rglob('*')) if p.is_file()))
    return target


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    if SITE.exists():
        raise SystemExit(f'Output already exists: {SITE}')
    for mode in TITLES:
        build(mode)
    # A real HTTP capture preserves MIME types and request URLs; enumerating
    # every file includes shaders and effects a short interactive crawl misses.
    ThreadingHTTPServer.request_queue_size = 128
    server = ThreadingHTTPServer(('127.0.0.1', 8771), functools.partial(Handler, directory=SITE))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        for mode, title in TITLES.items():
            target, identifier = SITE / mode, IDENTIFIERS[mode]
            item = OUTPUT / identifier
            item.mkdir(exist_ok=True)
            archive = item / f'{identifier}.warc.gz'
            base = f'http://localhost:8771/{mode}/'
            with capture_http(str(archive), append=False):
                for path in [''] + [p.relative_to(target).as_posix() for p in sorted(target.rglob('*')) if p.is_file()]:
                    response = requests.get(base + quote(path), timeout=30)
                    response.raise_for_status()
                    if path and hashlib.sha256(response.content).hexdigest() != sha256(target / path):
                        raise ValueError(f'Capture differs: {path}')
            wacz = item / f'{identifier}.wacz'
            with archive.open('rb') as stream:
                timestamp = next(ArchiveIterator(stream)).rec_headers.get_header('WARC-Date')
            pages = OUTPUT / f'{mode}-pages.jsonl'
            # HTTP clients do not emit browser navigation metadata. Supply the
            # known entry page explicitly so archive viewers can open it directly.
            pages.write_text(json.dumps({'id': mode, 'url': base, 'title': title, 'ts': timestamp}) + '\n')
            subprocess.run([str(Path(sys.executable).with_name('wacz')), 'create', str(archive), '-o', str(wacz), '--pages', str(pages), '--url', base, '--title', title], check=True)
            subprocess.run([str(Path(sys.executable).with_name('wacz')), 'validate', '-f', str(wacz)], check=True)
            with ZipFile(item / f'{identifier}.zip', 'w', ZIP_DEFLATED, compresslevel=9) as output:
                for path in sorted(target.rglob('*')):
                    if path.is_file():
                        output.write(path, path.relative_to(target))
            shutil.copy2(ROOT / 'README.md', item / 'README.md')
            subprocess.run(['git', 'archive', '--format=zip', f'--output={item / "source.zip"}', REVISION], cwd=ROOT, check=True)
            metadata = {'identifier': identifier, 'title': title, 'mediatype': 'software', 'collection': 'open_source_software', 'creator': ['Andy O’Meara', 'SoundSpectrum'] + (['Apple'] if mode == 'music' else []), 'subject': ['music visualization', 'G-Force', 'iTunes', 'generative art', 'software preservation', 'WebAssembly'], 'language': 'eng', 'source': f'https://github.com/pirate/itunes-visualizer/tree/{REVISION}'}
            (item / 'metadata.json').write_text(json.dumps(metadata, indent=2, ensure_ascii=False) + '\n')
            (item / 'SHA256SUMS').write_text(''.join(f'{sha256(p)}  {p.name}\n' for p in sorted(item.iterdir()) if p.is_file() and p.name != 'SHA256SUMS'))
            print(f'{identifier}: {sum(p.stat().st_size for p in item.iterdir()):,} bytes', flush=True)
    finally:
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    main()
