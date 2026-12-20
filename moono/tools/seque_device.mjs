#!/usr/bin/env node
/*
 * Moono as a seque device: its CC map (dsp/moono_cc.c) with the screen's labels
 * (ui/pages.mjs), so seque's CC knobs and LFO name Moono's controls.
 *
 *   node tools/seque_device.mjs                 print the device entry
 *   node tools/seque_device.mjs devices.json    put it into a devices.json (replacing MOONO)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { PARAMS, PAGES } from "../ui/pages.mjs";

const here = new URL("..", import.meta.url).pathname;
const src = readFileSync(here + "src/plugin.c", "utf8");
const map = readFileSync(here + "dsp/moono_cc.c", "utf8");

/* the shared CC map's rows (dsp/moono_cc.c), and the slot plugin's macros */
const table = map.slice(map.indexOf("const moono_cc_t MOONO_CCS[]"), map.indexOf("const int MOONO_NCCS"));
const ccs = [...table.matchAll(/\{\s*(\d+),\s*"(\w+)"/g)].map((m) => [Number(m[1]), m[2]]);
const macro1 = Number(/#define CC_MACRO1 (\d+)/.exec(src)[1]);
const nmacros = Number(/#define NMACROS (\d+)/.exec(src)[1]);

/* seque shows 4 letters and 14 characters, in capitals: where Moono's own would clash or run over */
const SHORT = { lfo_sync: "LSYN", osc_sync: "OSYN", lfo_dest: "LTO", mod_dest: "MTO" };
const NAME = { a_dshape: "AMP DEC SHAPE", f_dshape: "FILT DEC SHAPE", press_filt: "PRESS > FILT",
               lfo_filt: "LFO > FILT", contour: "FILT ENV AMT", osc2_lo: "OSC 2 LO",
               ffm_src: "FILTER FM SRC", ffm_ncol: "FM NOISE COL" };

export function device() {
    const params = ccs.map(([cc, key]) => {
        const prm = PARAMS[key];
        const short = SHORT[key] || (prm ? prm.label : key.slice(0, 4));
        const name = NAME[key] || (prm ? prm.name : key);
        return [short.toUpperCase().slice(0, 4), name.toUpperCase().slice(0, 14), cc];
    });
    for (let i = 0; i < nmacros; i++) params.push([`MAC${i + 1}`, `MACRO ${i + 1}`, macro1 + i]);
    params.push(["WHL", "MOD WHEEL", 1]);   /* MOD>'s source: seque's LFO or a CC motion can be the wheel */
    const play = PAGES.find((p) => p.id === "play").keys;
    const knobs = play.map((k) => {                                   /* (BRIT, LEN: the macro CCs) */
        const m = /^macro(\d)$/.exec(k);
        return m ? `MAC${m[1]}` : params[ccs.findIndex(([, key]) => key === k)][0];
    });
    return { id: "moono", on: "move", name: "MOONO", params, knobs };   /* it lives in a Move track's slot (seque: MOVE tracks) */
}

const out = process.argv[2];
const d = device();
if (!out) process.stdout.write(JSON.stringify(d, null, 1) + "\n");
else {
    const file = JSON.parse(readFileSync(out, "utf8"));
    file.devices = (file.devices || []).filter((x) => (x.id || x.name || "").toLowerCase() !== "moono");
    file.devices.push(d);
    writeFileSync(out, JSON.stringify(file, null, 1) + "\n");
    console.log(`${out}: MOONO, ${d.params.length} parameters, knobs ${d.knobs.join(" ")}`);
}
