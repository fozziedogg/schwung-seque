#!/usr/bin/env bash
# Copy dist/seque to the Move. Each file goes to a temp name, then mv,
# so a dsp.so that Schwung has loaded is never overwritten in place
# (that corrupts the running copy).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

HOST="${MOVE_HOST:-ableton@move.local}"
DEST=/data/UserData/schwung/modules/tools/seque
SRC=dist/seque

[ -d "$SRC" ] || { echo "no $SRC: run scripts/build.sh first"; exit 1; }
# Refuse a stale build: any source newer than the built UI means build.sh
# did not finish since the last edit.
if [ -n "$(find src -type f -newer "$SRC/ui.js" | head -1)" ]; then
    echo "dist is older than src: run scripts/build.sh (and check it succeeded) first"; exit 1
fi

echo "== deploying to $HOST:$DEST"
LIBDIR="$(cd "$SRC" && ls -d lib-*)"
ssh -o ConnectTimeout=5 "$HOST" "mkdir -p '$DEST/.incoming'"
scp -q -r "$SRC"/* "$HOST:$DEST/.incoming/"
ssh "$HOST" "set -e; cd '$DEST/.incoming'
    for f in \$(find . -type f); do
        mkdir -p \"\$(dirname \"../\$f\")\"
        mv -f \"\$f\" \"../\$f\"
    done
    cd .. && rm -rf .incoming
    for d in lib lib-*; do [ -d \"\$d\" ] && [ \"\$d\" != '$LIBDIR' ] && rm -rf \"\$d\" || true; done
    ls -la . '$LIBDIR'"
# Your own grooves (scripts/grooves.mjs), if you made some: beside the projects.
if [ -f grooves/grooves.json ]; then
    ssh "$HOST" "mkdir -p /data/UserData/schwung/seque"
    scp -q grooves/grooves.json "$HOST:/data/UserData/schwung/seque/grooves.json.new"
    ssh "$HOST" "mv -f /data/UserData/schwung/seque/grooves.json.new /data/UserData/schwung/seque/grooves.json"
    echo "== grooves.json copied"
fi
# Your own devices (devices.json, see scripts/devices.mjs): only onto a Move that has none yet.
# Once it has one, the Move's copy is the real one (seque's browser page edits it there), so a
# deploy never overwrites it.
if [ -f devices/devices.json ]; then
    if ssh "$HOST" "test -f /data/UserData/schwung/seque/devices.json"; then
        echo "== devices.json: the Move has its own (left as it is)"
    else
        ssh "$HOST" "mkdir -p /data/UserData/schwung/seque"
        scp -q devices/devices.json "$HOST:/data/UserData/schwung/seque/devices.json.new"
        ssh "$HOST" "mv -f /data/UserData/schwung/seque/devices.json.new /data/UserData/schwung/seque/devices.json"
        echo "== devices.json copied (the Move had none)"
    fi
fi
echo "== done. Open seque from the Tools menu (Shift+Vol+Step 13)."
echo "   A new dsp.so takes effect the next time seque is opened."
