import { test } from "node:test";
import assert from "node:assert/strict";
import { SCALES, padNotes, transposeInScale, findScale, isInScale, isRoot, snapToScale, snapNotes, LAYOUT_4THS, LAYOUT_OCTAVES, LAYOUT_CHROMATIC }
    from "../src/lib/scales.mjs";

const MAJOR = findScale("Major"), MINOR_PENT = findScale("Minor Pentatonic");
const row = (notes, r) => notes.slice(r * 8, r * 8 + 8);

test("scales are well formed", () => {
    for (const s of SCALES) {
        assert.equal(s.steps[0], 0, s.name);
        for (let i = 1; i < s.steps.length; i++) assert.ok(s.steps[i] > s.steps[i - 1] && s.steps[i] < 12, s.name);
    }
});

test("4ths in C Major: right = next degree, up = a fourth", () => {
    const n = padNotes(LAYOUT_4THS, 0, MAJOR, 2);
    assert.deepEqual(row(n, 0), [48, 50, 52, 53, 55, 57, 59, 60]);   /* C2 D E F G A B C3 */
    for (let i = 0; i < 24; i++) assert.equal(n[i + 8] - n[i] >= 5 && n[i + 8] - n[i] <= 6, true);
    assert.equal(n[8], 53);                                          /* F2 above C2 */
});

test("Octaves: each row starts an octave higher", () => {
    const n = padNotes(LAYOUT_OCTAVES, 2, MAJOR, 2);                 /* D Major */
    assert.deepEqual(row(n, 0), [50, 52, 54, 55, 57, 59, 61, 62]);
    assert.equal(n[8], 62); assert.equal(n[24], 86);
});

test("Chromatic: +1 right, +5 up, root on the 4th pad (C3 there at octave 3)", () => {
    const n = padNotes(LAYOUT_CHROMATIC, 0, MAJOR, 3);
    assert.equal(n[3], 60);
    assert.equal(n[1] - n[0], 1);
    assert.equal(n[8] - n[0], 5);
});

test("pentatonic 4ths stay in key; out-of-range notes are -1", () => {
    const n = padNotes(LAYOUT_4THS, 9, MINOR_PENT, 2);               /* A minor pentatonic */
    for (const x of n) assert.ok(isInScale(x, 9, MINOR_PENT));
    assert.equal(n[8] - n[0], 5);                                     /* A -> D */
    const hi = padNotes(LAYOUT_CHROMATIC, 0, MAJOR, 9);
    assert.ok(hi.includes(-1));
});

test("root / scale membership and Move scale names", () => {
    assert.ok(isRoot(62, 2)); assert.ok(!isRoot(61, 2));
    assert.ok(isInScale(66, 2, MAJOR)); assert.ok(!isInScale(65, 2, MAJOR));
    assert.equal(findScale("minor pentatonic"), MINOR_PENT);
    assert.equal(findScale("Nonexistent"), -1);
    assert.equal(findScale(""), -1);
});

test("tune through the scale", () => {
    assert.deepEqual(transposeInScale([60, 64, 67], 0, MAJOR, 1), [62, 65, 69]);   /* C E G -> D F A */
    assert.deepEqual(transposeInScale([60], 0, MAJOR, -1), [59]);
    assert.deepEqual(transposeInScale([61], 0, MAJOR, 1), [62]);                   /* C# snaps up to D */
    assert.deepEqual(transposeInScale([61], 0, MAJOR, -1), [60]);
    assert.equal(transposeInScale([127], 0, MAJOR, 1), null);
});

test("snap to the scale: the nearest note, the lower one on a tie", () => {
    const MINOR = findScale("Minor");
    assert.equal(snapToScale(64, 0, MINOR), 63, "E in C minor: E flat");
    assert.equal(snapToScale(63, 0, MINOR), 63, "in the scale: stays");
    assert.equal(snapToScale(61, 0, MAJOR), 60, "C# between C and D: C");
    assert.equal(snapToScale(66, 0, MINOR_PENT), 65, "F# in C minor pentatonic: F (G is as near: lower)");
    assert.deepEqual(snapNotes([64, 63, 60], 0, MINOR), [60, 63], "merged, sorted");
});
