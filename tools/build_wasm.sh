#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Pin the actual historic engine; platform glue stays reviewable in wasm/.
revision=2aaaf043d940b77d8d78063fb5345fe025608090
source_dir="${GFORCE_SOURCE_DIR:-$PWD/local/libvisual/gforce}"
if [ ! -d "$source_dir" ]; then
  mkdir -p "$source_dir"
  curl -fL "https://codeload.github.com/Libvisual/libvisual/tar.gz/$revision" | tar -xz -C "$source_dir" --strip-components=5 "libvisual-$revision/libvisual-plugins/plugins/actor/gforce"
fi
# Apply only the browser clock, 32-bit random-range fix, and explicit prefs flush.
if patch --batch --forward -d "$source_dir" -p1 --dry-run < wasm/browser.patch >/dev/null 2>&1; then
  patch --batch --forward -d "$source_dir" -p1 < wasm/browser.patch
elif ! patch --batch --force -d "$source_dir" -p1 -R --dry-run < wasm/browser.patch >/dev/null 2>&1; then
  echo "G-Force source differs from the pinned source and browser patch." >&2
  exit 1
fi
emxx="${EMXX:-em++}"
includes=(-Iwasm/include -I"$source_dir/Common" -I"$source_dir/GForceCommon/Headers" -I"$source_dir/unix/Headers" -I"$source_dir/unix/libmfl")
for directory in GeneralTools UI io math; do includes+=(-I"$source_dir/Common/$directory/Headers"); done
sources=("$source_dir"/Common/GeneralTools/*.cpp "$source_dir"/Common/io/*.cpp "$source_dir"/Common/math/*.cpp "$source_dir"/Common/UI/EgOSUtils.cpp "$source_dir"/Common/UI/PixPort.cpp "$source_dir"/Common/UI/ScreenDevice.cpp "$source_dir"/GForceCommon/*.cpp local/libvisual/mfl.o wasm/bridge.cpp)
mkdir -p local/libvisual
"${EMCC:-${emxx%em++}emcc}" -c "$source_dir/unix/libmfl/mfl.c" "${includes[@]}" -O2 -o local/libvisual/mfl.o
"$emxx" "${sources[@]}" "${includes[@]}" -DUNIX_X=1 -DDATADIR='"/gforce"' -std=c++17 -O2 -fno-strict-aliasing -Wno-deprecated -Wno-register -Wno-multichar -Wno-format -Wno-deprecated-declarations -fexceptions -sDISABLE_EXCEPTION_CATCHING=0 -sALLOW_MEMORY_GROWTH=1 -sMODULARIZE=1 -sEXPORT_NAME=createGForce -sEXPORT_ES6=1 -sENVIRONMENT=web,node -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32,UTF8ToString,FS -sFORCE_FILESYSTEM=1 --preload-file "$source_dir/GForceWaveShapes@/gforce/GForceWaveShapes" --preload-file "$source_dir/GForceDeltaFields@/gforce/GForceDeltaFields" --preload-file "$source_dir/GForceColorMaps@/gforce/GForceColorMaps" --preload-file "$source_dir/GForceParticles@/gforce/GForceParticles" --preload-file "$source_dir/deffont@/gforce/deffont" --exclude-file "*/CMakeLists.txt" -o wasm/gforce.js
