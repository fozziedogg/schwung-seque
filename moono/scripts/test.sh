#!/usr/bin/env bash
# Desktop tests: the engine's checks (aliasing, tracking, CPU, denormals), then the plugin through
# a simulated host and Schwung's param-pages validator. Needs cc, node, and ../ref/schwung (seque's).
set -euo pipefail
cd "$(dirname "$0")/.."
make -s build/render
echo "== engine"
build/render check
echo "== plugin (host simulator)"
cc -O2 -std=gnu11 -Wall -Wextra -Wno-unused-parameter -Werror -o build/host_sim tests/host_sim.c src/plugin.c dsp/moono_dsp.c dsp/moono_cc.c dsp/moono_delay.c dsp/dfam.c -lm
build/host_sim
echo "== dfam"
cc -O2 -std=gnu11 -Wall -Wextra -Werror -o build/dfam_test tests/dfam_test.c dsp/dfam.c -lm
build/dfam_test
echo "== contract (Schwung param-pages validator)"
node tests/validate_contract.mjs
echo "== screen (ui/)"
node --test tests/ui.test.mjs tests/glue.test.mjs 2>&1 | tail -n 8 | grep -E "pass|fail|skipped"
node --test tests/ui.test.mjs tests/glue.test.mjs >/dev/null 2>&1
