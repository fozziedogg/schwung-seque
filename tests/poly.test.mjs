import { test } from "node:test";
import assert from "node:assert/strict";
import { polyDefaults, polyFires, polyCycleTicks, polyCycle, polyEvents, polyLoopPulses } from "../src/lib/poly.mjs";

test("defaults (user 2026-12-05): rhythm 1 /4 on A only, rhythm 2 /5 on B only, 3 and 4 off", () => {
    const p = polyDefaults();
    assert.deepEqual(p.div.slice(0, 2), [4, 5]);
    assert.deepEqual(p.route, [1, 2, 0, 0]);
});

test("rhythms OR'd per sequencer: ÷1 S1, ÷2 S2, ÷3 S1, ÷5 S2", () => {
    const p = polyDefaults();
    p.div = [1, 2, 3, 5]; p.route = [1, 2, 1, 2];
    assert.deepEqual([0, 1, 2, 3, 4, 5].map((t) => polyFires(p, t)), [3, 1, 3, 1, 3, 3]);
    p.route = [0, 0, 0, 0];
    assert.equal(polyFires(p, 0), 0);
});

test("each fire plays the sequencer's current step and moves it on; muted steps still count", () => {
    const p = polyDefaults();
    p.div = [2, 3, 1, 1]; p.route = [1, 2, 0, 0];
    p.mute = [[1], []];
    const ev = polyEvents(p, (s, k) => [s * 100 + k], 6 * 12 * 6).events;   /* 6 ticks at 1/16 = 6 pulses each */
    const s1 = ev.filter((e) => e.notes[0] < 100).map((e) => [e.p / 6, e.notes[0]]);
    const s2 = ev.filter((e) => e.notes[0] >= 100).map((e) => [e.p / 6, e.notes[0]]);
    assert.deepEqual(s1.slice(0, 3), [[0, 0], [4, 2], [6, 3]], "÷2: steps 0, (1 muted at tick 2), 2, 3");
    assert.deepEqual(s2.slice(0, 3), [[0, 100], [3, 101], [6, 102]], "÷3");
});

test("the cycle: rhythms and both positions back in line", () => {
    const p = polyDefaults();
    p.div = [1, 1, 1, 1]; p.route = [1, 0, 0, 0];
    assert.equal(polyCycleTicks(p), 4, "÷1 on S1: 4 steps");
    p.div = [3, 1, 1, 1];
    assert.equal(polyCycleTicks(p), 12, "÷3: 4 moves = 12 ticks");
    p.div = [2, 3, 1, 1]; p.route = [1, 2, 0, 0];
    assert.equal(polyCycleTicks(p), 24, "per 6 ticks S1 moves 3 (back in step after 24), S2 moves 2 (after 12)");
    assert.equal(polyCycle(p), 24 * 6, "in pulses at 1/16");
});

test("capture length: the full cycle when it fits; otherwise the best-repeating whole-beat length within the limit", () => {
    const notesOf = (s, k) => [60 + s * 12 + k];
    const p = polyDefaults();
    p.div = [2, 3, 1, 1]; p.route = [1, 2, 0, 0];
    assert.equal(polyLoopPulses(p, notesOf, 64 * 6, 6), polyCycle(p), "24 ticks: fits, the whole cycle");
    p.div = [7, 11, 13, 16]; p.route = [1, 2, 1, 2];     /* a cycle far longer than 4 pages */
    assert.ok(polyCycle(p) > 64 * 6);
    const L = polyLoopPulses(p, notesOf, 64 * 6, 6);
    assert.ok(L <= 64 * 6 && L % 24 === 0, "whole beats within 4 pages: " + L);
    /* it repeats better than a plain 4 pages would */
    const ev = polyEvents(p, notesOf, 4 * 64 * 6).events;
    const at = new Map(); for (const e of ev) at.set(e.p, (at.get(e.p) || "") + e.notes.join(","));
    const score = (len) => { let m = 0, n = 0; for (const [q, v] of at) if (q < len) { n++; if (at.get(q + len) === v) m++; } return m / n; };
    assert.ok(score(L) >= score(64 * 6), score(L) + " vs " + score(64 * 6));
});

import { polyEvolved } from "../src/lib/poly.mjs";
import { seededRun } from "../src/lib/evolve.mjs";
test("EVOL on GEARS: the 8 notes bend as one line; 0 = as written", () => {
    const notes = [[60, 64, 67, 71], [48, 52, 55, 59]];
    assert.deepEqual(polyEvolved(notes, seededRun(9), 0, 0, 0), notes);
    let moved = 0;
    for (let s = 1; s <= 10; s++) { const e = polyEvolved(notes, seededRun(s), 100, 0, 0); if (JSON.stringify(e) !== JSON.stringify(notes)) moved++; }
    assert.ok(moved > 5, moved + " of 10 runs bent");
});
