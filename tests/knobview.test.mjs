import { lfoDefaults } from "../src/lib/lfo.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chordPerfDefaults } from "../src/lib/model.mjs";
import { describeKnob, knobLabel, knobRole, knobLedColor, KNOB_WHITE, MODE_CHORDS, MODE_NOTES, MODE_DRUM } from "../src/lib/knobview.mjs";

const step = { index: 4, notes: [60, 64, 67, 71], vel: 127, len: 8, nud: -23, cond: 11, rat: 8 };

test("held step: velocity, length, tune, nudge | probability, condition, ratchets, ratchet velocity", () => {
    const step = { index: 4, notes: [60, 64, 67, 71], vel: 127, len: 8, nud: -23, prob: 50, cond: 1, rat: 4, rvel: 50 };
    const ctx = { step, velocity: 100, length: 4, mode: MODE_NOTES };
    const d = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => describeKnob(i, ctx));
    assert.deepEqual(d.map((x) => x && x.name), ["VELOCITY", "LENGTH (BEATS)", "TUNE", "NUDGE", "PROBABILITY", "CONDITION", "RATCHETS", "RATCHET VELOCITY"]);
    assert.equal(d[0].scope, "STEP 5");
    assert.equal(d[2].value, "C3 E3 G3 +");
    assert.deepEqual(d[3].bar, { kind: "bi", frac: -1 });
    assert.equal(d[3].value, "-23/24 STEP");
    const n = describeKnob(3, { ...ctx, step: { ...step, nud: 3 }, stepMs: 125 });
    assert.equal(n.value, "+1/8 STEP"); assert.equal(n.scope, "STEP 5  +16 MS");
    assert.equal(d[4].value, "50%");
    assert.equal(d[5].value, "FILL");
    assert.equal(d[7].value, "FADE IN");
    assert.deepEqual(d[7].graph.map((f) => Math.round(f * 100)), [50, 67, 83, 100], "bars rise to the step's velocity");
    assert.deepEqual(d.map(knobLabel), ["VELO", "LEN", "TUNE", "NUDG", "PROB", "COND", "RTCH", "RVEL"]);
});
test("no step held: knobs 1-4 are velocity, length, transpose, speed in every mode", () => {
    const ctx = { step: null, velocity: 100, length: 4, trans: -3, speed: 6, mode: MODE_NOTES };
    assert.equal(describeKnob(0, ctx).scope, "NEW STEPS");
    assert.equal(describeKnob(1, ctx).value, "1/8");
    assert.equal(describeKnob(1, ctx).name, "LENGTH (BEATS)");
    const t = describeKnob(2, ctx);
    assert.equal(t.name, "TRANSPOSE"); assert.equal(t.value, "-3"); assert.equal(t.bar.kind, "bi");
    assert.equal(knobLabel(t), "T-3", "transpose shows its amount off zero");
    assert.equal(knobLabel(describeKnob(2, { ...ctx, trans: 0 })), "TRNS");
    const sp = describeKnob(3, ctx);
    assert.equal(sp.name, "RATE"); assert.equal(sp.value, "1/8");
    for (const i of [4, 5, 6, 7]) assert.equal(describeKnob(i, ctx), null, "Notes mode: 5-8 free");
    assert.equal(describeKnob(2, { ...ctx, shift: true }).scope, "SEQUENCE OCTAVES", "Shift = octave jumps");
});

test("knob roles: one table for every mode; Shift never changes a knob's job", () => {
    const roles = (o) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => knobRole(i, o));
    assert.deepEqual(roles({ held: false, mode: MODE_NOTES }), ["vel", "len", "trans", "speed", null, null, null, null]);
    assert.deepEqual(roles({ held: false, mode: MODE_CHORDS }), ["vel", "len", "trans", "speed", "bass", "strum", "hold", "spread"]);
    assert.deepEqual(roles({ held: true, mode: MODE_CHORDS }), ["vel", "len", "tune", "nudge", "ssize", "sinv", "sspread", "sstrum"], "Chords: 5-7 this step's chord (size, inversion, spread), 8 its strum");
    assert.deepEqual(roles({ held: true, mode: MODE_NOTES }), ["vel", "len", "tune", "nudge", "prob", "cond", "rat", "rvel"]);
    const d = describeKnob(5, { step: null, shift: false, mode: MODE_CHORDS, chord: { ...chordPerfDefaults(), strum: 30 } });
    assert.equal(d.name, "STRUM"); assert.equal(d.value, "30 MS");
});

test("every knob label fits four characters", () => {
    const step = { index: 0, notes: [60, 64, 67], vel: 100, len: 4, nud: 0, prob: 100, cond: 0, rat: 1, rvel: 0 };
    const ctxs = [
        { step: null, velocity: 100, length: 4, trans: -28, speed: 4, mode: MODE_NOTES },
        { step: null, velocity: 100, length: 4, trans: 0, speed: 4, mode: MODE_CHORDS, chord: { ...chordPerfDefaults(), strum: 0 } },
        { step: null, mode: MODE_CHORDS, chord: { lead: false, bass: 2, hold: true, strum: 120 } },
        { step, mode: MODE_CHORDS },
    ];
    for (const c of ctxs) for (let i = 0; i < 8; i++) assert.ok(knobLabel(describeKnob(i, c)).length <= 4, knobLabel(describeKnob(i, c)));
});

test("knob ring colours: off when unused, the hue at three brightnesses by value", () => {
    assert.equal(knobLedColor(null, 1), 0, "unused: off");
    const at = (frac, kind = "uni") => ({ bar: { kind, frac } });
    assert.equal(knobLedColor(at(0), 1), 66, "dark partner of red");
    assert.equal(knobLedColor(at(0.5), 1), 65, "dim partner");
    assert.equal(knobLedColor(at(1), 1), 1, "full");
    assert.equal(knobLedColor(at(-1, "bi"), 3), 3, "bipolar: how far from centre");
    assert.equal(knobLedColor({ bar: null }, KNOB_WHITE), 118, "no bar: the middle level");
    assert.equal(knobLedColor(at(1), 0), 0, "no hue (Notes mode 5-8): off");
});

test("step entry: knob 3 = STEP SIZE (not while a step is held, not in Performance)", () => {
    assert.equal(knobRole(2, { held: false, mode: 0, entry: true }), "sadv");
    assert.equal(knobRole(2, { held: true, mode: 0, entry: true }), "tune");
    assert.equal(knobRole(0, { held: false, mode: 0, entry: true }), "vel");
    const d = describeKnob(2, { mode: 0, entry: true, entryAdv: 3 });
    assert.equal(d.name, "STEP SIZE");
    assert.equal(d.value, "4 STEPS");
    assert.equal(knobLabel(d), "STEP");
});

test("Arp TUNE: how far it has moved this touch, and the first chord now", () => {
    const d = describeKnob(2, { mode: 2, tuneMoved: 3, atuneNotes: [60, 64, 67] });
    assert.equal(d.name, "TUNE");
    assert.match(d.value, /^C/);                          /* the first chord now, big */
    assert.equal(d.sub, "MOVED +3");
    assert.equal(describeKnob(2, { mode: 2, tuneMoved: -2, atuneNotes: [] }).sub, "MOVED -2");
    assert.equal(describeKnob(2, { mode: 2, tuneMoved: 0, atuneNotes: [] }).value, "NO CHORDS");
});

test("Performance knobs: FOLLOW (1-4), EVOL, SPICE, LFO; Shift = the 8 CC knobs (not on a MOVE track: Move's own are Shift + Sample); a kit: no FOLLOW, HUM", () => {
    const roles = (o) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => knobRole(i, o));
    assert.deepEqual(roles({ held: false, mode: MODE_NOTES, perf: true }), ["harm", "frng", "fphr", "fmode", "mut", "spice", "ldep", "lrate"]);
    assert.deepEqual(roles({ held: false, mode: MODE_NOTES, perf: true, ccAll: true }), ["cc", "cc", "cc", "cc", "cc", "cc", "cc", "cc"]);
    assert.deepEqual(roles({ held: false, mode: MODE_NOTES, perf: true, shift: true }), ["harm", "frng", "fphr", "fmode", "drift", "sfocus", "lpol", "lsync"], "Shift: second jobs (EVOL: DRIFT, SPICE: where, LFO: polarity, LRATE: sync); not the CC knobs");
    assert.deepEqual(roles({ held: false, mode: MODE_NOTES, perf: true, perfMove: true, ccAll: true }), ["mvol", null, null, null, null, null, null, null], "a MOVE track: Shift + knob 1 = its Move track's volume");
});

test("Performance knobs 7-8: the track's LFO depth (bipolar) and rate (bars or seconds)", () => {
    const lfo = { on: 1, shape: 0, dest: 2, depth: -40, sync: 1, srate: lfoDefaults().srate, frate: lfoDefaults().frate, retrig: 0, uni: 0, cc: 74, ccch: -1 };
    const d = describeKnob(6, { perf: true, mode: MODE_NOTES, lfo });
    assert.equal(d.name, "LFO DEPTH"); assert.equal(d.value, "-40%"); assert.match(d.scope, /TUNE SIN/);
    assert.equal(describeKnob(7, { perf: true, mode: MODE_NOTES, lfo }).value, "1 BAR");
    assert.equal(describeKnob(7, { perf: true, mode: MODE_NOTES, lfo: { ...lfo, sync: 0 } }).value, "1S");
    assert.match(describeKnob(6, { perf: true, mode: MODE_NOTES, lfo: { ...lfo, on: 0 } }).scope, /OFF/);
});

test("a MOVE track's volume (Shift + knob 1): Move's own level in dB, read back", () => {
    const d = (db) => describeKnob(0, { perf: true, mode: MODE_NOTES, perfMove: true, ccAll: true, moveTrack: 1, moveVolDb: db });
    assert.equal(d(-6).value, "-6.0 DB"); assert.equal(d(-6).scope, "MOVE T2, ON MOVE");
    assert.equal(d(0).value, "0.0 DB");
    assert.equal(d(-80).value, "-INF");
    assert.equal(d(null).value, "TURN", "Move didn't say");
});

test("Performance on a drum track: 1 ROLE (DRUM-type only), 2 HUM, 3 SHIZ, 4-6 empty, 7-8 LFO (the groove: its page)", () => {
    const roles = (o) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => knobRole(i, o));
    assert.deepEqual(roles({ held: false, mode: MODE_NOTES, perf: true, drumType: true }), ["trole", "hum", "spice", null, null, null, "ldep", "lrate"]);
    assert.deepEqual(roles({ held: false, mode: MODE_NOTES, perf: true, drumType: true, shift: true }), ["trole", "hum", "sfocus", null, null, null, "lpol", "lsync"]);
    assert.deepEqual(roles({ held: false, mode: MODE_DRUM, perf: true }), [null, "hum", "spice", null, null, null, "ldep", "lrate"]);   /* a kit: ROLE per drum */
    assert.equal(describeKnob(2, { mode: MODE_DRUM, perf: true, spice: 40, spiceOk: true }).name, "SHIZ");
    assert.equal(describeKnob(0, { mode: MODE_NOTES, perf: true, drumType: true, trole: 1 }).value, "SNARE");
});

test("TUNE shows how far it has moved this touch: scale steps, whole octaves named", async () => {
    const { movedText } = await import("../src/lib/knobview.mjs");
    assert.equal(movedText(0), "0");
    assert.equal(movedText(3), "+3");
    assert.equal(movedText(-1), "-1");
    assert.equal(movedText(7), "+1 OCT");
    assert.equal(movedText(-9), "-1 OCT -2");
    assert.equal(movedText(5, 5), "+1 OCT");             /* a pentatonic octave */
});

test("Session view: knobs EVOL+ / SHIZ+ / HUM+ / STUTTER's rate (Shift: which tracks), 5-8 free", () => {
    const roles = (shift) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => knobRole(i, { held: false, mode: MODE_NOTES, session: true, shift }));
    assert.deepEqual(roles(false), ["gevo", "gshz", "ghum", "gstu", null, null, null, null]);
    assert.deepEqual(roles(true), ["gevo", "gshz", "ghum", "gsts", null, null, null, null]);
    assert.equal(describeKnob(0, { mode: MODE_NOTES, session: true, gEvol: 30 }).value, "+30%");
    assert.equal(describeKnob(3, { mode: MODE_NOTES, session: true, stutter: "1/16" }).value, "1/16");
});
