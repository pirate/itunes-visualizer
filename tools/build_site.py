#!/usr/bin/env python3
"""Package the static player with revisioned assets for GitHub Pages."""
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parent.parent
output = root / "public"
revision = subprocess.check_output(["git", "rev-parse", "--short=12", "HEAD"], cwd=root, text=True).strip()
output.mkdir(exist_ok=True)
(output / "wasm").mkdir(exist_ok=True)
for name in ("index.html", "app.js", "style.css", "NOTICE"):
    shutil.copy2(root / name, output / name)
for name in ("gforce.js", "gforce.wasm", "gforce.data", "AUTHORS.G-Force", "COPYING.G-Force", "COPYING.LGPL-2.1"):
    shutil.copy2(root / "wasm" / name, output / "wasm" / name)
shutil.copytree(root / "assets", output / "assets", dirs_exist_ok=True)

# Pages caches static assets independently. Revision the whole WASM bundle so a
# new host never calls a cached module with a different exported C interface.
index = (output / "index.html").read_text()
for name in ("app.js", "style.css"):
    index = index.replace(f'"{name}"', f'"{name}?v={revision}"')
(output / "index.html").write_text(index)
app = (output / "app.js").read_text()
app = app.replace("'./wasm/gforce.js'", f"'./wasm/gforce.js?v={revision}'")
app = app.replace("`./wasm/${path}`", f"`./wasm/${{path}}?v={revision}`")
(output / "app.js").write_text(app)
print(f"Packaged {revision} in {output}")
