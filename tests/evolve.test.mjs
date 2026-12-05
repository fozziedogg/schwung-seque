import { test } from "node:test";
import assert from "node:assert/strict";
import { makeEvolution, evolveLine, newRun, driftRun, changedSteps, stageOf } from "../src/lib/evolve.mjs";
import { playedStep } from "../src/lib/mutate.mjs";
import { createTrack } from "../src/lib/model.mjs";

/* A C major line over 16 steps: C D E F G A B C C D E F G A B C (step 0 = C4). */
const LINE = [60, 62, 64, 65, 67, 69, 71, 72, 60, 62, 64, 65, 67, 69, 71, 72];
const track = () => { const tr = createTrack(); LINE.forEach((n, i) => { tr.steps[i] = [n]; }); return tr; };
const seeded = (seed) => { let x = seed; return () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648); };
const evo = (tr, amount, run, v = 0) => makeEvolution(tr.steps, tr.evo, 0, 16, run, v, amount);

test("stages: musical low, radical high", () => {
    assert.deepEqual([0, 1, 25, 26, 50, 51, 75, 76, 100].map(stageOf), [0, 1, 1, 2, 2, 3, 3, 4, 4]);
});

test("gentle (1-25): only weak-beat, non-root notes, to a nearby chord tone; first note, downbeats, roots fixed", () => {
    for (let s = 1; s < 40; s++) {
        const tr = track(), m = evo(tr, 25, newRun(seeded(s)));
        for (const i of changedSteps(m)) {
            assert.ok(i % 4 !== 0, "not a downbeat / the first note: " + i);
            assert.ok(LINE[i] % 12 !== 0, "not a root note");
            assert.ok(Math.abs(m.deg[i]) <= 2 && !m.oct[i] && m.src[i] < 0);
            const out = playedStep(tr, i, 0, 0, m).notes[0] % 12;
            assert.ok([0, 4, 7].includes(out), "lands on a chord tone: " + out);
        }
    }
});

test("higher = more steps and further; wild can move anything", () => {
    const tot = { 10: 0, 50: 0, 100: 0 };
    let movedFirst = false;
    for (let s = 1; s < 60; s++) {
        const run = newRun(seeded(s));
        for (const a of [10, 50, 100]) tot[a] += changedSteps(evo(track(), a, run)).length;
        const w = evo(track(), 100, run);
        if (w.deg[0] || w.oct[0]) movedFirst = true;
        for (const i of changedSteps(evo(track(), 50, run))) assert.ok(i % 4 !== 0, "develop: downbeats fixed");
    }
    assert.ok(tot[10] < tot[50] && tot[50] < tot[100], JSON.stringify(tot));
    assert.ok(movedFirst, "wild: even the first note");
});

test("one run: up then down goes the same way; a new run is fresh; locked steps never; DRIFT re-rolls", () => {
    const run = newRun(seeded(7)), tr = track();
    assert.deepEqual(evo(tr, 40, run), evo(tr, 40, run), "same run, same knob = same layer");
    const a = JSON.stringify(evo(tr, 60, run)), b = JSON.stringify(evo(tr, 60, newRun(seeded(8))));
    assert.notEqual(a, b, "a fresh run");
    tr.evo.fill(0);
    assert.deepEqual(changedSteps(evo(tr, 100, run)), [], "all locked: nothing");
    tr.evo.fill(100);
    const m = evo(tr, 60, run), before = JSON.stringify(m);
    assert.deepEqual(driftRun(run, changedSteps(m), 0, seeded(1)), [], "DRIFT 0: holds");
    const moved = driftRun(run, changedSteps(m), 1, seeded(2));
    assert.ok(moved.length > 0);
    assert.notEqual(JSON.stringify(evo(tr, 60, run)), before, "re-rolled");
});

test("Gen's line evolves the same way (rests stay rests)", () => {
    const line = [60, -1, 64, 65, -1, 69, 71, 72];
    const out = evolveLine(line, newRun(seeded(3)), 100, 0, 0);
    assert.equal(out.length, 8);
    assert.equal(out[1], -1); assert.equal(out[4], -1);
    assert.deepEqual(evolveLine(line, newRun(), 0), line);
});
