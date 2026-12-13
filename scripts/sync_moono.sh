#!/usr/bin/env bash
# Bring Moono in from moono/ (its source, tests and tools live there): its engine and slot plugin (src/dsp/moono, built into the DSP
# by src/dsp/moono_host.c) and its screen (src/lib/moono_*.mjs, Shift + Sample on a MOONO track).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
M="$ROOT/moono"
mkdir -p "$ROOT/src/dsp/moono"
for f in moono_dsp.c moono_dsp.h params.h moono_cc.c moono_cc.h moono_delay.c moono_delay.h; do cp "$M/dsp/$f" "$ROOT/src/dsp/moono/$f"; done
# the slot plugin, its includes pointed at the copies beside it
sed -e 's#"\.\./dsp/moono_dsp\.h"#"moono_dsp.h"#' -e 's#"\.\./dsp/moono_cc\.h"#"moono_cc.h"#' -e 's#"\.\./dsp/moono_delay\.h"#"moono_delay.h"#' -e 's#"\.\./dsp/moono_fx\.h"#"moono_fx.h"#' \
    "$M/src/plugin.c" > "$ROOT/src/dsp/moono/moono_plugin.inc"
# the screen: flat beside seque's libs, prefixed (seque has its own leds.mjs)
for f in pages controller screen graphs leds macros; do
    sed -E 's#from "\./(pages|controller|screen|graphs|leds|macros)\.mjs"#from "./moono_\1.mjs"#g' \
        "$M/ui/$f.mjs" > "$ROOT/src/lib/moono_$f.mjs"
done
echo "== Moono (engine, plugin, screen) copied from moono/"
