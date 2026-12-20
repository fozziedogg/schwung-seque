// Moono's own screen: the page table against the plugin's controls, the gestures, and that every
// label and value fits in the Move's fonts. Run: node --test tests/ (after tests/host_sim, which
// writes build/contract.json; the font checks need build/fonts: tools/screen/fetch_fonts.sh).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { PAGES, PARAMS, MACRO_PAGE, ASSIGNABLE, SETTINGS, shiftOf, range, valueText, cellText, wire } from "../ui/pages.mjs";
import { createController } from "../ui/controller.mjs";
import { draw, enumStrip, FONT_MID, FONT_BIG, FONT_DEFAULT } from "../ui/screen.mjs";
import { createDisplay } from "../tools/screen/gfx.mjs";
import { fakeMacros } from "../tools/screen/factory.mjs";
const PG = (id) => PAGES.findIndex((p) => p.id === id);   /* a page by name, wherever it sits */

const c = JSON.parse(readFileSync("build/contract.json", "utf8"));
const chain = typeof c.chain_params === "string" ? JSON.parse(c.chain_params) : c.chain_params;
const byKey = Object.fromEntries(chain.map((p) => [p.key, p]));
const pages = typeof c.ui_pages === "string" ? JSON.parse(c.ui_pages) : c.ui_pages;

const isMacro = (k) => /^macro\d$/.test(k || "");
test("every control on the screen is one of the plugin's, with its range and options", () => {
    for (const pg of PAGES) {
        assert.equal(pg.keys.length, 8, pg.name);
        for (const k of pg.keys) {
            if (!k || isMacro(k)) continue;                       /* a blank knob; a macro (the screen's own) */
            const cp = byKey[k], prm = PARAMS[k];
            assert.ok(cp, `${k} is not in chain_params`);
            assert.ok(prm, `${k} has no screen entry`);
            if (prm.kind === "enum") {
                assert.equal(cp.type, "enum", k);
                assert.equal(cp.options.length, prm.opts.length, `${k} options`);
            } else assert.deepEqual([cp.min, cp.max], range(prm), `${k} range`);
        }
    }
});

test("every control the plugin has is somewhere on the screen, once", () => {
    const shown = PAGES.slice(1).flatMap((p) => p.keys).filter((k) => k && !isMacro(k));
    assert.equal(new Set(shown).size, shown.length, "a control on two pages (MAIN aside)");
    /* (Quality: not on the screen, always High, 4x) */
    for (const p of chain) if (!["cpu", "preset", "quality"].includes(p.key)) assert.ok(ASSIGNABLE.includes(p.key), `${p.key} missing`);
});

test("the surfaces' ui_pages match the screen's pages (they have no macros: MAIN keeps GLID AGE there)", () => {
    assert.deepEqual(pages.levels.root.knobs, PAGES[0].keys.map((k) => k === "macro1" ? "glide" : k === "macro2" ? "age" : k));
    for (const pg of PAGES.slice(1)) assert.deepEqual(pages.levels[pg.id].knobs, pg.keys.map((k) => isMacro(k) ? null : k), pg.name);
});

function fake() {
    const vals = {}, log = [];
    for (const p of chain) vals[p.key] = String(p.default);
    Object.assign(vals, { preset: "0", preset_count: "3", preset_name: "Init", preset_names: "Init|Bass|Lead", cpu: "4.4" });
    const mac = fakeMacros(vals);
    return { vals, log, get: (k) => (k in vals ? vals[k] : null), set: (k, v) => { log.push([k, v]); vals[k] = mac(k, v); } };
}

test("knobs: Schwung's feel: 0.5% of the range a detent however fast, Shift finer, enums 4 detents", () => {
    const io = fake(), ctl = createController(io);
    io.vals.cutoff = "5.5";                                       /* (room above: Init's is 8.05) */
    ctl.open();
    ctl.knobTurn(6, 1, 1000);                                     /* cutoff 5.5 -> +0.05 */
    assert.equal(io.vals.cutoff, "5.5500");
    for (let t = 2000; t < 2100; t += 10) ctl.knobTurn(6, 1, t);  /* fast: still 0.05 a detent */
    assert.equal(io.vals.cutoff, "6.0500");
    ctl.setShift(true); ctl.knobTurn(6, 1, 3000); ctl.setShift(false);   /* Shift: a tenth (CUT, RES keep their fine) */
    assert.equal(io.vals.cutoff, "6.0550");
    ctl.setShift(true); ctl.knobTurn(6, -1, 3001); ctl.setShift(false);
    assert.equal(io.vals.cutoff, "6.0500");
    const env = ctl.state.values.contour;
    ctl.setShift(true); ctl.knobTurn(5, 4, 3100); ctl.setShift(false);
    assert.equal(ctl.state.values.contour, env, "Shift + ENV turns key tracking instead");
    assert.ok(io.vals.keytrack !== undefined);
    ctl.setShift(true); ctl.knobTurn(2, 4, 3200); ctl.setShift(false);
    assert.ok(io.vals.bass_comp !== undefined, "Shift + DRIV: bass comp");
    for (let t = 4000; t < 9000; t += 10) ctl.knobTurn(6, 5, t);
    assert.equal(io.vals.cutoff, "10.0000");
    ctl.setPage(PG("osc"));
    ctl.setShift(true);                                     /* (Shift + 1LVL: its wave) */
    ctl.knobTouch(0, true, 10000);
    for (let k = 0; k < 3; k++) ctl.knobTurn(0, 1, 10000 + k);
    assert.equal(io.vals.osc1_wave, "0", "three detents: no change yet (Saw, the knob's first)");
    ctl.knobTurn(0, 1, 10003);
    assert.equal(io.vals.osc1_wave, "1", "Square, next in the knob's order");
});

test("FX apart (a host with a button for it: seque): the jog passes over it, it has no neighbours", () => {
    const ctl = createController({ ...fake(), fxApart: true }), seen = [0];
    ctl.open();
    for (let k = 0; k < 10; k++) { ctl.jog(1, 0); if (ctl.state.page !== seen[seen.length - 1]) seen.push(ctl.state.page); }
    assert.deepEqual(seen.map((p) => PAGES[p].id), ["play", "env", "osc", "filter", "mod", "misc"]);
    ctl.arrow(-1); ctl.arrow(-1);
    assert.equal(PAGES[ctl.state.page].id, "filter", "and back over it");
    ctl.setPage(PG("fx")); ctl.jog(1, 0); ctl.arrow(-1);
    assert.equal(ctl.state.page, PG("fx"), "on it: the jog does nothing");
});

test("pages: jog and arrows stop at the ends; a touch highlights, a turn takes the screen", () => {
    const io = fake(), ctl = createController(io);
    ctl.open();
    ctl.jog(-1, 0);
    assert.equal(ctl.state.page, 0, "Play is the first page: no wrap");
    for (let k = 0; k < 20; k++) ctl.arrow(1);
    assert.equal(ctl.state.page, MACRO_PAGE, "Macro is the last");
    ctl.jog(1, 0);
    assert.equal(ctl.state.page, MACRO_PAGE, "no wrap");
    ctl.setPage(0);
    ctl.knobTurn(2, 1, 1000);
    assert.ok(ctl.state.overlay);
    ctl.poll(1400); assert.ok(ctl.state.overlay, "an untouched turn: still up at 0.4 s");
    ctl.poll(1600); assert.equal(ctl.state.overlay, null, "gone after 0.5 s");
    ctl.knobTouch(2, true, 2000); ctl.poll(2001);
    assert.equal(ctl.state.overlay, null, "a touch alone only highlights");
    ctl.knobTurn(2, 1, 2100); ctl.poll(5000);
    assert.ok(ctl.state.overlay, "turned and held: stays");
    ctl.knobTouch(2, false, 5000);
    assert.equal(ctl.state.overlay, null, "let go: the page at once");
});

test("MAIN: BRIT LEN on 1, 2; MISC: GLID AGE MOD> --, VELF VELA VEL> KEY>; crossed out at centre; own colours", async () => {
    const { liveValue } = await import("../ui/macros.mjs");
    const { isOff, COLORS } = await import("../ui/pages.mjs");
    const { knobColors } = await import("../ui/leds.mjs");
    const io = fake(), ctl = createController(io), g = textDisplay();
    io.vals.cutoff = "5.5";                                       /* (room for BRIT's +3: Init's is 8.05) */
    ctl.open();
    draw(g, ctl);
    assert.deepEqual(labelRows(g), ["BRIT", "LEN", "DRIV", "SUB", "fDEC", "ENV", "CUT", "RES"]);
    assert.ok([0, 1].every((k) => COLORS.key.includes(knobColors(ctl)[k])), "BRIT, LEN purple");
    assert.ok(COLORS.fx.includes(knobColors(ctl)[2]), "DRIV blue");
    for (let n = 0; n < 200; n++) ctl.knobTurn(0, 1, n);            /* BRIT, all the way */
    assert.equal(io.vals.macro1_v, "5.0000");
    assert.ok(!isOff(PARAMS.macro1, 5) && !isOff(PARAMS.macro1, -5), "turned either way: not crossed out");
    const st = ctl.state;
    assert.equal(st.values.cutoff, 5.5, "the sound as set stays");
    assert.ok(Math.abs(liveValue("cutoff", st.values, st.macros, st.mvals) - 8.5) < 1e-9, "played: +3");
    ctl.setPage(MACRO_PAGE);
    assert.equal(PAGES[MACRO_PAGE].id, "misc");
    draw(g, ctl);
    assert.deepEqual(labelRows(g), ["GLID", "AGE", "MOD>", "--", "VELF", "VELA", "VEL>", "KEY>"]);
    for (const k of [1, 2, 5, 7]) assert.ok(isOff(PARAMS["macro" + k], 0), `macro ${k} at centre: crossed out`);
    assert.ok(!PAGES.some((pg) => pg.keys.includes("macro3")), "no THIK");
    assert.equal(PARAMS.macro5.name, "Vel > Env Amount");
    assert.equal(PARAMS.macro7.name, "Key > Resonance");
    const ring = knobColors(ctl);
    for (const k of [4, 5]) assert.ok(COLORS.vel.includes(ring[k]), `knob ${k + 1}: velocity, white`);
    assert.ok(COLORS.key.includes(ring[6]), "VEL>, a macro: purple");
    assert.ok(COLORS.key.includes(ring[7]), "KEY> purple");
    for (let n = 0; n < 40; n++) ctl.knobTurn(7, 1, n);             /* KEY> +2 */
    assert.equal(io.vals.macro7_v, "2.0000");
});

test("VEL>, KEY>: Shift shows and turns what they push (ENV, RES, TUNE, ...); never cutoff or the amp", async () => {
    const { VEL_DESTS } = await import("../ui/macros.mjs");
    const io = fake(), ctl = createController(io), g = textDisplay();
    ctl.open();
    ctl.setPage(MACRO_PAGE);
    ctl.setShift(true);
    draw(g, ctl);
    assert.deepEqual(labelRows(g).slice(4), ["----", "----", "ENV", "RES"], "Shift: VEL> KEY> show their controls (VELF VELA: no layer)");
    for (let n = 0; n < 4; n++) ctl.knobTurn(6, 1, n);
    assert.equal(io.vals.macro5, "v|VEL>|emphasis");
    for (let n = 0; n < 4; n++) ctl.knobTurn(6, 1, n);
    assert.equal(io.vals.macro5, "v|VEL>|pitch");
    assert.equal(io.vals.macro5_v, "0", "the amount stays");
    for (let n = 0; n < 4; n++) ctl.knobTurn(7, -1, n);
    assert.equal(io.vals.macro7, "k|KEY>|contour");
    assert.equal(ctl.state.overlay.key, "macro7", "its screen while turned");
    ctl.poll(1e9);
    draw(g, ctl);
    assert.deepEqual(labelRows(g).slice(4), ["----", "----", "TUNE", "ENV"]);
    ctl.setShift(false);
    assert.equal(PARAMS.macro5.name, "Vel > Tune");
    for (const k of ["cutoff", "level", "a_attack", "vel_filt", "quality", "osc1_wave"]) assert.ok(!VEL_DESTS.includes(k), k);
    for (const k of ["contour", "emphasis", "pitch"]) assert.ok(VEL_DESTS.includes(k), k);
});

test("TUNE (OSC's knob 2): both oscillators, a semitone every 4 detents", () => {
    const io = fake(), ctl = createController(io);
    ctl.open();
    ctl.setPage(PG("osc"));
    for (let n = 0; n < 8; n++) ctl.knobTurn(1, 1, n);
    assert.equal(io.vals.pitch, "2.0000");
    assert.equal(io.vals.osc1_wave, String(byKey.osc1_wave.default), "1WAV itself stays");
});

test("Delete + touch resets a control; MENU (Settings, then the presets) opens, pick and load; Back closes", () => {
    const io = fake(), ctl = createController(io);
    ctl.open();
    ctl.setDelete(true); ctl.knobTouch(7, true, 0); ctl.setDelete(false); ctl.knobTouch(7, false, 1);
    assert.deepEqual(io.log.at(-1), ["emphasis", "default"]);
    ctl.jogClick();
    assert.deepEqual(ctl.state.presets.names, ["SETTINGS >", "Init", "Bass", "Lead"]);
    assert.equal(ctl.state.presets.cursor, 1, "on the sound's preset");
    ctl.jog(1, 0); ctl.jog(1, 0); ctl.jog(1, 0);
    assert.equal(ctl.state.presets.cursor, 3, "stops at the end");
    ctl.jogClick();
    assert.equal(io.vals.preset, "2");
    assert.equal(ctl.state.presets, null);
    ctl.jogClick(); assert.ok(ctl.back()); assert.equal(ctl.state.presets, null);
    assert.equal(ctl.back(), false, "nothing open: Back is the host's");
});

const fonts = existsSync("build/fonts/tamzen-20.png");
test("the knob overlay: names fit, values fit large or under the picture", { skip: !fonts && "no build/fonts" }, () => {
    const g = createDisplay("build/fonts");
    for (const k of ASSIGNABLE) {
        const prm = PARAMS[k], [lo, hi] = range(prm);
        const steps = prm.kind === "enum" ? hi - lo : 96;
        for (let s = 0; s <= steps; s++) {
            const t = valueText(prm, lo + (hi - lo) * s / steps);
            assert.ok(!/NaN|undefined/.test(t + wire(prm, lo + (hi - lo) * s / steps)), k);
            const shown = prm.kind === "enum" ? t.toUpperCase() : t;
            g.set_font(FONT_BIG);
            const big = !prm.graph && g.text_width(shown) <= 126;     /* (the overlay drops to the normal font when large won't fit) */
            g.set_font(FONT_DEFAULT);
            assert.ok(big || g.text_width(shown) <= 126, `${k} value ${t}`);
        }
    }
    g.set_font(FONT_DEFAULT);
});

test("every screen draws", { skip: !fonts && "no build/fonts" }, () => {
    const g = createDisplay("build/fonts"), io = fake(), ctl = createController(io);
    ctl.open();
    for (let p = 0; p < PAGES.length; p++) {
        ctl.setPage(p); draw(g, ctl);
        assert.ok(g.pixels.some((x) => x), PAGES[p].name);
        for (let k = 0; k < 8; k++) { ctl.knobTouch(k, true, 0); draw(g, ctl); ctl.knobTouch(k, false, 1); ctl.poll(2); }
    }
    ctl.jogClick(); draw(g, ctl); ctl.back();
});

test("Seque layout: labels fit their column, names and values the screen", { skip: !fonts && "no build/fonts" }, async () => {
    const { shortFor, shortValue } = await import("../ui/screen.mjs");
    const { cellText } = await import("../ui/pages.mjs");
    const g = createDisplay("build/fonts");
    g.set_font(FONT_DEFAULT);
    for (const pg of PAGES.slice(0, MACRO_PAGE))
        for (const k of pg.keys) if (k) assert.ok(g.text_width(shortFor(k)) <= 30, `${pg.id} ${k} ${shortFor(k)}`);
    for (const k of ASSIGNABLE) {
        const prm = PARAMS[k], [lo, hi] = range(prm);
        assert.ok(g.text_width(shortFor(k)) <= 30, `label ${k}`);
        assert.ok(g.text_width(prm.name.toUpperCase()) <= 128, `overlay name ${k}`);
        const steps = prm.kind === "enum" ? hi - lo : prm.kind === "semis" ? 4800 : 40;
        for (let s = 0; s <= steps; s++) {
            const v = lo + (hi - lo) * s / steps;
            const t = cellText(prm, v) || shortValue(g, valueText(prm, v));
            assert.ok(g.text_width(t) <= 32, `${k} touched value ${t}`);
        }
    }
});

test("OSC: a row an oscillator, the sub and noise at their ends; Shift: the waves said, SYNC, the voice; every control still somewhere", () => {
    assert.deepEqual(PAGES[PG("osc")].keys, ["osc1_lvl", "pitch", "pw", "sub_lvl", "osc2_lvl", "osc2_tune", "pw2", "noise_lvl"]);
    assert.deepEqual(PAGES[PG("osc")].keys.map(shiftOf), ["osc1_wave", null, "osc_sync", "sub_wave", "osc2_wave", null, "osc2_lo", "voice"]);
    assert.ok(SETTINGS.includes("noise_pink") && !SETTINGS.includes("osc2_lo"));
});

test("Osc 2 Tune: a turn steps semitones (4 detents, the cents kept), Shift + turn cents", () => {
    const io = fake(), ctl = createController(io);
    ctl.open(); ctl.setPage(PG("osc"));          /* Osc: knob 6 is 2TUN */
    ctl.setShift(true); for (let k = 0; k < 3; k++) ctl.knobTurn(5, 1, k); ctl.setShift(false);
    assert.equal(io.vals.osc2_tune, "0.0300");
    for (let k = 0; k < 3; k++) ctl.knobTurn(5, 1, 100 + k);
    assert.equal(io.vals.osc2_tune, "0.0300", "three detents: not yet");
    ctl.knobTurn(5, 1, 104);
    assert.equal(io.vals.osc2_tune, "1.0300", "a semitone, the 3 cents kept");
    for (let k = 0; k < 400; k++) ctl.knobTurn(5, -1, 200 + k);
    assert.equal(io.vals.osc2_tune, "-24.0000", "stops at two octaves down");
});

test("labels are crossed out when their route is off; knob rings take their group's colour", async () => {
    const { knobColors } = await import("../ui/leds.mjs");
    const { isOff, COLORS } = await import("../ui/pages.mjs");
    const io = fake(), ctl = createController(io);
    ctl.open();
    ctl.setPage(PG("mod"));                                /* Mod: VIB and FILT default to 0; WAVE yellow, VIB purple, FILT orange */
    assert.ok(isOff(PARAMS.lfo_pitch, ctl.state.values.lfo_pitch));
    assert.ok(!isOff(PARAMS.lfo_rate, ctl.state.values.lfo_rate));
    const c = knobColors(ctl);
    assert.ok(COLORS.lfo.includes(c[0]) && COLORS.pitch.includes(c[6]) && COLORS.filter.includes(c[7]), `Mod rings ${c}`);
    ctl.setPage(PG("osc"));                                /* Osc: 1WAV blue, 2WAV magenta, SUB white */
    const o = knobColors(ctl);
    assert.ok(COLORS.osc1.includes(o[0]) && COLORS.osc2.includes(o[4]) && COLORS.sub.includes(o[3]) && COLORS.source.includes(o[7]), `Osc rings ${o}`);
});

test("Shift + aDEC turns the decay's shape; MOD has LFO> and MOD> (no CTRL)", () => {
    const io = fake(), ctl = createController(io);
    ctl.open();
    ctl.setPage(PG("env"));                                         /* Env: aDEC is knob 2 */
    const dec = ctl.state.values.a_decay;
    ctl.setShift(true);
    for (let n = 0; n < 40; n++) ctl.knobTurn(1, -1, 0);           /* down: percussive */
    ctl.setShift(false);
    assert.equal(ctl.state.values.a_decay, dec, "aDEC itself stays");
    assert.ok(ctl.state.values.a_dshape < 8.5, `shape ${ctl.state.values.a_dshape}`);
    assert.equal(ctl.state.overlay.key, "a_dshape");
    assert.ok(ASSIGNABLE.includes("a_dshape") && ASSIGNABLE.includes("f_dshape"));
    assert.equal(PARAMS.mod_ctrl, undefined);
    assert.deepEqual(PAGES[PG("mod")].keys, ["lfo_wave", "lfo_rate", "lfo_trig", "lfo_fade", "lfo_amt", null, "lfo_pitch", "lfo_filt"]);
    assert.equal(PAGES[PG("mod")].name, "LFO");
    void io;
});

test("Shift + SUB picks its wave; Shift + RATE switches Time and Tempo", () => {
    const io = fake(), ctl = createController(io);
    io.vals.sub_wave = "0"; io.vals.lfo_sync = "0";                 /* (from the first of each: Init's are Sine, Tempo) */
    ctl.open();
    ctl.setPage(PG("osc"));                                         /* Osc: SUB is knob 4 */
    ctl.setShift(true);
    for (let n = 0; n < 4; n++) ctl.knobTurn(3, 1, 0);
    ctl.setShift(false);
    assert.equal(ctl.state.values.sub_wave, 1, "Sine");
    ctl.setPage(PG("mod"));                                         /* Mod: RATE is knob 2 */
    assert.ok(!PAGES[PG("mod")].keys.includes("lfo_sync"), "no SYNC knob");
    ctl.setShift(true);
    for (let n = 0; n < 4; n++) ctl.knobTurn(1, 1, 0);
    ctl.setShift(false);
    assert.equal(ctl.state.values.lfo_sync, 1, "Tempo");
    assert.equal(io.vals.lfo_sync, "1");
});

/* a display that only records what was printed where */
function textDisplay() {
    const out = [];
    const g = { out, clear_screen: () => out.length = 0, print: (x, y, t) => out.push([x, y, String(t)]),
        fill_rect() {}, draw_rect() {}, draw_line() {}, set_pixel() {}, set_font() {}, text_width: (t) => 5 * String(t).length };
    return g;
}
const labelRows = (g) => g.out.filter(([, y]) => y >= 44).sort((a, b) => a[1] - b[1] || a[0] - b[0]).map(([, , t]) => t);

test("holding Shift shows each knob's Shift layer, ---- where it has none", () => {
    const io = fake(), ctl = createController(io), g = textDisplay();
    ctl.open();
    draw(g, ctl);
    assert.deepEqual(labelRows(g), ["BRIT", "LEN", "DRIV", "SUB", "fDEC", "ENV", "CUT", "RES"]);
    ctl.setShift(true);
    assert.ok(ctl.state.dirty, "Shift redraws");
    draw(g, ctl);
    assert.deepEqual(labelRows(g), ["BRIT", "LEN", "BASS", "SIN-1", "fSHP", "KTRK", "----", "----"], "BRIT, LEN: momentary, themselves");
    ctl.setPage(PG("env"));
    draw(g, ctl);
    assert.deepEqual(labelRows(g), ["oRST", "aSHP", "aRST", "aLOP", "fINV", "fSHP", "fRST", "fLOP"]);
    ctl.knobTouch(4, true, 0);                                     /* touched under Shift: the layer's value */
    draw(g, ctl);
    assert.equal(labelRows(g)[4], "OFF");
    ctl.knobTouch(4, false, 0);
    ctl.setShift(false);
    draw(g, ctl);
    assert.equal(labelRows(g)[4], "fATK");
});

test("Shift + fATK inverts the filter contour; MENU > Settings: the LFO's polarity and the rest, a click steps one on", () => {
    const io = fake(), ctl = createController(io);
    ctl.open();
    ctl.setPage(PG("env"));
    ctl.setShift(true);
    for (let n = 0; n < 4; n++) ctl.knobTurn(4, 1, 0);
    ctl.setShift(false);
    assert.equal(io.vals.f_invert, "1");
    assert.equal(io.vals.f_attack, String(byKey.f_attack.default), "fATK itself stays");
    assert.ok(ASSIGNABLE.includes("f_invert") && ASSIGNABLE.includes("lfo_pol"));
    ctl.jogClick();                                       /* MENU */
    ctl.jog(-1, 0); assert.equal(ctl.state.presets.cursor, 0);
    ctl.jogClick();                                       /* Settings */
    assert.deepEqual(SETTINGS.slice(0, 2), ["lfo_pol", "mod_src"]);
    assert.equal(ctl.state.settings.cursor, 0);
    ctl.jogClick();                                       /* LFO polarity: Unipolar */
    assert.equal(io.vals.lfo_pol, "1");
    assert.equal(valueText(PARAMS.lfo_pol, 1), "Unipolar");
    ctl.jog(1, 0); ctl.jogClick(); ctl.jogClick(); ctl.jogClick();   /* MOD source: Pressure, Both, round to Wheel */
    assert.equal(io.vals.mod_src, "0");
    ctl.setShift(true); ctl.jogClick(); ctl.setShift(false);        /* Shift: back, to Both */
    assert.equal(io.vals.mod_src, "2");
    assert.ok(ctl.back(), "Back: to MENU"); assert.ok(ctl.state.presets && !ctl.state.settings);
    assert.ok(ctl.back(), "Back again: closed"); assert.equal(ctl.state.presets, null);
    assert.ok(SETTINGS.every((k) => ASSIGNABLE.includes(k)));
});

test("LFO> / MOD>: the knob is how far, Shift + turn picks what it pushes; Shift shows that on the label", () => {
    const io = fake(), ctl = createController(io);
    ctl.open();
    ctl.setPage(PG("mod"));
    assert.equal(ctl.target(4), "lfo_amt");
    ctl.setShift(true);
    for (let n = 0; n < 4; n++) ctl.knobTurn(4, 1, 0);   /* LFO>: PW -> Volume */
    ctl.setShift(false);
    ctl.setPage(PG("misc"));                               /* MOD>: on MISC, knob 3 */
    assert.equal(ctl.target(2), "mod_amt");
    ctl.setShift(true);
    for (let n = 0; n < 4; n++) ctl.knobTurn(2, 1, 0);   /* MOD>: LFO Amt -> Cutoff */
    ctl.setShift(false);
    ctl.setPage(PG("mod"));
    assert.equal(io.vals.lfo_dest, "1"); assert.equal(io.vals.mod_dest, "1");
    assert.equal(cellText(PARAMS.lfo_dest, 1), "VOL");
    for (let n = 0; n < 50; n++) ctl.knobTurn(4, 1, 0);  /* LFO> amount up */
    assert.ok(Number(io.vals.lfo_amt) > 0.5);
    assert.match(valueText(PARAMS.lfo_amt, ctl.state.values.lfo_amt, ctl.state.values), /^Volume \+/);
    assert.match(valueText(PARAMS.mod_amt, 2, { mod_dest: 1, mod_src: 1 }), /^Cutoff \+2\.0 \(Pressure\)$/);
});

test("the page order MAIN ENV OSC FILTER FX LFO MISC (FX: the delay, COMP, SPRING, VOL); GLID AGE on MISC, CUT RES on 7 8 of MAIN and FILTER; QUAL nowhere; VELF VELA PRES aRST fRST AGE struck out at zero", async () => {
    const { isOff } = await import("../ui/pages.mjs");
    assert.deepEqual(PAGES.map((pg) => pg.name), ["Main", "Env", "Osc", "Filter", "FX", "LFO", "Misc"]);
    assert.deepEqual(PAGES[PG("fx")].keys, ["dly_time", "dly_fdbk", "dly_tone", "dly_space", "dly_mix", "comp", "spr_mix", "level"]);
    assert.equal(shiftOf("spr_mix"), "spr_type", "Shift + SPRING: its size"); assert.equal(shiftOf("comp"), "comp_rel", "Shift + COMP: REL"); assert.ok(!PARAMS.colr, "no COLR"); assert.ok(isOff(PARAMS.spr_mix, 0) && !isOff(PARAMS.spr_mix, 1));
    assert.deepEqual([[0, 0], [4, 0], [4, 1], [10, 1]].map(([v, t]) => [valueText(PARAMS.spr_mix, v, { spr_type: t }), cellText(PARAMS.spr_mix, v, { spr_type: t })]), [["Off", "OFF"], ["BIG 4.0", "BIG4"], ["SML 4.0", "SML4"], ["SML 10.0", "SML10"]]);
    assert.ok(isOff(PARAMS.comp, 0) && !isOff(PARAMS.comp, 0.3), "COMP struck out at zero");
    assert.deepEqual(PAGES[PG("filter")].keys, ["osc2_ffm", "ffm_src", "ffm_ncol", "press_filt", "keytrack", "filter", "cutoff", "emphasis"]);
    assert.ok(!SETTINGS.includes("filter"), "Grit / Clean: on FILTER, not in Settings");
    const play = PAGES[0].keys;
    assert.equal(PAGES[PG("misc")].keys[0], "glide"); assert.equal(PAGES[PG("misc")].keys[1], "age"); assert.deepEqual(play.slice(4), ["f_decay", "contour", "cutoff", "emphasis"], "Dromo's VCF row"); assert.ok(!play.includes("level"), "VOL: on FX only");
    assert.ok(!PAGES.some((p) => p.keys.includes("quality")), "Quality: always High");
    for (const k of ["vel_filt", "vel_amp", "press_filt", "env_reset", "f_reset", "age"]) {
        assert.ok(isOff(PARAMS[k], 0), `${k} at 0`);
        assert.ok(!isOff(PARAMS[k], 1), `${k} at 1`);
    }
    assert.ok(!isOff(PARAMS.quality, 0) && !isOff(PARAMS.level, 0));
});

test("MAIN: Shift + BRIT LEN is momentary: full speed, and Shift's release puts them back", () => {
    const io = fake(), ctl = createController(io);
    ctl.open();                                                /* MAIN: BRIT knob 1, LEN knob 2 */
    for (let n = 0; n < 40; n++) ctl.knobTurn(0, 1, 0);       /* BRIT set to +2 by hand: it stays */
    assert.equal(io.vals.macro1_v, "2.0000");
    ctl.setShift(true);
    for (let n = 0; n < 40; n++) ctl.knobTurn(0, 1, 0);       /* Shift: full speed, BRIT +4 */
    for (let n = 0; n < 20; n++) ctl.knobTurn(1, -1, 0);      /* and LEN -1 */
    assert.equal(io.vals.macro1_v, "4.0000", "full speed, not fine");
    assert.equal(io.vals.macro2_v, "-1.0000");
    ctl.setShift(false);
    assert.equal(io.vals.macro1_v, "2.0000", "BRIT back to where it was before Shift");
    assert.equal(io.vals.macro2_v, "0.0000", "LEN back to centre");
    assert.equal(ctl.state.values.macro1, 2);
    ctl.setShift(true); ctl.setShift(false);                   /* Shift alone: nothing sent */
    assert.equal(io.vals.macro1_v, "2.0000");
});

test("presets saved on the device: Shift + jog click saves over the one highlighted (the factory ones while editable), + NEW adds one; jog click loads them", () => {
    const io = fake();
    let file = { over: {}, user: [] }, editable = true;
    const toasts = [];
    io.presetStore = { load: () => JSON.parse(JSON.stringify(file)), save: (p) => { file = JSON.parse(JSON.stringify(p)); return true; }, factoryEditable: () => editable };
    io.toast = (t) => toasts.push(t);
    io.vals.state = "moono=5;preset=0;cutoff=0.3";
    const ctl = createController(io);
    const go = (k) => { for (let n = 0; n < Math.abs(k); n++) ctl.jog(Math.sign(k)); };   /* a row a detent */
    ctl.open();
    ctl.jogClick();                                       /* the list: factory, then + NEW */
    assert.deepEqual(ctl.state.presets.names, ["SETTINGS >", "Init", "Bass", "Lead", "+ NEW"]);
    go(3); ctl.jogClick();                           /* + NEW: saved as USER 1 */
    assert.equal(file.user.length, 1);
    assert.equal(file.user[0].name, "USER 1");
    assert.match(file.user[0].state, /cutoff=0\.3;pname=USER 1$/);
    assert.match(toasts.pop(), /SAVED USER 1/);
    io.vals.state = "moono=5;preset=0;cutoff=0.7";
    ctl.jogClick(); go(-9); go(2); ctl.setShift(true); ctl.jogClick(); ctl.setShift(false);   /* Shift: over Bass (factory, editable) */
    assert.equal(file.over[1].name, "Bass");
    assert.match(file.over[1].state, /^moono=5;preset=1;cutoff=0\.7;pname=Bass$/);
    ctl.jogClick();
    assert.deepEqual(ctl.state.presets.names, ["SETTINGS >", "Init", "Bass", "Lead", "USER 1", "+ NEW"]);
    go(-9); go(4); ctl.jogClick();              /* load USER 1: its whole state */
    assert.match(io.vals.state, /cutoff=0\.3;pname=USER 1$/);
    ctl.jogClick(); go(-9); go(2); ctl.jogClick();   /* Bass, saved over: its saved state */
    assert.match(io.vals.state, /cutoff=0\.7;pname=Bass$/);
    editable = false;                                     /* locked: the factory ones can't be saved over */
    ctl.jogClick(); go(-9); go(1); ctl.setShift(true); ctl.jogClick(); ctl.setShift(false);
    assert.equal(file.over[0], undefined);
    assert.match(toasts.pop(), /FACTORY PRESET/);
});

test("a choice's options fit the screen: short names, else a window round the selected one with < >", () => {
    const fakeG = { text_width: (t) => 6 * String(t).length };            /* a font about as wide as the real one */
    const real = existsSync("build/fonts/tamzen-20.png") ? createDisplay("build/fonts") : null;
    if (real) real.set_font(FONT_DEFAULT);
    const enums = Object.keys(PARAMS).filter((k) => PARAMS[k].kind === "enum");
    assert.ok(enums.includes("sub_wave") && enums.includes("lfo_dest"));
    for (const g of [fakeG, real].filter(Boolean)) for (const k of enums) {
        const prm = PARAMS[k];
        for (let sel = 0; sel < prm.opts.length; sel++) {
            const strip = enumStrip(g, prm, sel);
            const chosen = strip.filter((it) => it.sel);
            assert.equal(chosen.length, 1, `${k} ${sel}: the selected one shows`);
            for (const it of strip) assert.ok(it.x >= 0 && it.x + it.w <= 128, `${k} ${sel}: ${it.text} at ${it.x}+${it.w} runs off`);
            for (let i = 1; i < strip.length; i++) assert.ok(strip[i].x >= strip[i - 1].x + strip[i - 1].w, `${k} ${sel}: overlap`);
        }
    }
    /* the sub wave: by its short names, scrolling (six don't fit): from the start, more to the right;
     * at the end, more to the left */
    const sw = enumStrip(fakeG, PARAMS.sub_wave, 0).map((it) => it.text);
    assert.equal(sw[0], "SQ-1"); assert.equal(sw.at(-1), ">");
    const se = enumStrip(fakeG, PARAMS.sub_wave, 5).map((it) => it.text);
    assert.equal(se[0], "<"); assert.equal(se.at(-1), "TRI-2");
    const two = enumStrip(fakeG, PARAMS.legato, 1).map((it) => it.text);
    assert.ok(!two.includes("<") && !two.includes(">"), "a short list: as before, all of it");
    /* the LFO> destinations: a window that scrolls, marked */
    const last = enumStrip(fakeG, PARAMS.lfo_dest, PARAMS.lfo_dest.opts.length - 1).map((it) => it.text);
    assert.equal(last[0], "<"); assert.notEqual(last.at(-1), ">");
});

test("FX as the DFAM's: DELAY COMP SPRING on the screen, struck through when off; rings full in their colours, dim when off", { skip: !fonts && "no build/fonts" }, async () => {
    const { knobColors } = await import("../ui/leds.mjs");
    const { COLORS } = await import("../ui/pages.mjs");
    const io = fake(), ctl = createController(io);
    ctl.open(); ctl.setPage(PG("fx"));
    ctl.state.values.dly_mix = 0; ctl.state.values.comp = 5; ctl.state.values.spr_mix = 0;
    const c = knobColors(ctl);
    for (let k = 0; k < 4; k++) assert.equal(c[k], COLORS.fx[2], "the delay full: " + c);
    assert.equal(c[4], COLORS.fx[1], "MIX at 0: dim");
    assert.equal(c[5], COLORS.play[2], "COMP teal: " + c);
    assert.equal(c[6], COLORS.spring[1], "SPRING off: dim orange");
    assert.equal(c[7], COLORS.source[2], "VOL white, as on MAIN");
    const g = createDisplay("build/fonts"), printed = [], struck = [];
    const pr = g.print.bind(g), dl = g.draw_line.bind(g);
    g.print = (x, y, t, col) => { printed.push(t); return pr(x, y, t, col); };
    g.draw_line = (x0, y0, x1, y1, col) => { if (y0 === 25 && y1 === 25) struck.push(x0); return dl(x0, y0, x1, y1, col); };
    draw(g, ctl);
    assert.ok(["DELAY", "COMP", "SPRING"].every((t) => printed.includes(t)), printed.join("|"));
    assert.equal(struck.length, 2, "DELAY and SPRING struck through, COMP not");
});

test("LFO Rate in Time (user 2026-12-18): a slow detent half a percent and it shows, a fast spin far; Tempo by divisions as it was", async () => {
    const { lfoHz } = await import("../ui/pages.mjs");
    const io = fake(), ctl = createController(io), at = PAGES[PG("mod")].keys.indexOf("lfo_rate");
    ctl.open(); ctl.setPage(PG("mod"));
    for (const from of [0.5, 2, 4, 6]) {
        ctl.state.values.lfo_sync = 0; ctl.state.values.lfo_rate = from;
        const was = lfoHz(from / 10); ctl.knobTurn(at, 1, 100);
        const v = ctl.state.values.lfo_rate, r = lfoHz(v / 10) / was;
        assert.ok(r > 1.003 && r < 1.008, from + ": x" + r);
        assert.notEqual(PARAMS.lfo_rate.fmt(v / 10, ctl.state.values), PARAMS.lfo_rate.fmt(from / 10, ctl.state.values), "it shows");
        ctl.knobTurn(at, -1, 110); assert.ok(Math.abs(ctl.state.values.lfo_rate - from) < 1e-6, "and back");
    }
    ctl.state.values.lfo_rate = 0;
    for (let k = 0; k < 12; k++) ctl.knobTurn(at, 10, 200 + k);
    assert.ok(ctl.state.values.lfo_rate > 9, "a fast spin: nearly all of it");
    ctl.state.values.lfo_sync = 1; ctl.state.values.lfo_rate = 0;
    for (let k = 0; k < 8; k++) ctl.knobTurn(at, 1, 300 + k);
    assert.ok(ctl.state.values.lfo_rate > 1, "Tempo: two divisions on");
});
