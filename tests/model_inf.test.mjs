import { test } from "node:test";
import assert from "node:assert/strict";
import { LENGTHS, LEN_INF, stepLength, lengthBeats, lengthLabel } from "../src/lib/model.mjs";
import { spiceAt } from "../src/lib/spice.mjs";

test("LEN = INF: one detent past the longest, only where asked (Notes / Chords); back down again; SPICE leaves it", () => {
    const max = LENGTHS[LENGTHS.length - 1];
    assert.equal(stepLength(max, 1, true), LEN_INF);
    assert.equal(stepLength(max, 1), max, "other modes: no INF");
    assert.equal(stepLength(LEN_INF, -1, true), max);
    assert.equal(stepLength(LEN_INF, 5, true), LEN_INF);
    assert.equal(lengthBeats(LEN_INF), "INF"); assert.equal(lengthLabel(LEN_INF), "INF");
    const tr = { spice: 100, spiceSeed: 7, start: 0, length: 16, speed: 4, steps: Array.from({ length: 16 }, () => [60]) };
    for (let i = 0; i < 16; i++) assert.equal(spiceAt(tr, i, [60], { vel: 100, len: LEN_INF, nud: 0, cond: 0, prob: 100, rat: 1, rvel: 0 }).len, LEN_INF);
});
