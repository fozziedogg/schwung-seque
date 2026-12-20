#!/usr/bin/env bash
# Build seque: dsp.so (in Docker) + UI files -> dist/seque/ and a tarball.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export PATH="$HOME/.docker/bin:$PATH"

MODULE_ID=seque
IMAGE=seque-builder
DIST="dist/$MODULE_ID"

# Unit tests first (they copy Moono in from moono/ too): a build that fails its tests is not shipped.
"$ROOT/scripts/test.sh"

if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "== building Docker image $IMAGE"
    docker build -t "$IMAGE" -f scripts/Dockerfile scripts
fi

echo "== compiling dsp.so"
rm -rf dist build/dsp
mkdir -p "$DIST" build/dsp
docker run --rm -v "$ROOT:/build" -u "$(id -u):$(id -g)" "$IMAGE" sh -c '
    set -e
    gcc -std=c11 -O2 -Wall -Wextra -Werror -fPIC -shared \
        -Isrc/dsp/include -Isrc/dsp \
        -o build/dsp/dsp.so src/dsp/seque.c src/dsp/protocol.c src/dsp/midi_out.c src/dsp/engine.c src/dsp/pads.c src/dsp/arp.c src/dsp/euclid.c src/dsp/poly.c src/dsp/lfo.c src/dsp/synth.c src/dsp/buscomp.c src/dsp/web.c src/dsp/moono_host.c src/dsp/moono/moono_dsp.c src/dsp/moono/moono_cc.c src/dsp/moono/moono_delay.c src/dsp/moono/moono_spring.c src/dsp/moono/dfam.c -lm
    file build/dsp/dsp.so
    # Must not need a newer glibc than the Move has (2.35).
    newest=$(objdump -T build/dsp/dsp.so | grep -o "GLIBC_[0-9.]*" | sort -V | tail -1)
    echo "newest glibc symbol: $newest"
    case "$newest" in GLIBC_2.3[6-9]*|GLIBC_2.[4-9]*) echo "glibc too new"; exit 1;; esac
'

cp build/dsp/dsp.so "$DIST/dsp.so"
# Schwung re-reads ui.js on every open, but QuickJS caches what it imports
# by path until the shadow UI restarts. So the libs go in a folder named
# after their content, and ui.js is rewritten to import from it.
LIBHASH="$(cat src/lib/*.mjs | shasum | cut -c1-8)"
LIBDIR="lib-$LIBHASH"
mkdir -p "$DIST/$LIBDIR"
cp src/lib/*.mjs "$DIST/$LIBDIR/"
cp src/module.json "$DIST/"
# the browser page (Schwung's Tool tab, move.local:7700); a "//@include x.mjs" line inside it
# becomes that lib file, its exports plain globals (one tested copy of the code)
awk '/^[ \t]*\/\/@include [a-z_]+\.mjs[ \t]*$/ { f = "src/lib/" $2; while ((getline l < f) > 0) { sub(/^export /, "", l); print l } close(f); next } { print }' src/web_ui.html > "$DIST/web_ui.html"
grep -qE "^[[:space:]]*//@include " "$DIST/web_ui.html" && { echo "web_ui.html include failed"; exit 1; }
cp src/help.json "$DIST/"                  # the Help viewer (Global Settings > System > Help)
sed "s#\"./lib/#\"./$LIBDIR/#g" src/ui.js > "$DIST/ui.js"
grep -q "./$LIBDIR/" "$DIST/ui.js" || { echo "ui.js import rewrite failed"; exit 1; }
cp LICENSE "$DIST/LICENSE"

(cd dist && tar -czf "$MODULE_ID-module.tar.gz" "$MODULE_ID")
echo "== built dist/$MODULE_ID-module.tar.gz"
ls -la "$DIST" "$DIST/$LIBDIR"
