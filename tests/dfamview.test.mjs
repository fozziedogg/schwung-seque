import { test } from "node:test";
import assert from "node:assert/strict";
import { scaleStep, vcoHz, stepHz, rangeOct, stepInput, inputStep, DF_INS_SHORT, SRC_HUES, knobHue, createDfam, DF_KEYS, DF_INS, setupOutput, outputPad, pitchText, hzNote, freeBpm, tempoOfBpm, PANEL, SETUP_PAGE, FX_PAGE, velColor, dimHue, delayText, lfoHz, knobInfo, isOff, cellText, destinations, PRESETS, presetState, DF_DEFAULTS, valueText, WEB_PRESETS, webPresetState, VCO_LO, VCO_SPAN , C_PINK } from "../src/lib/dfamview.mjs";
import { C_WHITE, C_OFF, C_DARKGREY } from "../src/lib/hw.mjs";
import { SCALES } from "../src/lib/scales.mjs";

/* a fake of the DFAM's keys in Moono's plugin ("mno:<t>:<key>") */
function fakeDsp() {
    const kv = { engine: "dfam", df_pos: "0", df_running: "1" };
    DF_KEYS.forEach((k) => { kv["df_" + k] = "0.5"; });
    kv.df_clock = "0"; kv.df_div = "2"; kv.df_range = "0.5";
    for (let k = 1; k <= 8; k++) { kv["df_p" + k] = "0"; kv["df_v" + k] = "0.8"; kv["df_m" + k] = "0"; }
    for (let o = 0; o < 10; o++) kv["df_c" + o] = "-1";
    const sent = [];
    let now = 1000;
    const io = { get: (t, k) => (k in kv ? kv[k] : null), set: (t, k, v) => { sent.push([k, v]); kv[k] = v; }, now: () => now };
    return { kv, sent, io, tick: (ms) => { now += ms; } };
}
const mods = (o = {}) => ({ mute: false, del: false, octave: 3, used() {}, ...o });

test("DFAM view: nothing until the track's plugin is on the DFAM engine", () => {
    const f = fakeDsp(); f.kv.engine = "moono";
    const d = createDfam(f.io);
    assert.equal(d.state(0).p.cutoff, 0);           /* a blank one, not cached */
    f.kv.engine = "dfam";
    assert.equal(d.state(0).p.cutoff, 0.5);
});

test("DFAM view: mode 1 the PITCH row, 2 the VELOCITY row, 3 FX, 4 SETUP; Shift: fine", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    d.knob(0, 2, 10, false);                          /* mode 1: pitch */
    assert.equal(f.kv.df_p3, "0.04");
    d.knob(0, 2, 10, true);
    assert.ok(Math.abs(+f.kv.df_p3 - 0.0432) < 1e-9, "Shift: fine, the same row: " + f.kv.df_p3);
    assert.deepEqual(d.knobKeys(true), new Array(8).fill("pitch"));
    assert.equal(d.rowColor(), d.C_PITCH);
    d.setPage(1);                                     /* mode 2: velocity */
    d.knob(0, 0, -10, false);
    assert.equal(+f.kv.df_v1, 0.76, "a velocity step as fine as a pitch step");
    assert.equal(d.rowColor(), d.C_VEL);
    d.setPage(2); assert.deepEqual(d.knobKeys(false), FX_PAGE.keys);
    d.setPage(3); assert.deepEqual(d.knobKeys(false), SETUP_PAGE.keys);
    for (let i = 0; i < 4; i++) d.knob(0, 6, 1, false);   /* CLOCK: a choice, a few detents each */
    assert.equal(f.kv.df_clock, "1");
    assert.equal(d.rowColor(), null);
});

test("DFAM view: a mode button tapped stays; held (or used) it is momentary; its own row held: the other", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    const at = () => (d.ui.panel ? "panel" : d.ui.page);
    d.mode(1, true); d.mode(1, false); assert.equal(at(), 1, "a tap: there");
    d.mode(0, true); assert.equal(at(), 0); f.tick(500); d.mode(0, false); assert.equal(at(), 1, "held: back");
    d.mode(0, true); d.knob(0, 0, 5, false); d.mode(0, false); assert.equal(at(), 1, "quick, but a knob turned: back");
    d.mode(1, true); assert.equal(at(), 0, "its own, held: the other row"); f.tick(500); d.mode(1, false); assert.equal(at(), 1);
    d.openPanel(true); d.mode(0, true); assert.equal(at(), 0); f.tick(500); d.mode(0, false); assert.equal(at(), "panel", "back to the panel");
    d.mode(2, true); f.tick(500); d.mode(2, false); assert.equal(at(), 2, "FX, SETUP: stay");
    d.focus(0, true); d.setPage(0); d.mode(1, true); d.focus(1, true); d.mode(1, false); d.focus(0, true); assert.equal(at(), 0, "a track picked meanwhile: the page under it");
});

test("DFAM view: TEMP (Capture): pressed, then again: only what moved put back; held: when let go; a preset loaded meanwhile: the whole sound", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    f.kv.state = "the sound"; f.kv.df_c8 = "9"; f.kv.dly_mix = "2";
    d.state(0);
    const before = { ...f.kv };
    assert.equal(d.temp(0, true), true); assert.equal(d.temp(0, false), true, "a tap: on");
    d.knob(0, 2, 20, false); d.setPage(1); d.knob(0, 3, -20, false); d.openPanel(true); d.knob(0, 0, 5, false);
    d.setPage(2); d.knob(0, 5, 20, false); d.pad(0, 24, true, 100, mods({ mute: true }));
    d.pad(0, outputPad(7), true, 100, mods()); d.step(0, inputStep(9), true, mods()); d.pad(0, outputPad(7), false, 0, mods());   /* VEL takes PITCH's jack */
    assert.equal(f.kv.df_c7, "9"); assert.equal(d.state(0).dest[8], -1);
    const n = f.sent.length;
    assert.equal(d.temp(0, true), false);
    for (const k of Object.keys(before)) if (k !== "df_jump") assert.equal(+f.kv[k] || f.kv[k], +before[k] || before[k], k);
    assert.equal(d.state(0).dest[8], 9); assert.ok(f.sent.length - n < 10, "only what moved: " + (f.sent.length - n));
    d.temp(0, true); d.knob(0, 5, 20, false); f.tick(500);
    assert.equal(d.temp(0, false), false, "held: back when let go"); assert.equal(+f.kv.dly_mix, 2);
    d.temp(0, true); d.temp(0, false); d.click(0); d.jog(0, 1, false); d.click(0); d.temp(0, true);
    assert.deepEqual(f.sent.at(-1), ["state", "the sound"]);
    assert.equal(d.temp(1, true), true); assert.ok(!d.isTemp(0), "each track its own"); d.dropTemp(); assert.ok(!d.isTemp(1));
});

test("DFAM view: RUN/STOP, the last destination, goes in only when the source is let go", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    assert.equal(inputStep(13), 15, "step 16");
    d.pad(0, outputPad(7), true, 100, mods()); d.step(0, 15, true, mods());
    assert.equal(f.kv.df_c7, "-1", "held: not yet"); assert.equal(d.state(0).dest[7], 13, "shown");
    d.step(0, 14, true, mods()); d.pad(0, outputPad(7), false, 0, mods());
    assert.equal(f.kv.df_c7, "0", "moved on: never there"); assert.ok(!f.sent.some(([k, v]) => k === "df_c7" && v === "13"));
    d.pad(0, outputPad(9), true, 100, mods()); d.step(0, 15, true, mods()); d.pad(0, outputPad(9), false, 0, mods());
    assert.equal(f.kv.df_c9, "13", "let go: in (the LFO)");
    const n = f.sent.length;                            /* another source passing over it by the jog: the LFO's cable never moves */
    d.pad(0, outputPad(8), true, 100, mods()); for (let i = 0; i < 20; i++) d.jog(0, 1, false);
    assert.equal(d.state(0).dest[8], 13); d.jog(0, -1, false);
    assert.equal(d.state(0).dest[9], 13); d.pad(0, outputPad(8), false, 0, mods());
    assert.ok(!f.sent.slice(n).some(([k]) => k === "df_c9"));
});

test("DFAM view: the delay's time in ms; the LFO's rate in Hz or a division; velocity's white by its level", () => {
    assert.equal(delayText(0, false), "35 ms"); assert.equal(delayText(1, false), "2000 ms");
    assert.equal(delayText(5.5 / 15, true, 120), "1/8 250 ms"); assert.equal(delayText(5.5 / 15, true, 0), "1/8");
    assert.equal(valueText("lfo_rate", 4.5 / 11, { p: { lfo_sync: 1 } }), "1/4"); assert.match(valueText("lfo_rate", 0.5, { p: { lfo_sync: 0 } }), /^1\.2\d\d Hz$/);
    assert.ok(Math.abs(lfoHz(1) - 1000) < 30);
    assert.ok(new Set([0, 0.2, 0.4, 0.6, 0.8, 1].map(velColor)).size === 6 && velColor(1) === C_WHITE);
});

test("DFAM view: a step pad jumps there and hits it; Mute + pad mutes it; Left / Right back / ADVANCE", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    d.pad(0, 24 + 5, true, 100, mods());
    assert.deepEqual(f.sent.at(-1), ["df_jump", "5"]);
    assert.equal(d.state(0).pos, 5);
    d.pad(0, 24 + 5, false, 0, mods());
    d.pad(0, 24 + 2, true, 100, mods({ mute: true }));
    assert.equal(f.kv.df_m3, "1");
    d.arrow(0, 1); assert.deepEqual(f.sent.at(-1), ["df_adv", "1"]);
    d.arrow(0, -1); assert.deepEqual(f.sent.at(-1), ["df_adv", "-1"]);
});

test("DFAM view: rows 1-2 no keyboard (the patch bay's sources); the steps on rows 4 (pitch) / 3 (velocity), the knobs' row lit, the other dark", () => {
    const f = fakeDsp(), d = createDfam(f.io), played = [];
    const play = (n, v, on) => played.push([n, on]);
    d.pad(0, 4, true, 100, mods({ octave: 3, playing: false, play }));
    d.pad(0, 4, false, 0, mods({ octave: 3, playing: false, play }));
    assert.deepEqual(played, [], "no notes");
    d.pad(0, 16 + 3, true, 100, mods());              /* row 3: a step too */
    assert.deepEqual(f.sent.at(-1), ["df_jump", "3"]);
    d.pad(0, 16 + 3, false, 0, mods());
    const held = new Array(32).fill(0), at = (shift) => d.padColors(0, { col: 5, dim: 70, octave: 3, held, shift });
    assert.equal(at(false)[24 + 1], d.C_PITCH); assert.equal(at(false)[16 + 1], C_OFF);
    d.setPage(1);
    assert.equal(at(false)[16 + 1], velColor(0.8)); assert.equal(at(false)[24 + 1], C_OFF);
});

test("DFAM view: a step's pitch shown in Hz (the note when on one)", () => {
    const f = fakeDsp(); f.kv.df_vco1_freq = String((Math.log2(220) - VCO_LO) / VCO_SPAN); f.kv.df_seq_pmod = "1"; f.kv.df_range = String(5 / 9);   /* VCO 1 at A3, the steps +-3 octaves */
    f.kv.df_p1 = String(0.5 + 1 / 6);                    /* an octave over the VCO */
    const d = createDfam(f.io);
    assert.equal(pitchText(d.state(0).pitch[0], d.state(0).p), "440 Hz (A4)");
    assert.equal(hzNote(452), "452 Hz");
    assert.equal(hzNote(261.63), "262 Hz (C4)");
});

test("DFAM view: TEMPO in BPM (a step a 1/16), Shift a tenth; SWING under CLOCK", () => {
    assert.ok(Math.abs(freeBpm(tempoOfBpm(120)) - 120) < 1e-6);
    const f = fakeDsp(); f.kv.df_clock = "1"; f.kv.df_tempo = String(tempoOfBpm(120));
    const d = createDfam(f.io);
    d.setPage(3); d.knob(0, 7, 1, true);
    assert.ok(Math.abs(freeBpm(+f.kv.df_tempo) - 120.1) < 0.02, "a tenth of a BPM: " + freeBpm(+f.kv.df_tempo));
    assert.equal(SETUP_PAGE.shift[6], "swing");
    assert.equal(knobInfo("swing").show(1), "75%");
    assert.equal(knobInfo("tempo").show(tempoOfBpm(120)), "120 BPM");
});

test("DFAM view: the sources on pads rows 1-2 (VCA row 1's first, the others row 2); hold + jog = its cable, one a jack; Delete pulls it", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    assert.deepEqual([8, 9, 10, 11, 12, 13, 14, 15].map(setupOutput), [4, 3, 1, 2, 9, 8, 7, 6], "row 2: VCO1 VCOEG VCAEG VCFEG LFO PITCH VEL TRIG");
    assert.deepEqual([0, 1, 2, 3, 4, 16].map(setupOutput), [5, -1, 0, -1, -1, -1], "row 1: VCO2 under VCO1, VCA under VCA EG");
    for (let o = 0; o < 10; o++) assert.equal(setupOutput(outputPad(o)), o);
    d.pad(0, outputPad(3), true, 100, mods());       /* VCO EG */
    for (let i = 0; i < 8; i++) d.jog(0, 1, false);  /* none -> VCO 1 CV, VCO 2 CV, FM, VCO DEC, NOISE, EXT, VCF MOD, VCF DECAY */
    assert.equal(f.kv.df_c3, "5");
    assert.equal(DF_INS[5], "VCF DECAY");
    d.pad(0, outputPad(3), false, 0, mods());
    d.pad(0, outputPad(7), true, 100, mods());       /* VELOCITY to the same input: VCO EG's cable goes (its list skips VELOCITY) */
    for (let i = 0; i < 8; i++) d.jog(0, 1, false);
    assert.equal(f.kv.df_c7, "5");
    assert.equal(d.state(0).dest[3], -1);
    d.pad(0, outputPad(7), false, 0, mods());
    let used = false;
    d.pad(0, outputPad(7), true, 100, mods({ del: true, used() { used = true; } }));
    assert.equal(f.kv.df_c7, "-1"); assert.ok(used);
});

test("DFAM view: the jog turns nothing but pages, cables and presets; Shift + Play silences or runs; the panel's knobs", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    f.kv.df_vco1_wave = "0"; d.state(0);
    const n0 = f.sent.length;
    for (let p = 0; p < 4; p++) { d.setPage(p); d.jog(0, 1, false); d.jog(0, 1, true); }
    assert.equal(f.sent.length, n0, "no tempo, no division");
    d.run(0); assert.deepEqual(f.sent.at(-1), ["df_kill", "1"]); assert.equal(d.state(0).running, 0);
    d.run(0); assert.deepEqual(f.sent.at(-1), ["df_run", "1"]); assert.equal(d.state(0).running, 1);
    d.openPanel(true);
    assert.deepEqual(d.knobKeys(false), PANEL[0].keys);
    d.knob(0, 0, 4, true); assert.equal(f.kv.df_vco1_wave, "1");   /* VCO 1 WAVE (Shift + knob 1, under LVL): TRI -> SQR */
    for (let i = 0; i < 6; i++) d.jog(0, 1, false);  /* a page a detent, stopping at the last */
    assert.deepEqual(d.knobKeys(false), PANEL[1].keys);
    d.setPage(2);
    ["dly_time", "dly_fdbk", "dly_tone", "dly_space", "dly_mix", "spr_mix", "df_drive", "df_volume"].forEach((k, i) => { const n = f.sent.length; d.knob(0, i, -5, false); if (k) assert.equal(f.sent.at(-1)[0], k); else assert.equal(f.sent.length, n, "knob 6: nothing"); });
    assert.ok([...PANEL, FX_PAGE, SETUP_PAGE].every((pg) => [...pg.keys, ...pg.shift].every((k) => k === null || knobInfo(k))));
});

test("DFAM view: the playhead from the DSP; the lights", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    d.state(0);
    f.kv.df_pos = "4";
    assert.equal(d.tick(0), true); assert.equal(d.tick(0), false);
    const held = new Array(32).fill(0);
    const pc = d.padColors(0, { col: 5, dim: 70, octave: 3, held });
    assert.equal(pc[24 + 4], C_WHITE);
    assert.equal(pc[2], SRC_HUES[0]);               /* row 1's 3rd: the VCA, a source */
    f.kv.df_m2 = "1"; d.forget(0); d.state(0);
    assert.equal(d.padColors(0, { col: 5, dim: 70, octave: 3, held })[25], C_OFF);
});

function fakeGfx(extra = {}) {
    const printed = [], lines = [];
    return { printed, lines, g: { shift: false, touched: -1, FONT_DEFAULT: "d", FONT_BIG: "b", clear_screen() {}, set_font() {},
        print: (x, y, t) => printed.push(String(t)), fill_rect() {}, draw_rect() {}, set_pixel() {}, draw_line: (x0, y0, x1, y1) => lines.push([x0, y0, x1, y1]),
        text_width: (t) => String(t).length * 6, ...extra } };
}

test("DFAM view: Moono's screen: the page badge, the knobs' names under the rule; touched = its value; turned = the overlay", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    f.kv.preset_name = "Kick";
    d.openPanel(true);
    let x = fakeGfx(); d.draw(0, x.g);
    assert.ok(x.printed.includes("VCO") && x.printed.includes("KICK") && x.printed.includes("NOIS") && x.printed.includes("1/2"), x.printed.join(" "));
    x = fakeGfx({ touched: 0 }); d.draw(0, x.g);
    assert.ok(x.printed.includes("1.3KHZ") || x.printed.some((t) => /^\d/.test(t)), "touched: the value: " + x.printed.join(" "));
    d.ui.panelPage = 1; d.knob(0, 6, 1, false);   /* VCF/ENV knob 7: CUTOFF */
    x = fakeGfx(); d.draw(0, x.g);
    assert.ok(x.printed.includes("CUTOFF"), "the overlay: " + x.printed.join(" "));
    f.tick(500); d.tick(0); x = fakeGfx(); d.draw(0, x.g);
    assert.ok(x.printed.includes("CUT"), "after it: the page again");
});

test("DFAM view: off is struck through: a level at 0, an EG amount at its centre, a switch off; muted steps", () => {
    assert.ok(isOff("fm", 0) && isOff("drive", 0) && !isOff("drive", 0.05) && !isOff("fm", 0.2) && isOff("vcf_eg", 0.5) && !isOff("vcf_eg", 0.7) && isOff("sync", 0) && !isOff("cutoff", 0));
    assert.equal(cellText("vcf_mode", 1), "HP");
    const f = fakeDsp(), d = createDfam(f.io);
    f.kv.df_noise = "0"; f.kv.df_m4 = "1";
    d.openPanel(true);
    let x = fakeGfx(); d.draw(0, x.g);
    const struck = (xs) => xs.lines.filter(([, y0, , y1]) => y0 === y1 && (y0 === 47 || y0 === 58)).length;
    const n0 = struck(x);
    assert.ok(n0 >= 1, "NOISE at 0: struck");
    d.setPage(0); x = fakeGfx(); d.draw(0, x.g);
    assert.ok(x.lines.filter(([, y0, , y1]) => y0 === y1 && (y0 === 24 || y0 === 50)).length >= 2, "a muted step: a dash in both rows");
});

test("DFAM view: the screen draws every page without throwing", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    const x = fakeGfx();
    for (let p = 0; p < 4; p++) { d.setPage(p); d.draw(0, x.g); d.draw(0, { ...x.g, shift: true }); }
    d.pad(0, outputPad(2), true, 100, mods()); d.draw(0, x.g);
    for (let pg = 0; pg < PANEL.length; pg++) { d.openPanel(true); d.ui.panelPage = pg; d.draw(0, x.g); d.draw(0, { ...x.g, shift: true }); }
    for (const k of Object.keys(DF_DEFAULTS)) assert.ok(DF_KEYS.includes(k));
    assert.deepEqual(Object.keys(DF_DEFAULTS), DF_KEYS);
});

test("DFAM view: a cable never goes where it changes nothing (VELOCITY -> VELOCITY, TRIGGER -> TRIGGER)", () => {
    assert.ok(!destinations(7).includes(2) && !destinations(6).includes(0) && destinations(7).includes(12) && destinations(3).includes(2));
    const f = fakeDsp(), d = createDfam(f.io);
    d.pad(0, outputPad(7), true, 100, mods());
    for (let i = 0; i < 10; i++) d.jog(0, 1, false);  /* none .. the amp's: VCA CV, VCA DECAY */
    assert.equal(f.kv.df_c7, "3");
    d.jog(0, 1, false);                               /* (not VELOCITY) DRIVE */
    assert.equal(f.kv.df_c7, "15");
});

test("DFAM view: the presets (Init first): jog click opens them, jog picks, click loads the whole sound; Back leaves", () => {
    assert.equal(PRESETS[0], "Init");
    assert.ok(PRESETS.length >= 10);
    const init = presetState(0);
    assert.match(init, /^moono=\d+;engine=dfam;pname=Init;/);
    assert.match(init, /df_cutoff=0\.575;/);
    assert.match(presetState(PRESETS.indexOf("Swing Time")), /df_clock=2.*df_c8=12/, "Swing Time: PITCH into TEMPO, inside the bar");
    const f = fakeDsp(), d = createDfam(f.io);
    assert.equal(d.click(0), false);                  /* open */
    d.jog(0, 1, false); d.jog(0, 1, false);
    assert.equal(d.click(0), true);
    assert.deepEqual(f.sent.at(-1), ["state", presetState(2)]);
    d.click(0); assert.ok(d.back()); assert.equal(d.back(), false);
});

test("DFAM view: the patch bay on PITCH / VELOCITY: sources on pads rows 1-2, destinations the step buttons; hold a source + a step button; its own again pulls it; Delete + either pulls", () => {
    for (let i = 0; i < DF_INS.length; i++) assert.equal(stepInput(inputStep(i)), i === 2 ? -1 : i);   /* VELOCITY: the jog's alone */
    assert.equal(stepInput(16), -1);
    /* the signal's order: 1-8 the sound to the filter, 9-16 the amp and the sequencer */
    assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map((b) => DF_INS_SHORT[stepInput(b)]), ["VCO1 CV", "VCO2 CV", "FM AMT", "VCO DEC", "NOISE", "EXT", "nMDf", "VCF DEC"]);
    assert.deepEqual([8, 9, 10, 11, 12, 13, 14, 15].map((b) => DF_INS_SHORT[stepInput(b)]), ["VCA CV", "VCA DEC", "DRIVE", "SEND", "TEMPO", "ADV", "TRIG", "RUN"]);
    assert.deepEqual(destinations(0).slice(1).filter((i) => i !== 2), Array.from({ length: 16 }, (_, b) => stepInput(b)), "the jog reads as the step buttons");
    assert.equal(new Set(SRC_HUES).size, 10);
    const f = fakeDsp(), d = createDfam(f.io);
    const held = new Array(32).fill(0), c = { col: 1, dim: 2, octave: 3, held };
    d.pad(0, outputPad(3), true, 100, mods());        /* hold VCO EG */
    d.step(0, inputStep(5), true, mods());             /* + VCF DECAY */
    assert.equal(f.kv.df_c3, "5");
    assert.equal(d.stepColors(0, c)[inputStep(5)], SRC_HUES[3], "its destination in its colour");
    assert.equal(d.padColors(0, c)[outputPad(3)], C_WHITE, "the source held");
    let x = fakeGfx(); d.draw(0, x.g);
    assert.ok(x.printed.includes("VCO EG >") && x.printed.includes("VCF DECAY"), "the list: " + x.printed.join("|"));
    d.step(0, inputStep(5), true, mods());             /* again: pulled */
    assert.equal(f.kv.df_c3, "-1");
    d.pad(0, outputPad(3), false, 0, mods());
    d.pad(0, outputPad(7), true, 100, mods());
    assert.ok(!destinations(7).includes(2));            /* VELOCITY -> VELOCITY: not offered */
    assert.equal(f.kv.df_c7, "-1");
    d.step(0, inputStep(12), true, mods());            /* -> TEMPO */
    d.pad(0, outputPad(7), false, 0, mods());
    assert.equal(f.kv.df_c7, "12");
    d.step(0, inputStep(9), true, mods());             /* nothing held: a step button does nothing */
    assert.equal(f.kv.df_c7, "12");
    let used = false;
    d.step(0, inputStep(12), true, mods({ del: true, used() { used = true; } }));   /* Delete + the destination */
    assert.equal(f.kv.df_c7, "-1"); assert.ok(used);
    const sc = d.stepColors(0, c);
    assert.ok(sc[inputStep(12)] === sc[inputStep(9)] && sc[inputStep(12)] === C_DARKGREY, "free: grey");
    const pc = d.padColors(0, c);
    for (let o = 0; o < 10; o++) assert.equal(pc[outputPad(o)], SRC_HUES[o], "the sources in their colours");
    assert.ok([1, 3, 4, 5, 6, 7].every((p) => pc[p] === C_OFF), "the free pads dark");
});

test("DFAM view: two pages to play; every control on a page; the rings in the groups' colours, dim when off", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    d.openPanel(true);
    assert.deepEqual(d.knobKeys(false), ["vco1_lvl", "vco1_freq", "vco1_eg", "fm", "vco2_lvl", "vco2_freq", "vco2_eg", "noise"]);
    assert.deepEqual(d.knobKeys(true), ["vco1_wave", "vco1_freq", "vco1_eg", "sync", "vco2_wave", "vco2_freq", "vco2_eg", "noise"], "no second control: itself, fine");
    assert.deepEqual(PANEL[1].keys, ["vco_decay", "vca_decay", "vca_attack", "vcf_mod", "vcf_decay", "vcf_eg", "cutoff", "res"]);
    assert.equal(PANEL.length, 2);
    const every = new Set([...PANEL, FX_PAGE, SETUP_PAGE].flatMap((pg) => [...pg.keys, ...pg.shift]));
    for (const k of DF_KEYS) assert.ok(every.has(k), k + ": on a page");
    assert.deepEqual(PANEL[1].shift, [null, null, null, null, null, null, "vcf_mode", null]);
    for (const k of ["vco1_freq", "vco2_freq", "res", "tempo"]) for (const pg of [...PANEL, FX_PAGE, SETUP_PAGE]) { const i = pg.keys.indexOf(k); if (i >= 0) assert.equal(pg.shift[i], null, k + ": Shift is its fine turn"); }
    f.kv.df_fm = "0.4"; d.forget(0);
    const c = d.knobColors(0, false);
    assert.deepEqual([c[0], c[3], c[4], c[7]], [3, 23, 11, C_WHITE], "OSC 1 orange, FM purple, OSC 2 green, noise white");
    f.kv.df_vco2_lvl = "0"; d.forget(0);
    assert.deepEqual(d.knobColors(0, false).slice(4, 7), [dimHue(11), dimHue(11), dimHue(11)], "VCO 2 at level 0: its three dim, not dark");
    f.kv.df_vco2_lvl = "0.5"; f.kv.df_vco2_eg = "0.5"; d.forget(0);
    assert.equal(d.knobColors(0, false)[6], knobHue("vco2_eg", true), "VCO 2 EG at its centre (off): dim");
    d.ui.panelPage = 1; const c2 = d.knobColors(0, false);
    assert.ok(c2[1] === SRC_HUES[1] && c2[6] === 9 && c2[7] === 9, "the amp red, the filter lime: " + c2);
    d.setPage(3);
    f.kv.df_clock = "0"; f.kv.df_swing = "0.5"; d.forget(0);
    assert.equal(d.knobColors(0, true)[6], knobHue("swing", true), "Sync: SWING dim (seque's plays)");
    f.kv.df_clock = "1"; d.forget(0);
    assert.equal(d.knobColors(0, true)[6], knobHue("swing", false));
    d.setPage(0); assert.ok(d.knobColors(0, false).every((x) => x === d.C_PITCH), "PITCH: yellow");
    d.setPage(1); f.kv.df_v1 = "0.1"; d.forget(0); const v = d.knobColors(0, false); assert.ok(v[0] !== v[1], "VELOCITY: by its level");
    assert.deepEqual(d.modeColors(), [dimHue(7), C_WHITE, dimHue(17), dimHue(15)]);
    d.openPanel(true); d.ui.panelPage = 0;
    const x = fakeGfx({ shift: true }); f.kv.df_vco1_wave = "1"; f.kv.df_vco2_wave = "0"; d.forget(0); d.draw(0, x.g);
    assert.ok(x.printed.includes("SQR") && x.printed.includes("TRI"), "Shift held: the waves named: " + x.printed.join("|"));
});

test("DFAM view: the patch bay: a held source's destination blinks; sources always in full colour (the dim ones look alike)", () => {
    const f = fakeDsp(), d = createDfam(f.io), held = new Array(32).fill(0), c = { col: 1, dim: 2, octave: 3, held };
    f.kv.df_c4 = "9"; d.state(0);                 /* VCO 1 -> VCO 1 CV */
    let pc = d.padColors(0, c);
    for (let o = 0; o < 10; o++) assert.equal(pc[outputPad(o)], SRC_HUES[o]);
    d.pad(0, outputPad(4), true, 100, mods());
    const seen = new Set();
    for (let i = 0; i < 4; i++) { d.tick(0); seen.add(d.stepColors(0, c)[inputStep(9)]); f.tick(250); }
    assert.deepEqual([...seen].sort(), [C_OFF, SRC_HUES[4]].sort(), "blinks");
    d.pad(0, outputPad(4), false, 0, mods());
    d.tick(0);
    assert.equal(d.stepColors(0, c)[inputStep(9)], SRC_HUES[4], "let go: steady");
});

test("DFAM view: turning a step's PITCH / VELOCITY keeps the page (the bars): both its values on the top line", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    d.setPage(1);
    d.knob(0, 1, 5, false);                              /* step 2's velocity */
    const x = fakeGfx(); d.draw(0, x.g);
    assert.ok(x.printed.includes("STEP 2") && x.printed.includes("VEL " + Math.round(+f.kv.df_v2 * 100)) && x.printed.some((t) => / HZ$|^[A-G]/.test(t)), "step 2's pitch and velocity on the top line: " + x.printed.join("|"));
});

const vcoHzOf = (v) => Math.pow(2, VCO_LO + VCO_SPAN * v);

test("DFAM view: FX: MIX on knob 5, as Moono's; Shift: SYNC under TIME, PING under L:R, MODE (Blend / Send) under MIX", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    d.setPage(2); f.kv.dly_mode = "1"; f.kv.dly_sync = "0"; d.state(0);
    assert.deepEqual(d.knobKeys(true), ["fx:dly_sync", "fx:dly_fdbk", "fx:dly_type", "fx:dly_ping", "fx:dly_mode", "fx:spr_type", "drive", "volume"]);
    for (let i = 0; i < 4; i++) d.knob(0, 0, 1, true);
    assert.equal(f.kv.dly_sync, "1", "Tempo");
    for (let i = 0; i < 4; i++) d.knob(0, 2, 1, true);
    assert.equal(f.kv.dly_type, "1", "Shift + TONE: Dub"); assert.equal(valueText("fx:dly_type", 0), "Clean");
    for (let i = 0; i < 4; i++) d.knob(0, 4, -1, true);
    assert.equal(f.kv.dly_mode, "0"); assert.equal(valueText("fx:dly_mode", 0), "Blend");
    f.kv.dly_mix = "5"; f.kv.df_drive = "0.7"; f.kv.dly_fdbk = "5"; d.forget(0);
    const c = d.knobColors(0, false);
    assert.ok(c.slice(0, 5).every((x) => x === 17) && c[5] === 69, "the delay blue, SPRING off: dim orange: " + c);
    assert.ok(c[6] === C_PINK && c[7] === C_WHITE, "DRIVE pink, VOLUME white: " + c);
});

test("DFAM view: VCO's picture, as Moono's OSC page: the two waves numbered, FM's arrow when on", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    f.kv.df_fm = "0"; f.kv.df_sync = "0";
    d.openPanel(true); d.ui.panelPage = 0;
    const px = []; let x = fakeGfx({ set_pixel: (a, b) => px.push([a, b]) }); d.draw(0, x.g);
    assert.ok(x.printed.includes("1") && x.printed.includes("2") && px.length > 100, x.printed.join("|"));
    const arrows = (l) => l.filter(([x0, , x1]) => x0 >= 52 && x1 <= 68).length;   /* (between the waves) */
    assert.equal(arrows(x.lines), 0, "FM off: no arrow");
    f.kv.df_fm = "0.5"; f.kv.df_sync = "1"; d.forget(0);
    x = fakeGfx({ set_pixel() {} }); d.draw(0, x.g);
    assert.equal(arrows(x.lines), 3, "FM on: the arrow");
});

test("DFAM view: L:R says its ratio, as Moono's: by name synced, a number free (user 2026-12-19)", () => {
    const at = (sync) => ({ fx: { "fx:dly_sync": sync } }), K = "fx:dly_space";
    assert.deepEqual([-5, -3.4, -1.7, 0, 1.7, 3.4, 5].map((v) => valueText(K, v, at(1))), ["1/2", "2/3", "3/4", "Even", "4/3", "3/2", "2x"]);
    assert.deepEqual([-5, 0, 1.5, 5].map((v) => valueText(K, v, at(0))), ["0.50x", "Even", "1.23x", "2.00x"]);
    assert.deepEqual([cellText(K, 1.5, at(0)), cellText(K, 0, at(0)), cellText(K, 1.7, at(1))], ["1.23X", "EVEN", "4/3"]);
});

test("DFAM view: a cable in EXT AUDIO: NOIS reads EXT, and back (user 2026-12-19)", () => {
    const f = fakeDsp(), d = createDfam(f.io), said = () => { const x = fakeGfx({ set_pixel() {} }); d.forget(0); d.draw(0, x.g); return x.printed; };
    d.openPanel(true); d.ui.panelPage = 0;
    assert.ok(said().includes("NOIS") && !said().includes("EXT"));
    f.kv.df_c0 = "4"; assert.ok(said().includes("EXT") && !said().includes("NOIS"), said().join("|"));
    f.kv.df_c0 = "-1"; assert.ok(said().includes("NOIS"));
});

test("DFAM view: SPRING (user 2026-12-19): how much, Shift its size, BIG / SML, as Moono's; orange; struck through on FX's screen when off", () => {
    const at = (t) => ({ fx: { "fx:spr_type": t } });
    assert.deepEqual([[0, 0], [4, 0], [4, 1], [10, 1]].map(([v, t]) => [valueText("fx:spr_mix", v, at(t)), cellText("fx:spr_mix", v, at(t))]), [["Off", "OFF"], ["BIG 4.0", "BIG4"], ["SML 4.0", "SML4"], ["SML 10.0", "SML10"]]);
    const f = fakeDsp(), d = createDfam(f.io), struck = () => { d.forget(0); const x = fakeGfx(); d.draw(0, x.g); assert.ok(x.printed.includes("SPRING"), x.printed.join("|")); return x.lines.filter(([, y0, , y1]) => y0 === 25 && y1 === 25).length; };
    Object.assign(f.kv, { dly_mix: "5", df_drive: "0.5", spr_mix: "0", spr_type: "0" }); d.setPage(2);
    assert.equal(struck(), 1); f.kv.spr_mix = "4"; assert.equal(struck(), 0); assert.equal(d.knobColors(0, false)[5], 3, "orange");
    for (let i = 0; i < 4; i++) d.knob(0, 5, 1, true);
    assert.equal(f.kv.spr_type, "1", "Shift + SPRING: SML"); assert.equal(f.kv.spr_mix, "4", "the amount stays");
});

test("DFAM view: MIX at 0 is off, but not on Send with a cable in DELAY SEND (user 2026-12-19)", () => {
    const struck = (mode, cable) => {
        const f = fakeDsp(), d = createDfam(f.io);
        Object.assign(f.kv, { dly_mix: "0", dly_mode: String(mode), df_drive: "0.5", spr_mix: "5" });
        if (cable) f.kv.df_c7 = String(DF_INS_SHORT.indexOf("SEND"));
        d.setPage(2); const x = fakeGfx(); d.draw(0, x.g);
        return x.lines.filter(([, y0, , y1]) => y0 === 25 && y1 === 25).length;
    };
    assert.deepEqual([struck(0, 0), struck(0, 1), struck(1, 0), struck(1, 1)], [1, 1, 1, 0]);
});

test("DFAM view: FX's screen: DELAY and DRIVE struck through at 0 (user 2026-12-19), DRIVE not with a cable in it; no COMP", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    f.kv.spr_mix = "5";
    Object.assign(f.kv, { dly_mix: "0", comp: "0", df_drive: "0" });
    d.setPage(2);
    const x = fakeGfx(); d.draw(0, x.g);
    const struck = (v) => v.lines.filter(([, y0, , y1]) => y0 === 25 && y1 === 25).length;
    assert.equal(struck(x), 2, "DELAY and DRIVE at 0");
    { const f2 = fakeDsp(), d2 = createDfam(f2.io);
      Object.assign(f2.kv, { spr_mix: "5", dly_mix: "0", df_drive: "0", df_c7: String(DF_INS.indexOf("DRIVE")) });
      d2.setPage(2); const y = fakeGfx(); d2.draw(0, y.g);
      assert.equal(struck(y), 1, "a cable into DRIVE: on"); }
    assert.ok(!x.printed.includes("COMP"), x.printed.join("|"));
});

test("DFAM view: the engine open (Sample): a source held shows its list over the engine's screen; mode 4 is SETUP", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    d.openPanel(true); d.ui.panelPage = 1;
    d.knob(0, 1, 5, false); assert.equal(f.sent.at(-1)[0], "df_vca_decay", "VCF/ENV's knob 2");
    f.tick(1000); let x = fakeGfx(); d.draw(0, x.g);
    assert.ok(x.printed.includes("VCF/ENV"), "its screen: " + x.printed.join("|"));
    d.pad(0, outputPad(7), true, 100, mods());          /* a source held: its list */
    x = fakeGfx(); d.draw(0, x.g);
    assert.ok(!x.printed.includes("VCF/ENV") && x.printed.includes("VELOCITY >"), "a source held: the list: " + x.printed.join("|"));
    d.step(0, 12, true, mods());                        /* step 13: TEMPO, the engine open */
    assert.equal(f.kv.df_c7, "12");
    d.pad(0, outputPad(7), false, 0, mods());
    d.setPage(3); assert.ok(!d.ui.panel); assert.deepEqual(d.knobKeys(false), SETUP_PAGE.keys, "mode 4: SETUP");
});

test("DFAM view: Copy + any knob on PITCH / VELOCITY scales the whole row (from where it stood: back again puts it back); rests stay rests", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    d.setPage(1);                                         /* VELOCITY */
    ["0.8", "0", "0.4", "0.6", "0.8", "0.2", "0.5", "1"].forEach((v, k) => { f.kv["df_v" + (k + 1)] = v; });
    d.forget(0);
    const vel = () => [1, 2, 3, 4, 5, 6, 7, 8].map((k) => +f.kv["df_v" + k]);
    const before = vel();
    d.knob(0, 3, -10, false, true);                      /* knob 4, any: the whole row down */
    const down = vel();
    assert.ok(down.every((v, k) => (before[k] === 0 ? v === 0 : v < before[k])), "all down: " + down);
    assert.ok(Math.abs(down[0] / before[0] - down[2] / before[2]) < 0.01, "by one share");
    d.knob(0, 6, 10, false, true);                       /* back */
    assert.deepEqual(vel(), before, "turned back: as it was");
    d.knob(0, 0, 20, false, true);                       /* up: the loud ones stop at full */
    assert.equal(vel()[7], 1); assert.ok(vel()[2] > 0.4);
    let x = fakeGfx(); d.draw(0, x.g);
    assert.ok(x.printed.some((t) => /^X1\./.test(t)), "the scale on the top line: " + x.printed.join("|"));
    d.copyUp();
    const now = vel(); d.knob(0, 0, -10, false, true);   /* Copy again: from the row as it is now */
    assert.ok(vel()[2] < now[2] && vel()[2] > 0.3, "from the new row");
    d.setPage(0); d.copyUp();                             /* PITCH */
    ["0", "0.25", "0.5", "0.75", "1", "0.5", "0.25", "0"].forEach((v, k) => { f.kv["df_p" + (k + 1)] = v; }); d.forget(0);
    d.knob(0, 0, -23, false, true);                      /* about half */
    const p = [1, 2, 3, 4, 5, 6, 7, 8].map((k) => +f.kv["df_p" + k]);
    assert.ok(p[2] === 0.5 && Math.abs(p[4] - 0.81) < 0.03 && Math.abs(p[0] - 0.5 + (p[4] - 0.5)) < 0.01, "pitch: its distance from the VCO's (the centre) scaled: " + p);
    d.knob(0, 0, 5, false, false);                       /* without Copy: one step, as ever */
    assert.equal(f.sent.at(-1)[0], "df_p1");
});

test("DFAM view: Delete + a knob: VELOCITY that step's velocity 0; PITCH its pitch the centre", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    d.setPage(0);
    f.kv.df_p3 = "0.9"; d.forget(0);
    assert.ok(d.erase(0, 2, false));
    assert.deepEqual(f.sent.at(-1), ["df_p3", "0.5"], "PITCH: the centre (the VCO's)");
    d.setPage(1);
    assert.ok(d.erase(0, 2, false));
    assert.deepEqual(f.sent.at(-1), ["df_v3", "0"]);
});

test("DFAM view: the step pitches centred on the VCO's (as the DFAM's): 0.5 = its pitch; RANGE 1 .. 10 octaves; presets as they were", () => {
    const p = { ...DF_DEFAULTS, vco1_freq: (Math.log2(220) - VCO_LO) / VCO_SPAN, seq_pmod: 1 };
    assert.equal(hzNote(stepHz(0.5, p)), "220 Hz (A3)");
    assert.equal(rangeOct(DF_DEFAULTS.range), 6);
    assert.equal(hzNote(stepHz(0, p)), "28 Hz (A0)", "the bottom: 3 octaves under");
    assert.equal(rangeOct(0), 1); assert.equal(rangeOct(1), 10);
    const kv = {}; for (const x of presetState(PRESETS.indexOf("Init")).split(";")) { const [k, v] = x.split("="); kv[k] = v; }
    assert.equal(kv.df_p1, "0.5", "Init: the steps on the VCO's pitch");
});

test("DFAM view: panel dials: slow turns fine (VCO tuning ~10 cents, CUTOFF ~1/3 semitone), fast turns faster", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    d.openPanel(true);
    const before = +f.kv.df_vco1_freq;
    d.knob(0, 1, 1, false);
    const cents = (+f.kv.df_vco1_freq - before) * VCO_SPAN * 1200;
    assert.ok(cents > 5 && cents < 15, "a slow detent of VCO 1: " + cents + " cents");
    d.knob(0, 1, 1, true); const fine = (+f.kv.df_vco1_freq - before) * VCO_SPAN * 1200 - cents;
    assert.ok(fine > 0.5 && fine < 2, "Shift: about a cent: " + fine);
    d.ui.panelPage = 1; const c0 = +f.kv.df_cutoff; d.knob(0, 6, 1, false);
    const semis = (+f.kv.df_cutoff - c0) * 10 * 12;
    assert.ok(semis > 0.2 && semis < 0.5, "a slow detent of CUTOFF: " + semis + " semitones");
    const c1 = +f.kv.df_cutoff; d.knob(0, 6, 4, false);
    assert.ok(+f.kv.df_cutoff - c1 > 10 * (c1 - c0), "a fast turn (delta 4): 16x a slow one");
    const c3 = +f.kv.df_cutoff, r3 = +f.kv.df_res; d.knob(0, 6, 4, true); assert.equal(+f.kv.df_cutoff, c3, "Shift + CUT: MODE");
    d.knob(0, 7, 4, true); assert.ok(+f.kv.df_res - r3 < c1 - c0, "Shift + RES: fine however fast");
});

test("DFAM view: Copy + a step pad, then others: its pitch and velocity onto them; let go of Copy: done", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    f.kv.df_p2 = "0.7"; f.kv.df_v2 = "0.3"; d.forget(0);
    d.pad(0, 24 + 1, true, 100, mods({ copy: true })); d.pad(0, 24 + 1, false, 0, mods({ copy: true }));   /* step 2: the source */
    assert.equal(f.kv.df_jump, undefined, "Copy + step: no hit");
    d.pad(0, 16 + 4, true, 100, mods({ copy: true }));   /* step 5 (either row) */
    d.pad(0, 24 + 6, true, 100, mods({ copy: true }));   /* and 7 */
    assert.deepEqual([f.kv.df_p5, f.kv.df_v5, f.kv.df_p7, f.kv.df_v7], ["0.7", "0.3", "0.7", "0.3"]);
    const x = fakeGfx(); d.draw(0, x.g);
    assert.ok(x.printed.includes("2 > 7"), x.printed.join("|"));
    d.copyUp();
    d.pad(0, 24 + 2, true, 100, mods({ copy: true })); d.pad(0, 24 + 3, true, 100, mods({ copy: true }));   /* a new source: step 3 */
    assert.equal(f.kv.df_p4, "0");
});

test("DFAM view: the jog passing over another source's destination borrows it; moving on gives it back; let go there: taken", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    f.kv.df_c7 = "11"; d.forget(0);                      /* VEL -> VCO 2 CV (step 2) */
    d.pad(0, outputPad(3), true, 100, mods());           /* hold VCO EG: none -> VCO 1 CV -> VCO 2 CV -> FM */
    d.jog(0, 1, false); d.jog(0, 1, false);
    assert.equal(f.kv.df_c3, "11"); assert.equal(d.state(0).dest[7], -1, "borrowed");
    d.jog(0, 1, false);
    assert.equal(f.kv.df_c3, "10"); assert.equal(f.kv.df_c7, "11", "given back");
    d.jog(0, -1, false); d.pad(0, outputPad(3), false, 0, mods());   /* back onto it and let go: taken */
    assert.equal(f.kv.df_c3, "11"); assert.equal(d.state(0).dest[7], -1);
});

test("DFAM view: each DFAM track back on the page it was left on (the engine's too)", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    assert.equal(d.focus(0, true), false, "first time: as things are");
    d.openPanel(true); d.ui.panelPage = 1;                /* track 0: VCF/ENV */
    assert.equal(d.focus(1, true), false);
    d.openPanel(false); d.setPage(1);                    /* track 1: VELOCITY */
    d.focus(5, false);                                   /* a Moono track */
    assert.equal(d.focus(0, true), true);
    assert.ok(d.ui.panel && d.ui.panelPage === 1, "track 0: VCF/ENV again");
    d.focus(1, true);
    assert.ok(!d.ui.panel && d.ui.page === 1, "track 1: VELOCITY again");
});

test("DFAM view: Delete + an engine knob: an EG amount to zero (its centre), another its default", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    f.kv.df_vco1_eg = "0.9"; f.kv.df_vco2_eg = "0.1"; f.kv.df_vco1_lvl = "0.2"; d.forget(0);
    d.openPanel(true);
    assert.ok(d.erase(0, 2, false)); assert.equal(f.kv.df_vco1_eg, "0.5");
    assert.ok(d.erase(0, 6, false)); assert.equal(f.kv.df_vco2_eg, "0.5");
    assert.ok(d.erase(0, 0, false)); assert.equal(+f.kv.df_vco1_lvl, DF_DEFAULTS.vco1_lvl);
    d.ui.panelPage = 1; f.kv.df_vcf_eg = "1"; d.forget(0);
    assert.ok(d.erase(0, 5, false)); assert.equal(f.kv.df_vcf_eg, "0.5", "VCF EG too");
});

test("DFAM view: the manual's patch sheets (the web DFAM's): knobs as positions, RANGE 10 oct, Free, their cables allowed", () => {
    const names = WEB_PRESETS.filter((n) => n.startsWith("Manual: "));
    assert.equal(names.length, 10);
    assert.ok(!PRESETS.some((n) => n.startsWith("Manual: ")), "not on the Move's list");
    for (const n of names) {
        const kv = Object.fromEntries(webPresetState(WEB_PRESETS.indexOf(n)).split(";").map((x) => x.split("=")));
        assert.equal(+kv.df_range, 1, n); assert.equal(+kv.df_clock, 1, n);
        for (let o = 0; o < 9; o++) if (kv["df_c" + o] !== undefined) assert.ok(destinations(o).includes(+kv["df_c" + o]), n + ": cable " + o);
    }
    const mb = Object.fromEntries(webPresetState(WEB_PRESETS.indexOf("Manual: Music Box")).split(";").map((x) => x.split("=")));
    assert.equal(+mb.df_p1, 0.34, "a step's pitch: its knob"); assert.equal(mb.df_c8, "9", "PITCH -> VCO 1 CV");
});

test("DFAM view: the presets (redone 2026-12-18): their knobs and cables real ones, their names apart and short enough; some throw into the delay, some use the LFO", () => {
    assert.equal(new Set(PRESETS).size, PRESETS.length);
    const all = PRESETS.map((n, i) => Object.fromEntries(presetState(i).split(";").map((x) => x.split("="))));
    all.forEach((kv, i) => {
        for (const [k, v] of Object.entries(kv)) {
            if (/^df_c\d$/.test(k)) assert.ok(destinations(+k[4]).includes(+v), PRESETS[i] + ": " + k);
            else if (/^dly_/.test(k)) assert.ok(knobInfo("fx:" + k) && +v >= 0 && +v <= 1, PRESETS[i] + ": " + k);
            else if (/^df_[pvm]\d$/.test(k)) assert.ok(+v >= 0 && +v <= 1);
            else if (/^df_/.test(k)) assert.ok(DF_KEYS.includes(k.slice(3)) && +v >= 0, PRESETS[i] + ": " + k);
        }
        assert.ok(+kv.df_clock !== 1, PRESETS[i] + ": on the song's clock");
    });
    for (const [o, i] of [[7, 16], [9, 8], [9, 9]]) assert.ok(all.some((kv) => +kv["df_c" + o] === i), o + " > " + i);
});

test("DFAM view: Copy + a VCO's FRQ: the scale's notes; Shift stays fine; page 2's colours", () => {
    const f = fakeDsp(), d = createDfam({ ...f.io, scale: () => ({ root: 5, scale: 1 }) });   /* F, seque's second scale */
    const midi = (k) => 69 + 12 * Math.log2(vcoHz(+f.kv[k]) / 440);
    d.openPanel(true);
    const steps = SCALES[1].steps;
    for (const [i, k] of [[1, "df_vco1_freq"], [5, "df_vco2_freq"]]) for (const dir of [1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1]) {
        const was = midi(k); d.knob(0, i, dir * 3, false, true);
        const m = midi(k), n = Math.round(m);
        assert.ok(Math.abs(m - n) < 0.02 && Math.sign(m - was) === dir && Math.abs(m - was) < 4, k + " " + was + " > " + m);
        assert.ok(steps.includes((n - 5 + 120) % 12), "in the scale: " + n);
    }
    assert.equal(scaleStep(60.4, 1, 0, [0, 2, 4, 5, 7, 9, 11]), 62);
    const at = midi("df_vco1_freq"); d.knob(0, 1, 1, true, false); assert.ok(Math.abs(midi("df_vco1_freq") - at) < 0.2, "Shift: fine");
    const cut = f.kv.df_cutoff; d.ui.panelPage = 1; d.knob(0, 6, 1, false, true); assert.notEqual(f.kv.df_cutoff, cut, "any other knob turns as ever");
    assert.deepEqual([0, 1, 2, 3].map((i) => knobHue(PANEL[1].keys[i], false)), [3, SRC_HUES[1], SRC_HUES[1], C_WHITE], "oDEC orange, aDEC aATK the VCA EG pad's red, nMDF white");
});

test("DFAM view: the presets (user 2026-12-18): the manual's ten sheets on the song's clock, else as drawn; a kick lands where it's heard", () => {
    const of = (f, i) => Object.fromEntries(f(i).split(";").map((x) => x.split("=")));
    const FROM = { "Kick/Snare FM": "Kick/Snare/FM Osc 2", "Filter Osc": "Filter as an Oscillator", "Sequencer Osc": "Sequencer as an Oscillator" };
    const sheets = WEB_PRESETS.filter((n) => n.startsWith("Manual: ")).map((n) => n.slice(8));
    const ours = ["Insane Toms", "Talking Drum", "Quick Hats", "Swing Time", "Sequenced Bass", "Music Box", "FM Toys", ...Object.keys(FROM)];
    assert.deepEqual(ours.map((n) => FROM[n] || n).sort(), sheets.sort(), "all ten");
    for (const n of ours) {
        const a = of(presetState, PRESETS.indexOf(n)), b = of(webPresetState, WEB_PRESETS.indexOf("Manual: " + (FROM[n] || n)));
        for (const k of Object.keys(b)) if (!["pname", "df_volume", "df_clock", "df_div", "df_loop"].includes(k) && !(n === "Sequenced Bass" && /^df_p\d/.test(k))) assert.equal(a[k], b[k], n + ": " + k);
    }
    for (const n of ["Kick", "Deep Kick", "Rumble"]) { const hz = vcoHz(+of(presetState, PRESETS.indexOf(n)).df_vco1_freq); assert.ok(hz > 40 && hz < 60, n + " lands at " + hz); }
});

test("DFAM view: a knob turning shows its picture (user 2026-12-18), its value under it: in its box, moving with the knob, whatever the preset", () => {
    const shoot = (d, knob, shift) => {
        const px = new Set(); let calls = 0;
        const put = (x, y) => { calls++; assert.ok(Number.isInteger(x) && Number.isInteger(y) && (y >= 51 || (x >= 0 && x < 128 && y >= 0)), "a pixel at " + x + "," + y); if (y >= 11 && y < 51) px.add(x + "," + y); };
        const x = fakeGfx({ shift, touched: knob, set_pixel: put, fill_rect: (a, b, w, h) => { calls++; if (w > 0 && h > 0) { put(a, b); put(a + w - 1, b + h - 1); } },
            draw_line: (a, b, c, e) => { put(a, b); put(c, e); } });
        d.draw(0, x.g);
        return { px: [...px].sort().join(" "), printed: x.printed, calls };
    };
    let most = 0; const still = [];
    for (let i = 0; i < PRESETS.length; i++) {
        const f = fakeDsp(), d = createDfam(f.io);
        for (const x of presetState(i).split(";")) { const [k, v] = x.split("="); if (k.startsWith("df_")) f.kv[k] = v; }
        Object.assign(f.kv, { dly_time: "5", dly_fdbk: "5", dly_mix: "5", dly_tone: "0", dly_space: "0", dly_sync: "0", dly_ping: "0", dly_mode: "0", dly_type: "0", spr_mix: "5", spr_type: "0" });
        for (let pg = 0; pg < 4; pg++) for (const shift of [false, true]) for (let k = 0; k < 8; k++) {
            if (pg < 2) { d.openPanel(true); d.ui.panelPage = pg; } else d.setPage(pg);
            f.kv.dly_time = "4"; d.forget(0); d.state(0);         /* (full: 2 s, a bar at 120: SYNC the same) */
            const key = d.knobKeys(shift)[k];
            if (!key) continue;
            for (let n = 0; n < 60; n++) d.knob(0, k, -8, shift);
            const lo = shoot(d, k, shift);
            for (let n = 0; n < 60; n++) d.knob(0, k, 8, shift);
            const hi = shoot(d, k, shift);
            most = Math.max(most, lo.calls, hi.calls);
            if (["volume", "div", "loop", "clock"].includes(key)) continue;    /* (said large: no picture) */
            assert.ok(hi.px, key + ": a picture");
            if (!shift || /wave|sync|mode|type/.test(key)) if (PRESETS[i] === "Kick/Snare FM" && !["fx:dly_mode", "vco1_freq", "vco2_freq", "sync"].includes(key)) { if (lo.px === hi.px) still.push(key); }
        }
    }
    assert.deepEqual(still, [], "each moves with its knob");
    assert.ok(most < 4000, "a screen in " + most + " calls");
});

test("DFAM view: a decay turned: the page stays, its ramp moves, its value in its label (no overlay)", () => {
    const f = fakeDsp(), d = createDfam(f.io);
    d.openPanel(true); d.ui.panelPage = 1;
    for (const k of [0, 1, 4]) { d.knob(0, k, 1, false); const x = fakeGfx(); d.draw(0, x.g); assert.ok(x.printed.includes("VCF/ENV") && x.printed.includes("VCA") && x.printed.includes("CUT"), x.printed.join("|")); assert.ok(!x.printed.includes(["oDEC", "aDEC", , , "fDEC"][k]), "its value there"); }
});

test("Dromo, its name (user 2026-12-18): the Output list, its screens; DFAM nowhere a user reads", async () => {
    const { OUT_CHOICES } = await import("../src/lib/outputs.mjs"), { readFileSync } = await import("node:fs");
    assert.equal(OUT_CHOICES.at(-1).label, "DROMO");
    const f = fakeDsp(), d = createDfam(f.io);
    let x = fakeGfx(); d.draw(0, x.g); assert.ok(x.printed.includes("DROMO"), x.printed.join("|"));
    d.click(0); x = fakeGfx(); d.draw(0, x.g); assert.ok(x.printed.includes("DROMO PRESETS"), x.printed.join("|"));
    for (const p of ["ui.js", "lib/dfamview.mjs", "lib/outputs.mjs", "help.json"]) {
        const code = readFileSync(new URL("../src/" + p, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
        assert.ok(!/DFAM/.test(code.replace(/\b(const|let|import)?\s*[A-Z_]*DFAM_[A-Z_]+|\b[A-Z_]+_DFAM\b/g, "")), p);
    }
});

test("Dromo's LFO RATE, free (user 2026-12-18): a slow detent half a percent and it shows, a fast spin far; synced as it was", () => {
    const f = fakeDsp(); f.kv.df_lfo_sync = "0"; f.kv.df_lfo_rate = "0.2";
    const d = createDfam(f.io); d.setPage(3); d.state(0);
    const at = d.knobKeys(false).indexOf("lfo_rate"), was = d.state(0).p.lfo_rate, st = { p: { lfo_sync: 0 } };
    d.knob(0, at, 1, false);
    const now = d.state(0).p.lfo_rate, r = lfoHz(now) / lfoHz(was);
    assert.ok(r > 1.003 && r < 1.008, "x" + r);
    assert.notEqual(valueText("lfo_rate", now, st), valueText("lfo_rate", was, st));
    for (let n = 0; n < 12; n++) d.knob(0, at, 10, false);
    assert.ok(d.state(0).p.lfo_rate > 0.95);
    const g = fakeDsp(); g.kv.df_lfo_sync = "1"; g.kv.df_lfo_rate = "0.2";
    const e = createDfam(g.io); e.setPage(3); e.state(0); e.knob(0, at, 1, false);
    assert.ok(Math.abs(e.state(0).p.lfo_rate - 0.204) < 1e-6, "synced: as it was");
});

test("the oscillators' pictures (user 2026-12-18): as tall as their level, the same whatever the frequency; Dromo's and Moono's", async () => {
    const { drawVcos } = await import("../src/lib/dfamgraphs.mjs"), { drawOsc } = await import("../src/lib/moono_graphs.mjs");
    const shot = (fn) => { const px = new Set(); fn({ set_pixel: (x, y) => px.add(x + "," + y), print() {}, draw_line: (a, b, c, d) => px.add([a, b, c, d].join()), fill_rect: (...a) => px.add(a.join()) }); return [...px].sort().join(" "); };
    const tall = (s) => { const ys = s.split(" ").map((p) => +p.split(",")[1]); return Math.max(...ys) - Math.min(...ys); };
    const D = { vco1_wave: 0, vco2_wave: 1, vco1_lvl: 0.8, vco2_lvl: 0.8, vco1_freq: 0.3, vco2_freq: 0.3, sync: 0, fm: 0.5 };
    const dr = (o) => shot((g) => drawVcos(g, { ...D, ...o }, 12, 15, 104, 20));
    for (const o of [{ vco1_freq: 0.9 }, { vco2_freq: 0.9 }, { sync: 1 }, { fm: 1 }]) assert.equal(dr(o), dr({}), JSON.stringify(o));
    assert.ok(tall(dr({ vco1_lvl: 0.2, vco2_lvl: 0.2 })) < tall(dr({})) && dr({ vco1_wave: 1 }) !== dr({}));
    const M = { osc1_wave: 0, osc2_wave: 1, osc1_lvl: 0.8, osc2_lvl: 0.8, osc2_tune: 0.5, pw: 0, pw2: 0, osc_sync: 0, osc2_lo: 0 };
    const mo = (o) => shot((g) => drawOsc(g, (k) => ({ ...M, ...o })[k], "", 20, 24, 88, 25));
    for (const o of [{ osc2_tune: 1 }, { osc2_tune: 0 }, { osc_sync: 1 }]) assert.equal(mo(o), mo({}), JSON.stringify(o));
    assert.ok(tall(mo({ osc1_lvl: 0.2, osc2_lvl: 0.2 })) < tall(mo({})));
});

test("DFAM view: your own presets: + NEW saves the sound as it is, Shift + click saves over one of yours (never seque's), a click loads it", async () => {
    const { createDromoPresets } = await import("../src/lib/dfampresets.mjs");
    const f = fakeDsp(), disk = {}, said = [];
    const store = createDromoPresets({ read: (p) => disk[p] || null, write: (p, t) => { disk[p] = t; return true; } }, "x.json");
    const d = createDfam({ ...f.io, presets: store, toast: (x) => said.push(x) });
    f.kv.state = "moono=9;engine=dfam;pname=Kick;df_cutoff=0.1";
    d.click(0);
    assert.equal(d.ui.presets.rows.at(-1).name, "+ NEW");
    assert.equal(d.click(0, true), false); assert.match(said.at(-1), /FACTORY/); assert.equal(disk["x.json"], undefined, "seque's own kept");
    const toEnd = () => { for (let k = 0; k < 60; k++) d.jog(0, 1, false); };
    toEnd(); f.sent.length = 0; d.click(0);
    assert.equal(said.at(-1), "SAVED USER 1"); assert.equal(f.sent.length, 0, "the sound plays on");
    assert.deepEqual(store.load(), [{ name: "USER 1", state: "moono=9;engine=dfam;df_cutoff=0.1;pname=USER 1" }]);
    f.kv.state = "moono=9;engine=dfam;df_cutoff=0.7";
    d.click(0); assert.equal(d.ui.presets.rows[d.ui.presets.cursor].name, "USER 1", "opens on it");
    d.click(0, true); assert.equal(store.load().length, 1); assert.match(store.load()[0].state, /cutoff=0.7/, "saved over");
    d.click(0); toEnd(); d.click(0); assert.equal(said.at(-1), "SAVED USER 2");
    d.click(0); d.jog(0, -1, false); assert.equal(d.click(0), true);
    assert.deepEqual(f.sent.at(-1), ["state", store.load()[0].state], "a click loads it");
    disk["x.json"] = "{broken";                          /* a file that can't be read is not written over */
    d.click(0); toEnd(); d.click(0); assert.equal(said.at(-1), "COULDN'T SAVE"); assert.equal(disk["x.json"], "{broken");
});

test("Moono's amp and filter knobs are Dromo's VCA and VCF colours, dim ones too (user 2026-12-19)", async () => {
    const { COLORS } = await import("../src/lib/moono_pages.mjs");
    for (const [m, d] of [["amp", "vca_decay"], ["filter", "vcf_decay"]]) assert.deepEqual(COLORS[m].slice(1), [knobHue(d, true), knobHue(d, false)], m);
});
