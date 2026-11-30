#!/bin/sh
set -eu
case "${1:-}" in
    ""|--cpu-only) ;;
    *) echo "Usage: $0 [--cpu-only]" >&2; exit 1 ;;
esac
repository_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
mkdir -p "$repository_root/local/generated"
kido_root="$repository_root/local/kido-wasm"
kido_revision=db147cc768ab357c43c57ce5d79e325de311b516
if [ ! -d "$kido_root/.git" ]; then
    git clone https://github.com/kido-sh/kido-wasm.git "$kido_root"
    git -C "$kido_root" checkout "$kido_revision"
fi
[ "$(git -C "$kido_root" rev-parse HEAD)" = "$kido_revision" ] || {
    echo "Unexpected kido-wasm revision" >&2; exit 1;
}
# Preserve original ARM64e branches and saturating SIMD conversion instructions.
# The patch extends the pinned decoder, without changing the extracted program.
if git -C "$kido_root" apply --check "$repository_root/tools/kido-arm64.patch" 2>/dev/null; then
    git -C "$kido_root" apply "$repository_root/tools/kido-arm64.patch"
else
    git -C "$kido_root" apply --reverse --check "$repository_root/tools/kido-arm64.patch"
fi
# Homebrew cargo can pick Homebrew rustc even when invoked through rustup. Use
# rustup's explicit compiler so its installed WASM standard library is honored.
rust_toolchain=${RUST_TOOLCHAIN:-stable}
RUSTC=$(rustup which --toolchain "$rust_toolchain" rustc) rustup run "$rust_toolchain" cargo build --locked --manifest-path "$repository_root/wasm/music/Cargo.toml" --config "patch.'https://github.com/kido-sh/kido-wasm.git'.kido-arm64-core.path='$kido_root/crates/arm64-core'" --target wasm32-unknown-unknown --release --target-dir "$repository_root/local/arm64-target"
cp "$repository_root/local/arm64-target/wasm32-unknown-unknown/release/itunes_visualizer_arm64.wasm" "$repository_root/local/generated/music.wasm"

# CI builds only the portable interpreter. Original assets come from verified
# checked snapshots; accessing the installed app is exclusively a macOS step.
if [ "${1:-}" = --cpu-only ]; then exit 0; fi
python3 "$repository_root/tools/inspect_music.py" --output "$repository_root/local/music" --image "$repository_root/local/generated/Music.arm64e.bin"
# Rebuild the complete local package from the installed app. The compiler trees
# stay pinned and Cargo caches unchanged builds. Updating checked snapshots is
# an explicit package_music.py --snapshot step after validating this build.
cd "$repository_root"
sh tools/build_air2.sh
python3 tools/extract_metallib.py --air2 "$repository_root/local/air2/target/release/air2"
python3 tools/extract_bundle.py
python3 tools/extract_math.py
python3 tools/extract_accelerate.py
# FontTools preserves the complete original glyph inventory while WOFF2 makes
# the native overlay faces loadable on browsers outside macOS.
if [ ! -x local/fonttools/bin/python ]; then python3 -m venv local/fonttools; fi
local/fonttools/bin/python -m pip install --quiet --disable-pip-version-check fonttools==4.60.1 brotli==1.2.1
local/fonttools/bin/python tools/extract_fonts.py
python3 tools/package_music.py --local
