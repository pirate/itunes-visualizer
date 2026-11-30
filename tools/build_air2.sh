#!/bin/sh
# Pin the compiler source so extracted shaders use the same tested lowering.
set -eu
repository_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
air2_dir="$repository_root/local/air2"
air2_commit=e1c0aaf7f2b14886203e8a66dc4bd32b4fce70c6
mkdir -p "$repository_root/local"
if [ ! -e "$air2_dir" ]; then
    git clone --no-checkout https://github.com/kido-sh/air2.git "$air2_dir"
    git -C "$air2_dir" checkout --detach "$air2_commit"
fi
if [ "$(git -C "$air2_dir" rev-parse HEAD)" != "$air2_commit" ]; then
    printf '%s\n' "Expected air2 at $air2_commit in $air2_dir" >&2
    exit 1
fi
# Repeated builds preserve the checked-out compiler. Refuse an incompatible patch
# instead of resetting a checkout that may contain useful local changes.
if git -C "$air2_dir" apply --check "$repository_root/tools/air2.patch" 2>/dev/null; then
    git -C "$air2_dir" apply "$repository_root/tools/air2.patch"
elif ! git -C "$air2_dir" apply --reverse --check "$repository_root/tools/air2.patch" 2>/dev/null; then
    printf '%s\n' 'The air2 checkout does not match the expected compiler patch.' >&2
    exit 1
fi
cargo build --manifest-path "$air2_dir/Cargo.toml" -p air2-cli --no-default-features --release
printf '%s\n' "$air2_dir/target/release/air2"
