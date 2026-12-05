import { test } from "node:test";
import assert from "node:assert/strict";
import { REPEAT_RATES, REPEAT_DEFAULTS, keyOf, keyTranspose, createKeyHold, moveSendsClock } from "../src/lib/perform.mjs";

test("repeat rates: defaults 1/8 1/16 1/16T 1/32", () => {
    assert.deepEqual(REPEAT_DEFAULTS.map((i) => REPEAT_RATES[i].label), ["1/8", "1/16", "1/16T", "1/32"]);
});

test("keyboard: row 3 from the top (pads 8-15), scale degrees from the root (in scale)", () => {
    assert.deepEqual([8, 9, 10, 11, 12, 13, 14, 15].map(keyOf), [0, 1, 2, 3, 4, 5, 6, 7]);
    assert.deepEqual([0, 7, 16, 24].map(keyOf), [null, null, null, null]);
});

test("the first key (the root) = no change; an octave = a whole scale", () => {
    assert.equal(keyTranspose(keyOf(8), 0), 0);
    assert.equal(keyTranspose(keyOf(12), 0), 4, "the 5th key = 4 scale steps (a fifth in major)");
    assert.equal(keyTranspose(keyOf(8), 1), 7);
    assert.equal(keyTranspose(keyOf(12), -1), -3);
    assert.equal(keyTranspose(keyOf(8), 1, 5), 5, "pentatonic: 5 notes an octave");
});

test("held keys: the latest counts, letting go falls back", () => {
    const h = createKeyHold();
    assert.equal(h.current, null);
    h.press(3); h.press(7);
    assert.equal(h.current, 7);
    h.release(7);
    assert.equal(h.current, 3);
    h.press(7); h.release(3);
    assert.equal(h.current, 7);
    h.clear();
    assert.equal(h.current, null);
});

test("Move's clock setting from Settings.json", () => {
    assert.equal(moveSendsClock('{"a":1,"midiClockMode": "output"}'), true);
    assert.equal(moveSendsClock('{"midiClockMode":"off"}'), false);
    assert.equal(moveSendsClock('{"midiClockMode":"input"}'), false);
    assert.equal(moveSendsClock('{"other":1}'), null);
    assert.equal(moveSendsClock(null), null);
});

test("Session view: row 3 is the song's keyboard (8 keys), STUTTER's pad sits under knob 4", async () => {
    const { sessionKeyOf, STUTTER_PAD, STUTTER_RATES, STUTTER_DEFAULT } = await import("../src/lib/perform.mjs");
    assert.deepEqual([15, 16, 23, 24].map(sessionKeyOf), [null, 0, 7, null]);
    assert.equal(STUTTER_PAD, 24 + 3);
    assert.equal(STUTTER_RATES[STUTTER_DEFAULT].label, "1/16");
    assert.ok(STUTTER_RATES.every((r) => r.pulses > 0));
});
