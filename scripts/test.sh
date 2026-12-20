#!/usr/bin/env bash
# Laptop tests: Node (UI logic) + native C (DSP logic, with sanitizers).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# Moono: its own tests (engine, plugin, screen), then its copy into src/ (what seque builds and runs)
echo "== moono"
bash moono/scripts/test.sh
bash scripts/sync_moono.sh

echo "== node tests"
node --import ./tests/support/register.mjs --test tests/*.test.mjs

echo "== dsp tests"
mkdir -p build
cc -std=c11 -Wall -Wextra -Werror -fsanitize=address,undefined \
    -o build/test_dsp tests/c/test_dsp.c src/dsp/protocol.c src/dsp/midi_out.c
./build/test_dsp
cc -std=c11 -Wall -Wextra -Werror -fsanitize=address,undefined \
    -o build/test_engine tests/c/test_engine.c src/dsp/engine.c src/dsp/arp.c src/dsp/euclid.c src/dsp/poly.c src/dsp/lfo.c src/dsp/midi_out.c -lm
./build/test_engine
cc -std=c11 -Wall -Wextra -Werror -fsanitize=address,undefined \
    -o build/test_pads tests/c/test_pads.c src/dsp/pads.c src/dsp/midi_out.c
./build/test_pads
cc -std=c11 -Wall -Wextra -Werror -fsanitize=address,undefined \
    -o build/test_arp tests/c/test_arp.c src/dsp/arp.c
./build/test_arp
cc -std=c11 -Wall -Wextra -Werror -fsanitize=address,undefined \
    -o build/test_euclid tests/c/test_euclid.c src/dsp/euclid.c
./build/test_euclid
cc -std=c11 -Wall -Wextra -Werror -fsanitize=address,undefined \
    -o build/test_poly tests/c/test_poly.c src/dsp/poly.c src/dsp/lfo.c -lm
./build/test_poly
cc -std=c11 -Wall -Wextra -Werror -fsanitize=address,undefined \
    -o build/test_web tests/c/test_web.c src/dsp/web.c
./build/test_web
cc -std=c11 -Wall -Wextra -Werror -fsanitize=address,undefined -Isrc/dsp/include -Isrc/dsp \
    -o build/test_plugin tests/c/test_plugin.c src/dsp/seque.c src/dsp/protocol.c src/dsp/midi_out.c \
    src/dsp/engine.c src/dsp/pads.c src/dsp/arp.c src/dsp/euclid.c src/dsp/poly.c src/dsp/lfo.c \
    src/dsp/synth.c src/dsp/buscomp.c src/dsp/web.c src/dsp/moono_host.c src/dsp/moono/moono_dsp.c src/dsp/moono/moono_cc.c src/dsp/moono/moono_delay.c src/dsp/moono/moono_spring.c src/dsp/moono/dfam.c -lm
./build/test_plugin build/ui_cmds.txt
cc -std=c11 -Wall -Wextra -Werror -fsanitize=address,undefined -Isrc/dsp/include -Isrc/dsp \
    -o build/test_synth tests/c/test_synth.c src/dsp/midi_out.c src/dsp/synth.c src/dsp/buscomp.c src/dsp/web.c src/dsp/moono_host.c src/dsp/moono/moono_dsp.c src/dsp/moono/moono_cc.c src/dsp/moono/moono_delay.c src/dsp/moono/moono_spring.c src/dsp/moono/dfam.c -lm
./build/test_synth
cc -std=c11 -Wall -Wextra -Werror -fsanitize=address,undefined -o build/test_buscomp tests/c/test_buscomp.c src/dsp/buscomp.c -lm
./build/test_buscomp
