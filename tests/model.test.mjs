import { test } from "node:test";
import assert from "node:assert/strict";
import { lengthBeats, PROBS, migrateCondition, migrateCondition2, dirIndex, defaultCcSlot, CONDITIONS, nudgeLabel, LENGTHS, lengthLabel, stepLength, createChordCapture, createStepHold, trackColor, trackDim, TRACK_COLORS, createTracks, sessionPadTrack, noteName }
    from "../src/lib/model.mjs";

test("16 distinct track colours with valid dim partners", () => {
    assert.equal(new Set(TRACK_COLORS).size, 16);
    for (let t = 0; t < 16; t++) {
        assert.ok(trackColor(t) >= 1 && trackColor(t) <= 26);
        assert.ok(trackDim(t) >= 65 && trackDim(t) <= 116);
    }
    assert.equal(trackDim(0), 65);   /* Bright Red -> its dim */
});

test("chord capture: overlapping presses form one chord, a fresh press starts another", () => {
    const c = createChordCapture();
    c.press(64); c.press(60); c.press(67);
    c.release(60); c.release(64); c.release(67);
    assert.deepEqual(c.chord, [60, 64, 67]);
    c.press(50); c.release(50);
    assert.deepEqual(c.chord, [50]);
    c.press(50); c.press(55); c.release(50); c.press(58); c.release(55); c.release(58);
    assert.deepEqual(c.chord, [50, 55, 58]);   /* still overlapping, same chord */
});

test("step tap toggles with the last chord", () => {
    const h = createStepHold();
    h.press(3);
    assert.deepEqual(h.release(3, [], [60, 64]), [60, 64]);
    h.press(3);
    assert.deepEqual(h.release(3, [60, 64], [72]), []);
});

test("hold step + pads: first replaces, then add/remove", () => {
    const h = createStepHold();
    h.press(5);
    let n = h.pad(5, [40, 41], 60);
    assert.deepEqual(n, [60]);
    n = h.pad(5, n, 64); assert.deepEqual(n, [60, 64]);
    n = h.pad(5, n, 60); assert.deepEqual(n, [64]);
    assert.equal(h.release(5, n, [1]), null);     /* edited: release changes nothing */
    assert.equal(h.pad(5, n, 70), null);           /* no longer held */
});

test("tracks, session pads, note names", () => {
    const t = createTracks();
    assert.equal(t.length, 16);
    assert.equal(t[0].steps.length, 128, "8 pages");
    assert.equal(t[0].length, 16, "the loop starts as one page");
    assert.equal(sessionPadTrack(8), 0);     /* upper row, left = track 1 */
    assert.equal(sessionPadTrack(15), 7);
    assert.equal(sessionPadTrack(0), 8);     /* lower row, left = track 9 */
    assert.equal(sessionPadTrack(7), 15);
    assert.equal(sessionPadTrack(16), -1);
    assert.equal(noteName(60), "C3");
    assert.equal(noteName(37), "C#1");
});

test("lengths: absolute, in quarter notes; 0.125 then every 1/16 up to 16", () => {
    assert.deepEqual([1, 2, 4, 6, 8, 12, 32, 128].map(lengthLabel), ["0.125", "0.25", "0.5", "0.75", "1", "1.5", "4", "16"]);
    assert.equal(LENGTHS.length, 65);
    for (let k = 2; k < LENGTHS.length; k++) assert.equal(LENGTHS[k] - LENGTHS[k - 1], 2, "1/16 apart");
    assert.equal(stepLength(1, 1), 2);
    assert.equal(stepLength(2, -1), 1);
    assert.equal(stepLength(1, -1), 1);
    assert.equal(stepLength(128, 3), 128);
    assert.equal(stepLength(3, 1), 4, "between two values: the next one");
    assert.equal(stepLength(3, -1), 2);
});
test("a knob edit on a held step stops the release toggling it", () => {
    const h = createStepHold();
    h.press(2); h.knobEdit();
    assert.equal(h.release(2, [60], [72]), null);
    h.knobEdit();                         /* nothing held: no effect */
    h.press(2);
    assert.deepEqual(h.release(2, [60], [72]), []);
});

test("nudge labels: a reduced fraction of the step", () => {
    assert.deepEqual([0, 3, -6, 12, 5, -23, 8].map(nudgeLabel), ["0", "+1/8", "-1/4", "+1/2", "+5/24", "-23/24", "+1/3"]);
});

test("condition list matches the DSP's indexes; old saves migrate", () => {
    assert.equal(CONDITIONS.length, 42);
    assert.deepEqual(CONDITIONS.slice(0, 9), ["ALWAYS", "FILL", "!FILL", "PRE", "!PRE", "1ST", "!1ST", "1:2", "2:2"]);
    assert.equal(CONDITIONS[9], "1:3");
    assert.equal(CONDITIONS[41], "8:8");
    assert.equal(PROBS[0], 1); assert.equal(PROBS[PROBS.length - 1], 100, "clockwise = more likely");
    assert.deepEqual(migrateCondition(11), { cond: 0, prob: 50 });        /* old "50%" */
    assert.deepEqual(migrateCondition(22), { cond: 1, prob: 100 });       /* old FILL: back */
    assert.deepEqual(migrateCondition(24), { cond: 3, prob: 100 });       /* old PRE */
    assert.deepEqual(migrateCondition(29), { cond: 6, prob: 100 });       /* old !1ST */
    assert.deepEqual(migrateCondition(30), { cond: 7, prob: 100 });       /* old 1:2 */
    assert.deepEqual(migrateCondition(64), { cond: 41, prob: 100 });      /* old 8:8 */
    assert.deepEqual(migrateCondition(26), { cond: 0, prob: 100 });       /* old NEI: gone */
    assert.equal(migrateCondition2(0), 0);
    assert.equal(migrateCondition2(1), 3, "list 2's PRE");
    assert.equal(migrateCondition2(39), 41, "list 2's 8:8");
});

test("CC slot defaults (kept for Performance mode)", () => {
    assert.deepEqual(defaultCcSlot(0), { num: 74, ch: -1, min: 0, max: 127, name: "CC74", val: 64 });
    assert.equal(defaultCcSlot(4).num, 7);
});

test("Performance mode's colour (palette 24) is used by no track", () => {
    assert.ok(!TRACK_COLORS.includes(24));
});

test("a long hold never toggles a step; a quick press does", () => {
    const h = createStepHold();
    h.press(3, 1000);
    assert.equal(h.release(3, [60], [72], 1500), null, "held 500 ms: left alone");
    h.press(3, 2000);
    assert.equal(h.release(3, [], [72], 2600), null, "empty step held long: not filled either");
    h.press(3, 3000);
    assert.deepEqual(h.release(3, [60], [72], 3100), [], "quick press: toggles");
});

test("play directions match the DSP: FWD, REV, PING (end steps once), PONG", () => {
    const run = (d, n, len) => Array.from({ length: n }, (_, p) => dirIndex(d, p, len));
    assert.deepEqual(run(0, 6, 4), [0, 1, 2, 3, 0, 1]);
    assert.deepEqual(run(1, 6, 4), [3, 2, 1, 0, 3, 2]);
    assert.deepEqual(run(2, 8, 4), [0, 1, 2, 3, 2, 1, 0, 1]);
    assert.deepEqual(run(3, 8, 4), [3, 2, 1, 0, 1, 2, 3, 2]);
    assert.deepEqual(run(2, 3, 1), [0, 0, 0]);
});

test("lengths read as beats plus a note value", () => {
    assert.deepEqual([1, 2, 4, 6, 8, 10, 12, 22, 32, 128].map(lengthBeats),
        ["1/32", "1/16", "1/8", "3/16", "1", "1 + 1/16", "1 + 1/8", "2 + 3/16", "4", "16"]);
});
