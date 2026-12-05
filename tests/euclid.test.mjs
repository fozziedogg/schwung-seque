import { test } from "node:test";
import assert from "node:assert/strict";
import { euclid, rotate, voicePattern, BOOLS, eucDefaults } from "../src/lib/euclid.mjs";

const str = (p) => p.map((x) => (x ? "x" : ".")).join("");

test("Euclidean rhythms match the known patterns (up to rotation, starting on a hit)", () => {
    assert.equal(str(euclid(3, 8)), "x..x..x.");
    assert.equal(str(euclid(4, 16)), "x...x...x...x...");
    assert.equal(str(euclid(5, 8)), "x.xx.xx.");
    assert.equal(str(euclid(5, 16)), "x..x..x..x..x...");
    assert.equal(str(euclid(7, 16)), "x..x.x.x..x.x.x.");
    assert.equal(euclid(5, 16).filter(Boolean).length, 5);
    assert.equal(str(euclid(0, 4)), "....");
    assert.equal(str(euclid(9, 4)), "xxxx", "more hits than steps: all");
    for (let n = 1; n <= 16; n++) for (let k = 0; k <= n; k++) {
        const p = euclid(k, n);
        assert.equal(p.filter(Boolean).length, k);
        if (k) assert.ok(p[0], "starts on a hit");
    }
});

test("a voice's pattern: E(hits, steps) rotated right", () => {
    const s = (p) => p.map((x) => (x ? "x" : ".")).join("");
    assert.equal(s(rotate(euclid(3, 8), 1)), ".x..x..x");
    assert.equal(s(voicePattern({ hits: 3, steps: 8, rot: 1 })), ".x..x..x");
    assert.equal(s(voicePattern({ hits: 0, steps: 5, rot: 0 })), ".....");
});

test("the booleans, in the DSP's order; two voices by default, B off", () => {
    assert.deepEqual(BOOLS, ["OR", "XOR", "AND", "SUB", "A FIRST", "B FIRST", "ACC"]);
    const e = eucDefaults();
    assert.equal(e.op, 0);
    assert.equal(e.v.length, 2);
    assert.equal(e.v[0].hits, 4); assert.equal(e.v[1].hits, 0);
    e.v[0].hits = 7;
    assert.equal(eucDefaults().v[0].hits, 4, "fresh copies");
});

import { euclidEvents } from "../src/lib/commit.mjs";
import { eucDefaults as eucDefaults2, PLAY_MODES } from "../src/lib/euclid.mjs";
test("PLAY: PULSE plays all the voice's notes each hit; UP steps one note a hit, running on past the loop", () => {
    const e = eucDefaults2();
    e.v[0] = { ...e.v[0], hits: 5, steps: 8, notes: [64, 60, 67] };
    const notesOf = (pulses) => euclidEvents(e, (v) => v.notes, pulses).events.map((x) => x.notes.join("+"));
    assert.equal(PLAY_MODES[0], "PULSE");
    assert.ok(notesOf(48).every((n) => n === "64+60+67"));
    e.v[0].play = PLAY_MODES.indexOf("UP");
    const ev = notesOf(96);                              /* two loops: 10 hits over 3 notes */
    assert.deepEqual(ev, ["60", "64", "67", "60", "64", "67", "60", "64", "67", "60"]);
    e.v[0].play = PLAY_MODES.indexOf("PLAYED");
    assert.deepEqual(notesOf(48).slice(0, 3), ["64", "60", "67"]);
});

test("PLAY octaves (Shift + PLAY): an order runs through the notes, then an octave up", () => {
    const e = eucDefaults2();
    e.v[0] = { ...e.v[0], hits: 8, steps: 8, notes: [60, 64], play: PLAY_MODES.indexOf("UP"), oct: 2 };
    const ev = euclidEvents(e, (v) => v.notes, 48).events.map((x) => x.notes.join("+"));
    assert.deepEqual(ev.slice(0, 6), ["60", "64", "72", "76", "60", "64"]);
});
