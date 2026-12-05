import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeRecEvent, encodeRecEvent } from "../src/lib/recev.mjs";

/* The same vector is checked in tests/c/test_plugin.c (recev_a / recev_b). */
const EV = { track: 9, step: 20, nudge: -4, len32: 8, chord: 37, grow: true, note: 64, joins: true, vel: 100 };
const A = 152307720, B = 2474212;

test("recorded events: the layout both sides agree on", () => {
    assert.deepEqual(encodeRecEvent(EV), [A, B]);
    assert.deepEqual(decodeRecEvent(A, B), EV);
});

test("recorded events: round trip at the edges (note 127 doesn't touch the flags)", () => {
    for (const e of [
        { track: 15, step: 63, nudge: 12, len32: 128, chord: 255, grow: false, note: 127, joins: false, vel: 127 },
        { track: 0, step: 0, nudge: -12, len32: 1, chord: 0, grow: true, note: 0, joins: true, vel: 1 },
        { track: 3, step: 7, nudge: 0, len32: 2, chord: 1, grow: false, note: 64, joins: false, vel: 90 },
    ]) {
        const [a, b] = encodeRecEvent(e);
        assert.deepEqual(decodeRecEvent(a, b), e);
    }
});
