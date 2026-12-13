import { test } from "node:test";
import assert from "node:assert/strict";
import { LFO_SHAPES, LFO_DESTS, LFO_SYNC_RATES, LFO_FREE_RATES, lfoDefaults, lfoArgs, lfoRateLabel, restoreLfo } from "../src/lib/lfo.mjs";

test("LFO lists match the DSP (lfo.h): 7 shapes, VELO / LEN / TUNE / WOBBLE / DRIFT; rates 1/16..64 bars and 0.1..30 s", () => {
    assert.equal(LFO_SHAPES.length, 7);
    assert.deepEqual(LFO_DESTS, ["VELO", "LEN", "TUNE", "WOBBLE", "DRIFT", "CC"]);
    assert.equal(LFO_SYNC_RATES[0].pulses, 6); assert.equal(LFO_SYNC_RATES.at(-1).pulses, 96 * 64);
    assert.equal(LFO_FREE_RATES[0].ms, 100); assert.equal(LFO_FREE_RATES.at(-1).ms, 30000);
});

test("the command: on shape dest depth sync rate retrig (synced: pulses; free: ms)", () => {
    const l = lfoDefaults();
    assert.deepEqual(lfoArgs(l), [0, 0, 0, 50, 1, 96, 0, 0, 74, -1, 64]);
    assert.equal(lfoRateLabel(l), "1 BAR");
    const f = { ...l, on: 1, sync: 0, frate: 0, depth: -100, dest: 2, shape: 5, retrig: 2, uni: 1 };
    assert.deepEqual(lfoArgs(f), [1, 5, 2, -100, 0, 100, 2, 1, 74, -1, 127]);
    assert.equal(lfoRateLabel(f), ".1S");
    assert.equal(lfoArgs(l, 90).at(-1), 90, "a CC knob's value: the LFO moves from there");
    assert.equal(LFO_FREE_RATES[lfoDefaults().frate].ms, 1000);
});

test("free rates are fine: 0.05 s steps below 1 s, 1 s steps at the slow end", () => {
    const ms = LFO_FREE_RATES.map((r) => r.ms);
    assert.ok(ms.includes(150) && ms.includes(1100) && ms.includes(3250) && ms.includes(29000));
    assert.ok(LFO_FREE_RATES.every((r) => r.label.length <= 5), LFO_FREE_RATES.map((r) => r.label).join(" "));
});

test("restore: saved values back; junk or missing = the defaults", () => {
    const l = { on: 1, shape: 3, dest: 1, depth: -30, sync: 0, srate: 5, frate: 10, retrig: 1, uni: 1, cc: 20, ccch: 14 };
    assert.deepEqual(restoreLfo({ ...l, fms: LFO_FREE_RATES[10].ms, sps: LFO_SYNC_RATES[5].pulses }), l, "saved as ms / pulses");
    assert.equal(LFO_SYNC_RATES[restoreLfo({ ...l, srate: 2 }).srate].label, "1 BAR", "a save before 1/16 and 1/8: its index 2 = 1 bar still");
    assert.equal(LFO_SYNC_RATES[restoreLfo({ ...l, srate: 0 }).srate].label, "1/4", "and its first, 1/4");
    assert.equal(LFO_FREE_RATES[restoreLfo({ ...l, frate: 7 }).frate].ms, 1000, "an older save's index 7 = 1 s");
    assert.deepEqual(restoreLfo(undefined), lfoDefaults());
    assert.deepEqual(restoreLfo({ depth: 500, shape: 99 }), lfoDefaults());
});

test("synced rates reach 1/16 and 1/8; the default is still 1 bar", () => {
    assert.deepEqual(LFO_SYNC_RATES.slice(0, 3).map((r) => [r.label, r.pulses]), [["1/16", 6], ["1/8", 12], ["1/4", 24]]);
    assert.equal(LFO_SYNC_RATES[lfoDefaults().srate].label, "1 BAR");
});
