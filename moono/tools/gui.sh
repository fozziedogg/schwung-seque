#!/usr/bin/env bash
# Build the engine for the browser and open the test bench at http://localhost:8765
# Needs zig (brew install zig) and python3. Ctrl+C stops the server.
set -euo pipefail
cd "$(dirname "$0")/.."
zig cc --target=wasm32-wasi -O2 -s -mexec-model=reactor -o web/moono.wasm web/moono_wasm.c dsp/moono_dsp.c
PORT="${PORT:-8765}"
echo "moono test bench: http://localhost:$PORT"
( sleep 1; open "http://localhost:$PORT" ) &
exec python3 -m http.server "$PORT" --bind 127.0.0.1 --directory web
