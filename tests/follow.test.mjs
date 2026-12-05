import { test } from "node:test";
import assert from "node:assert/strict";
import { chordRootDegree, rangeLabel, stepRange, rangeFromOld } from "../src/lib/follow.mjs";

test("a step's chord root as a scale degree: single notes, triads, inversions, spread; rests", () => {
    const C = [0, 0];                                     /* C major */
    assert.equal(chordRootDegree([60], ...C), 0);
    assert.equal(chordRootDegree([65], ...C), 3, "F = IV");
    assert.equal(chordRootDegree([65, 69, 72], ...C), 3, "F major");
    assert.equal(chordRootDegree([69, 72, 77], ...C), 3, "F major, 1st inversion");
    assert.equal(chordRootDegree([55, 71, 74], ...C), 4, "G major, spread");
    assert.equal(chordRootDegree([62, 65, 69, 72], ...C), 1, "Dm7");
    assert.equal(chordRootDegree([], ...C), -1, "a rest");
    assert.equal(chordRootDegree([61], ...C), -1, "off the scale");
    assert.equal(chordRootDegree([57, 60, 64], 9, 1), 0, "A minor in A minor: i");
});

test("RNGE: +- semitones round the track's notes, 1 note to 3 octaves; old saves move over", () => {
    assert.equal(stepRange(0, 1), 1);
    assert.equal(stepRange(1, -1), 0);
    assert.equal(stepRange(35, 5), 36, "+-3 octaves at most");
    assert.deepEqual([0, 1, 5, 12, 17, 36].map(rangeLabel), ["OFF", "+-1", "+-5", "+-1 OCT", "+-1 OCT +5", "+-3 OCT"]);
    assert.deepEqual([0, 1, 2, 3, 4, 5].map(rangeFromOld), [0, 6, 9, 12, 18, 24]);
});

test("SHIFT follows the chord exactly: each root in scale steps from home (the key's root nearest the first chord), octaves and all", async () => {
    const { chordSteps, tonicNear, stepsFrom, CHORD_REST } = await import("../src/lib/follow.mjs");
    assert.equal(tonicNear(65, 0), 60, "F4: C4 is nearer"); assert.equal(tonicNear(67, 0), 72, "G4: C5 is nearer");
    assert.equal(stepsFrom(60, 53, 0), -4, "F3 = 4 scale steps below C4");
    assert.equal(stepsFrom(60, 65, 0), 3, "F4 = 3 above");
    assert.equal(stepsFrom(60, 72, 0), 7, "an octave = 7");
    /* a falling progression: C4, B3, A3, G3, F3: the follower falls with it, no jump at IV */
    const steps = Array.from({ length: 64 }, () => []);
    [[60, 64, 67], [59, 62, 65], [57, 60, 64], [55, 59, 62], [53, 57, 60]].forEach((c, k) => { steps[k * 4] = c; });
    const d = chordSteps(steps, 0, 20, 0, 0);
    assert.deepEqual([0, 4, 8, 12, 16].map((i) => d[i]), [0, -1, -2, -3, -4]);
    assert.equal(d[1], CHORD_REST, "a rest");
});
