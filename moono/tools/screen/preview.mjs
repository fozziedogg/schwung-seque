/*
 * Pictures of Moono's screen, drawn on the Mac with the Move's fonts by the same code the Move
 * runs (ui/controller.mjs, ui/screen.mjs). A fake synth answers get/set with the defaults from
 * build/contract.json (written by tests/host_sim). Usage: node tools/screen/preview.mjs [outdir]
 */
import { readFileSync, mkdirSync } from "node:fs";
import { createDisplay } from "./gfx.mjs";
import { fakeMacros } from "./factory.mjs";
import { createController } from "../../ui/controller.mjs";
import { draw } from "../../ui/screen.mjs";

const out = process.argv[2] || "build/screens";
mkdirSync(out, { recursive: true });

export function fakeSynth() {
    const c = JSON.parse(readFileSync("build/contract.json", "utf8"));
    const contract = typeof c.chain_params === "string" ? JSON.parse(c.chain_params) : c.chain_params;
    const vals = {}, defs = {};
    for (const p of contract) if (p.key && p.default !== undefined) { vals[p.key] = String(p.default); defs[p.key] = String(p.default); }
    Object.assign(vals, { preset: "1", preset_count: "8", preset_name: "Model Bass", cpu: "4.4",
        preset_names: "Init|Model Bass|Pluck Bass|Sub Bass|Fat Lead|Brass|Acid|Whistle" });
    const mac = fakeMacros(vals);
    const log = [];
    return {
        vals, log,
        get: (k) => (k in vals ? vals[k] : null),
        set: (k, v) => { log.push([k, v]); vals[k] = /^macro/.test(k) ? mac(k, v) : v === "default" ? defs[k] : v; },
    };
}

const g = createDisplay("build/fonts");
const io = fakeSynth();
const ctl = createController(io);
ctl.open();
let t = 1000;
const shot = (name) => { draw(g, ctl); g.savePng(`${out}/${name}.png`); };

/* something to look at: Osc 2 a fifth and 3 cents up, square, vibrato, a fade-in */
Object.assign(io.vals, { osc2_tune: "7.03", osc2_wave: "2", pw: "6", lfo_pitch: "3", lfo_fade: "-2.5", keytrack: "5" });
ctl.open();

for (let p = 0; p < 7; p++) { ctl.setPage(p); shot(`page${p + 1}`); }
/* touch: the value in its cell; turn: the takeover. [page, knob, detents, name] */
const turn = (page, knob, d, name, shift) => {
    ctl.setPage(page); ctl.knobTouch(knob, true, t); if (shift) ctl.setShift(true);
    if (d) ctl.knobTurn(knob, d, t);
    ctl.setShift(false); shot(name);
    ctl.knobTouch(knob, false, t += 50); ctl.poll(t += 3000);
};
turn(0, 1, 0, "touch_res"); turn(0, 5, 0, "touch_tune");
turn(0, 0, 3, "turn_cutoff"); turn(0, 1, 30, "turn_res"); turn(0, 2, 2, "turn_envamt"); turn(0, 7, 4, "turn_drive");
turn(0, 4, 2, "turn_glide"); turn(0, 5, 4, "turn_tune"); turn(0, 5, 2, "turn_tune_cents", true);
turn(1, 0, 4, "turn_wave1"); turn(1, 2, 6, "turn_pw"); turn(1, 4, -40, "turn_osc2lvl");
turn(2, 0, 4, "turn_aattack"); turn(2, 6, -3, "turn_fsustain");
turn(3, 1, 2, "turn_lforate"); turn(3, 4, 15, "turn_fade"); turn(3, 5, 4, "turn_modctrl");
turn(2, 1, 1, "turn_adec_natural"); turn(2, 1, 100, "turn_adec_shape", true); turn(2, 5, 200, "turn_fdec_shape", true);
turn(3, 2, 12, "turn_lfotrig_one"); turn(3, 1, 4, "turn_lfosync", true); turn(3, 1, 8, "turn_lforate_tempo");
turn(1, 6, 4, "turn_subwave", true);
turn(0, 0, 4, "turn_keytrack", true); turn(1, 5, 9, "turn_tune_up"); turn(1, 3, 4, "turn_sync", true); turn(1, 4, 4, "turn_lo", true); turn(1, 7, 4, "turn_pink", true);
ctl.setPage(4); ctl.poll(t += 2000); shot("page5_cpu");
ctl.jogClick(); ctl.jog(1, t); ctl.jog(1, t); shot("presets"); ctl.back();
ctl.setPage(6);
ctl.knobTouch(2, true, t); ctl.knobTurn(2, 1, t); shot("macro_unassigned");
ctl.jog(1, t); ctl.jog(1, t); shot("macro_assign");
ctl.knobTouch(2, false, t += 50); ctl.poll(t += 3000);
ctl.knobTouch(0, true, t); for (let k = 0; k < 4; k++) ctl.jog(1, t); ctl.knobTouch(0, false, t += 50); ctl.poll(t += 3000);
shot("macro_page");
console.log(`wrote ${out}/*.png`);
