import { test } from "node:test";
import assert from "node:assert/strict";
import { speakable, joinSpoken, createSpeaker } from "../src/lib/speech.mjs";

test("screen text as words: note values, signs, percentages, tracks, notes, units", () => {
    assert.equal(speakable("1/16"), "One sixteenth");
    assert.equal(speakable("1/8T"), "One eighth triplet");
    assert.equal(speakable("1/4"), "A quarter");
    assert.equal(speakable("1 + 1/16"), "1 beat and one sixteenth");
    assert.equal(speakable("2 + 3/16"), "2 beats and three sixteenths");
    assert.equal(speakable("+1/24 STEP"), "Plus one twenty-fourth step");
    assert.equal(speakable("+1/12"), "Plus one twelfth");
    assert.equal(speakable("9TH"), "9th");
    assert.equal(speakable("MOVE'S SCREEN"), "Move's screen");
    assert.equal(speakable("SYNTH B CC 46 CH15"), "Synth B C C 46 channel 15");
    assert.equal(speakable("-12.0 DB"), "Minus 12.0 decibels");
    assert.equal(speakable("PASTED P2 > P3"), "Pasted pattern 2 to pattern 3");
    assert.equal(speakable("EUCLID A + B"), "Euclid A and B");
    assert.equal(speakable("+2"), "Plus 2");
    assert.equal(speakable("-1/4 STEP"), "Minus a quarter step");
    assert.equal(speakable("66%"), "66 percent");
    assert.equal(speakable("+25% TO END"), "Plus 25 percent to end");
    assert.equal(speakable("T3 ARP"), "Track 3 arp");
    assert.equal(speakable("C#3"), "C sharp 3");
    assert.equal(speakable("Bb2"), "B flat 2");
    assert.equal(speakable("3 / 8"), "3 of 8");
    assert.equal(speakable("40 MS"), "40 milliseconds");
    assert.equal(speakable("2 OCT"), "2 octaves");
    assert.equal(speakable("+-1 OCT"), "Plus or minus 1 octave");
    assert.equal(speakable("36-51"), "36 to 51");
    assert.equal(speakable("VELO"), "Velocity");
    assert.equal(speakable("INF"), "Infinite");
    assert.equal(speakable(""), "");
});

test("parts said once: one inside another is left out", () => {
    assert.equal(joinSpoken(["PERFORMANCE", "Performance, track 3"]), "Performance, track 3");
    assert.equal(joinSpoken(["Track 3, arp", "KEY LOCKED +2"]), "Track 3, arp, Key locked plus 2");
});

test("speaker: a change once; what stays on screen isn't said again; the last value of a fast turn; events", () => {
    const said = [];
    const sp = createSpeaker((t) => said.push(t), 150);
    sp.update("ctx", "Track 1, notes"); sp.flush(0);
    sp.update("ctx", "Track 1, notes"); sp.flush(1000);
    assert.deepEqual(said, ["Track 1, notes"]);
    sp.update("knob", "Velocity, 100"); sp.flush(1010);           /* touched: at once */
    sp.update("knob", "Velocity, 101"); sp.flush(1050);           /* turned fast: waits */
    sp.update("knob", "Velocity, 102"); sp.flush(1200);           /* where it stopped */
    assert.deepEqual(said.slice(1), ["Velocity, 100", "Velocity, 102"]);
    sp.event("CAPTURED"); sp.flush(1400);
    assert.equal(said[3], "Captured");
    sp.update("knob", ""); sp.flush(1600);                        /* gone from screen: nothing said */
    assert.equal(said.length, 4);
});
