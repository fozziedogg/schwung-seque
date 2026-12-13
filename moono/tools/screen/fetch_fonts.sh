#!/bin/sh
# Copy the Move's bitmap fonts for the screen preview and tests (build/fonts).
set -e
HOST=${MOVE_HOST:-ableton@move.local}
mkdir -p build/fonts
scp -q "$HOST:/data/UserData/schwung/host/font.png*" "$HOST:/data/UserData/schwung/host/fonts/tamzen-1[2-6].png*" \
    "$HOST:/data/UserData/schwung/host/fonts/tamzen-20.png*" build/fonts/
ls build/fonts
