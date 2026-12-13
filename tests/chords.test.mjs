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

test("colour buttons: in-key extensions, sus and BORROW, with names", async () => {
    const { colourChord } = await import("../src/lib/chords.mjs");
    const names = (cols, root = 0, scale = MAJOR, degs = [60, 62, 64, 65, 67, 69, 71]) => degs.map((r) => colourChord(r, root, scale, 0, cols).name);
    assert.deepEqual(names([]), ["C", "Dm", "Em", "F", "G", "Am", "Bdim"]);
    assert.deepEqual(names(["7"]), ["Cmaj7", "Dm7", "Em7", "Fmaj7", "G7", "Am7", "Bm7b5"], "the key decides the 7th: G7, never Gmaj7");
    assert.deepEqual(names(["BORROW"]), ["C7", "D7", "E7", "Fm", "Gm", "A7", "B7"], "secondary dominants and borrowed minors");
    assert.deepEqual(names(["6", "9"]).slice(0, 2), ["C6/9", "Dm6/9"]);
    assert.equal(colourChord(57 + 7, 9, MINOR, 0, ["BORROW"]).name, "E7", "minor key: V becomes the dominant");
    assert.deepEqual(colourChord(62, 0, MAJOR, 0, ["7"]).ints, [0, 3, 7, 10]);
    assert.deepEqual(colourChord(62, 0, MAJOR, 0, ["BORROW"]).ints, [0, 4, 7, 10], "D7: F# is the one note outside the key");
});

test("colour buttons never clash: b9, b6 and tritone sus are swapped", async () => {
    const { colourChord } = await import("../src/lib/chords.mjs");
    assert.equal(colourChord(64, 0, MAJOR, 0, ["9"]).name, "Em7(11)", "E-F would rub: the 11th instead");
    assert.ok(!colourChord(64, 0, MAJOR, 0, ["9"]).ints.includes(13));
    assert.equal(colourChord(69, 0, MAJOR, 0, ["6"]).name, "Am7", "F over E: the 7th instead");
    assert.equal(colourChord(65, 0, MAJOR, 0, ["SUS4"]).name, "Fsus2", "F-B is a tritone: sus2 instead");
    assert.equal(colourChord(71, 0, MAJOR, 0, ["SUS4"]).name, "Bdim", "no sus on a diminished fifth");
    for (let r = 60; r < 72; r++) for (const cols of [["7"], ["9"], ["6", "9"], ["SUS2", "ADD9"]]) {
        const ints = colourChord(r, 0, MAJOR, 0, cols).ints;
        assert.ok(ints.length <= 5, "room for the bass in the DSP's 6");
        assert.equal(new Set(ints.map((i) => i % 12)).size, ints.length, "no doubled pitch class");
    }
});

test("no colours: the same triads and 7ths as before; a 9th that would clash (b9) gets the 11th", async () => {
    const { padChord } = await import("../src/lib/chords.mjs");
    assert.deepEqual(padChord(60, 0, MAJOR, { size: 2 }), buildChord(60, 0, MAJOR, 2, 0, 0));
    assert.deepEqual(padChord(71, 0, MAJOR, { size: 2 }), [71, 74, 77, 81, 88], "Bm7b5: E, not the C a half step above B");
    for (const r of [48, 62, 71]) for (let size = 0; size < 2; size++) for (let inv = 0; inv <= 2; inv++) for (let sp = 0; sp < 3; sp++)
        assert.deepEqual(padChord(r, 0, MAJOR, { size, inv, spread: sp }), buildChord(r, 0, MAJOR, size, inv, sp));
});

test("voice leading: each chord moves the least from the last, in the row's register", async () => {
    const { padChord, VOICE_LEAD } = await import("../src/lib/chords.mjs");
    let prev = null;
    const out = [60, 69, 65, 67, 60].map((r) => (prev = padChord(r, 0, MAJOR, { inv: VOICE_LEAD, prev, anchor: 60 })));
    assert.deepEqual(out, [[60, 64, 67], [60, 64, 69], [60, 65, 69], [59, 62, 67], [60, 64, 67]], "I vi IV V I, as a pianist plays it");
    assert.deepEqual(padChord(36, 0, MAJOR, { inv: VOICE_LEAD, prev: [36, 40, 43], anchor: 36 })[1] - 36 >= 7, true, "low chords open up");
});

test("BASS: the root below", async () => {
    const { padChord } = await import("../src/lib/chords.mjs");
    assert.deepEqual(padChord(60, 0, MAJOR, { bass: 1 }), [48, 60, 64, 67]);
    assert.deepEqual(padChord(60, 0, MAJOR, { inv: 1, bass: 1 }), [48, 64, 67, 72], "under an inversion: the root, an octave down");
    assert.deepEqual(padChord(60, 0, MAJOR, { bass: 2 }), [36, 60, 64, 67]);
    assert.deepEqual(padChord(60, 0, MAJOR, { bass: 0 }), [60, 64, 67]);
});

test("REGISTER moves a voicing up or down a note at a time", async () => {
    const { shiftVoicing, padVoicing, VOICE_LEAD } = await import("../src/lib/chords.mjs");
    assert.deepEqual(shiftVoicing([60, 64, 67], 1), [64, 67, 72]);
    assert.deepEqual(shiftVoicing([60, 64, 67], -1), [55, 60, 64]);
    assert.deepEqual(shiftVoicing([60, 64, 67], 3), [72, 76, 79], "three notes up: an octave");
    const v = padVoicing(60, 0, MAJOR, { inv: VOICE_LEAD, reg: 1, prev: [60, 64, 67] });
    assert.deepEqual(v.base, [60, 64, 67], "voice leading follows the voicing before REGISTER (no creeping)");
    assert.deepEqual(v.notes, [64, 67, 72]);
});

test("BASS sits in the row's register whatever the voicing: LEAD on or off, the same note", async () => {
    const { padChord, VOICE_LEAD } = await import("../src/lib/chords.mjs");
    const lead = padChord(55, 0, MAJOR, { inv: VOICE_LEAD, prev: [48, 52, 55], bass: 1, anchor: 48 });
    const root = padChord(55, 0, MAJOR, { inv: 0, bass: 1, anchor: 48 });
    assert.equal(lead[0], 43, "G under a voice-led G: G2, not an octave lower");
    assert.equal(root[0], 43);
    assert.ok(lead[0] < lead[1] && root[0] < root[1], "always under the chord");
    assert.equal(padChord(55, 0, MAJOR, { inv: VOICE_LEAD, prev: [48, 52, 55], bass: 2, anchor: 48 })[0], 31);
});
