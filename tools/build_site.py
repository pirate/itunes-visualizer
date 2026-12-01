#!/usr/bin/env python3
"""Package the static player with revisioned assets for GitHub Pages."""
from pathlib import Path
import hashlib
import shutil
import subprocess

root = Path(__file__).resolve().parent.parent
output = root / "public"
commit = subprocess.check_output(["git", "rev-parse", "--short=12", "HEAD"], cwd=root, text=True).strip()
# Local changes can alter the runtime ABI before a commit exists. Include the
# packaged asset manifest and player bytes so reloads cannot reuse an older
# module under the same Git revision while a new build is being verified.
digest = hashlib.sha256()
for name in ("app.js", "audio-worklet.js", "style.css", "index.html", "public/music/SHA256SUMS"):
    digest.update(name.encode())
    digest.update((root / name).read_bytes())
if (root / 'public/gforce/SHA256SUMS').exists():
    digest.update((root / 'public/gforce/SHA256SUMS').read_bytes())
revision = f"{commit}-{digest.hexdigest()[:12]}"
output.mkdir(exist_ok=True)
for name in ("index.html", "app.js", "audio-worklet.js", "style.css", "NOTICE"):
    shutil.copy2(root / name, output / name)
shutil.copytree(root / "assets", output / "assets", dirs_exist_ok=True)

# The original Music bundle is packaged separately in public/music. Keep it
# intact while updating the player and revision browser modules together.
index = (output / "index.html").read_text()
for name in ("app.js", "style.css"):
    index = index.replace(f'"{name}"', f'"{name}?v={revision}"')
(output / "index.html").write_text(index)
app = (output / "app.js").read_text()
app = app.replace("'./music/load.js'", f"'./music/load.js?v={revision}'")
app = app.replace("'./gforce/load.js'", f"'./gforce/load.js?v={revision}'")
app = app.replace("'./audio-worklet.js'", f"'./audio-worklet.js?v={revision}'")
(output / "app.js").write_text(app)
print(f"Packaged {revision} in {output}")
