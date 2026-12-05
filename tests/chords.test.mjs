import { test } from "node:test";
import assert from "node:assert/strict";
import { stackChord, voiceChord, buildChord, chordName } from "../src/lib/chords.mjs";
import { findScale } from "../src/lib/scales.mjs";

const MAJOR = findScale("Major"), MINOR = findScale("Minor");

test("diatonic triads, 7ths and 9ths in C major, with names", () => {
    assert.deepEqual(stackChord(60, 0, MAJOR, 0), [60, 64, 67]);
    assert.deepEqual(stackChord(62, 0, MAJOR, 1), [62, 65, 69, 72]);
    assert.deepEqual(stackChord(60, 0, MAJOR, 2), [60, 64, 67, 71, 74]);
    const names = [60, 62, 64, 65, 67, 69, 71].map((n) => chordName(stackChord(n, 0, MAJOR, 0)));
    assert.deepEqual(names, ["C", "Dm", "Em", "F", "G", "Am", "Bdim"]);
    const sevenths = [60, 62, 64, 65, 67, 69, 71].map((n) => chordName(stackChord(n, 0, MAJOR, 1)));
    assert.deepEqual(sevenths, ["Cmaj7", "Dm7", "Em7", "Fmaj7", "G7", "Am7", "Bm7b5"]);
    assert.equal(chordName(stackChord(60, 0, MAJOR, 2)), "Cmaj9");
    assert.equal(chordName(stackChord(62, 0, MAJOR, 2)), "Dm9");
    assert.equal(chordName(stackChord(57, 9, MINOR, 0)), "Am");
});

test("inversions and spread", () => {
    const c = [60, 64, 67];
    assert.deepEqual(voiceChord(c, 1, 0), [64, 67, 72]);
    assert.deepEqual(voiceChord(c, 2, 0), [67, 72, 76]);
    assert.deepEqual(voiceChord(c, 3, 0), [60, 64, 67], "wraps");
    assert.deepEqual(voiceChord(c, 0, 1), [60, 67, 76], "open: 2nd note up an octave");
    assert.deepEqual(voiceChord([60, 64, 67, 71], 0, 2), [60, 67, 76, 83], "wide: 2nd and 4th up");
    assert.equal(buildChord(125, 0, MAJOR, 0, 0, 0), null, "out of MIDI range");
});

test("a step's chord shape is found from its notes; SIZE / INV / SPRD rebuild it on its own root", async () => {
    const { chordShape, reshapeChord, buildChord } = await import("../src/lib/chords.mjs");
    const f = buildChord(53, 0, 0, 0, 1, 0);                              /* F triad, 1st inversion */
    assert.deepEqual(chordShape(f, 0, 0), { rootNote: 53, size: 0, inv: 1, spread: 0 });
    assert.deepEqual(reshapeChord(f, 0, 0, "size", 1), buildChord(53, 0, 0, 1, 1, 0), "Fmaj7, still 1st inversion");
    assert.deepEqual(reshapeChord(f, 0, 0, "inv", -1), buildChord(53, 0, 0, 0, 0, 0), "root position");
    assert.deepEqual(reshapeChord(f, 0, 0, "spread", 1), buildChord(53, 0, 0, 0, 1, 1), "open");
    assert.deepEqual(reshapeChord(f, 0, 0, "inv", -5), buildChord(53, 0, 0, 0, 0, 0), "stops at root position");
    assert.equal(reshapeChord(buildChord(53, 0, 0, 0, 0, 0), 0, 0, "inv", -1), null, "already root position");
    assert.deepEqual(chordShape([60, 61], 0, 0).rootNote, 60, "a hand-made chord: its lowest in-scale note");
});
