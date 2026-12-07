import { test } from "node:test";
import assert from "node:assert/strict";
import { createTracks } from "../src/lib/model.mjs";
import { arpNote, arpEvents, euclidEvents, euclidCycle, genEvents, genCycle, eventsToSteps } from "../src/lib/commit.mjs";
import { eucDefaults } from "../src/lib/euclid.mjs";

test("arp notes match arp.c (the same table as tests/c/test_arp.c)", () => {
    const run = (p, range, n) => Array.from({ length: n }, (_, j) => arpNote([64, 60, 67], p, range, 0, 1, 0, 0, j, () => 0));
    assert.deepEqual(run(0, 1, 6), [60, 64, 67, 60, 64, 67]);        /* UP */
    assert.deepEqual(run(1, 1, 3), [67, 64, 60]);                     /* DOWN */
    assert.deepEqual(run(2, 1, 6), [60, 64, 67, 64, 60, 64]);         /* UP-DOWN */
    assert.deepEqual(run(4, 2, 6), [60, 79, 64, 76, 67, 72]);         /* CONVERGE */
    assert.deepEqual(run(5, 2, 6), [72, 67, 76, 64, 79, 60]);         /* DIVERGE */
    assert.deepEqual(run(6, 1, 4), [60, 67, 64, 67]);                 /* PINKY */
    assert.deepEqual(run(7, 1, 4), [60, 64, 60, 67]);                 /* THUMB */
    assert.deepEqual(run(8, 1, 4), [64, 60, 67, 64]);                 /* PLAYED */
    /* distance: +2 scale steps a cycle, 3 cycles (C major) */
    const d = Array.from({ length: 12 }, (_, j) => arpNote([60, 64, 67], 0, 1, 2, 3, 0, 0, j, () => 0));
    assert.deepEqual(d, [60, 64, 67, 64, 67, 71, 67, 71, 74, 60, 64, 67]);
});

test("Arp capture: a 1-beat C E G step at 1/16 arp = C E G C on steps 1-4", () => {
    const tr = createTracks()[0];
    tr.steps[0] = [60, 64, 67]; tr.len[0] = 8;
    const { steps, length } = eventsToSteps(arpEvents(tr, 0, 0), 6);
    assert.equal(length, 16);
    assert.deepEqual([0, 1, 2, 3].map((k) => steps.get(k).notes[0]), [60, 64, 67, 60]);
    assert.equal(steps.get(0).len, 1, "50% gate of a 1/16 = 1/32");
    assert.equal(steps.size, 4);
});

test("Euclid capture: both voices cycling over the loop; BOOL applied; chords where both hit", () => {
    const e = eucDefaults();
    e.v[0] = { ...e.v[0], hits: 2, steps: 4, notes: [36] };
    e.v[1] = { ...e.v[1], hits: 1, steps: 3, notes: [60] };
    const { steps } = eventsToSteps(euclidEvents(e, (v) => v.notes, 16 * 6), 6);
    assert.deepEqual(steps.get(0).notes, [36, 60], "both on step 1: a chord");
    assert.deepEqual(steps.get(2).notes, [36]);
    assert.deepEqual(steps.get(3).notes, [60]);
    assert.deepEqual(steps.get(12).notes, [36, 60], "they line up again on step 13");
    assert.equal([...steps.keys()].filter((k) => k >= 16).length, 0, "nothing past the loop");
    e.op = 4;                                             /* A FIRST */
    assert.deepEqual(eventsToSteps(euclidEvents(e, (v) => v.notes, 16 * 6), 6).steps.get(0).notes, [36]);
});

test("Euclid ACC capture: only A's notes, accented where B hits too", () => {
    const e = eucDefaults();
    e.v[0] = { ...e.v[0], hits: 2, steps: 4, notes: [36], vel: 90 };
    e.v[1] = { ...e.v[1], hits: 1, steps: 3, notes: [60] };
    e.op = 6;                                             /* ACC */
    const { steps } = eventsToSteps(euclidEvents(e, (v) => v.notes, 16 * 6, 25), 6);
    assert.deepEqual(steps.get(0).notes, [36]);
    assert.equal(steps.get(0).vel, 115, "B hits too: accented");
    assert.equal(steps.get(2).vel, 90);
    assert.ok(!steps.has(3), "B alone: nothing");
});

test("Gen capture: the line repeats over the loop, muted notes left out; triplets keep their timing as nudge", () => {
    const g = { rate: 4, steps: 5, vel: 90, len: 2, mute: [2] };
    const { steps } = eventsToSteps(genEvents(g, [60, -1, 64, 67, 69], 16 * 6), 6);
    assert.deepEqual([...steps.keys()], [0, 3, 4, 5, 8, 9, 10, 13, 14, 15], "5-step line 3 times + 1 over 16");
    const t = eventsToSteps(genEvents({ ...g, rate: 3, mute: [], steps: 3 }, [60, 62, 64], 12), 6);   /* 1/16T on a 1/16 grid */
    assert.deepEqual([...t.steps.values()].map((s) => [s.notes, s.nud]), [[[60], 0], [[62, 64], -8]], "two triplets on one 1/16: a chord");
});

test("the length a mode was using: Euclid's full cycle, Gen's line", () => {
    const e = eucDefaults();
    e.v[0] = { ...e.v[0], hits: 2, steps: 4 };
    e.v[1] = { ...e.v[1], hits: 1, steps: 3 };
    assert.equal(euclidCycle(e) / 6, 12, "4 against 3: 12 sixteenths");
    e.v[1].hits = 0;
    assert.equal(euclidCycle(e) / 6, 4, "B silent: A's cycle");
    e.v[1] = { ...e.v[1], hits: 1, steps: 5, rate: 6 };   /* 1/8 */
    assert.equal(euclidCycle(e) / 6, 20, "4 sixteenths against 5 eighths");
    assert.equal(genCycle({ rate: 4, steps: 5 }) / 6, 5);
    const { length } = eventsToSteps(genEvents({ rate: 4, steps: 5, vel: 90, len: 2, mute: [] }, [60, 62, 64, 65, 67], 30), 6);
    assert.equal(length, 5);
});

import { euclidEvents as eucEv2, eventsToSteps as e2s2, arpEvents as arpEv2 } from "../src/lib/commit.mjs";
import { eucDefaults as eucDef2 } from "../src/lib/euclid.mjs";
import { createTrack as ct2 } from "../src/lib/model.mjs";
test("Capture with SPICE on: Euclid's flams / rolls / ghosts are written (ratchets carried into the steps); 0 = the hits only", () => {
    const e = eucDef2();
    e.v[0] = { ...e.v[0], hits: 5, steps: 16, notes: [60], vel: 100, len: 1, rate: 4 };
    const plain = eucEv2(e, (v) => v.notes, 384, 0, null).events;
    assert.equal(plain.length, 20);
    assert.deepEqual(eucEv2(e, (v) => v.notes, 384, 0, { amount: 0, seed: 7, focus: 0, t: 0 }).events, plain);
    const hot = eucEv2(e, (v) => v.notes, 384, 0, { amount: 100, seed: 7, focus: 0, t: 0 });
    assert.ok(hot.events.some((x) => x.rat > 1), "rolls");
    const { steps } = e2s2(hot, 6);
    assert.ok([...steps.values()].some((s) => s.rat > 1 && s.rvel), "ratchets in the captured steps");
});
test("Capture of an Arp: the steps as played (EVOL's chords, SPICE's accents) when given", () => {
    const tr = ct2(); tr.steps[0] = [60, 64, 67];
    const asWritten = arpEv2(tr, 0, 0).events.map((x) => x.notes[0]);
    const played = arpEv2(tr, 0, 0, () => ({ notes: [62, 65, 69], vel: 120 })).events;
    assert.notDeepEqual(played.map((x) => x.notes[0]), asWritten);
    assert.ok(played.every((x) => x.vel === 120));
});

test("Arp EVOL: the JS twin of arp_evolve (arp.c) gives the engine's notes exactly (Capture writes what you hear)", async () => {
    const { arpEvolve } = await import("../src/lib/commit.mjs");
    const { SCALES } = await import("../src/lib/scales.mjs");
    const maj = SCALES.findIndex((s) => s.steps.join() === "0,2,4,5,7,9,11");
    const ch = [57, 60, 64, 67], got = [];
    for (let k = 0; k < 48; k++) got.push(arpEvolve(ch[k % 4] + 12 * (Math.floor(k / 4) % 3) - 12, ch, k, 95, 123456789 + 3, 2, maj));
    /* from the engine's arp_evolve (D major, EVOL 95%, seed 123456792) */
    assert.deepEqual(got, [45, 48, 45, 59, 47, 64, 64, 67, 62, 71, 71, 86, 45, 48, 52, 59, 57, 60, 64, 67, 71, 88, 66, 74, 45, 48, 52, 62, 55, 60, 74, 67, 74, 72, 78, 55, 40, 57, 64, 55, 45, 55, 66, 61, 78, 54, 71, 86]);
});

test("Arp EVOL DRIFT: each round a few places take new dice (100%: every place every round; 0: never), as arp_drift_seed", async () => {
    const { arpDriftSeed } = await import("../src/lib/commit.mjs");
    for (let r = 0; r < 20; r++) assert.equal(arpDriftSeed(5, 3, r, 0), 5);
    const changes = (drift) => { let n = 0; for (let k = 0; k < 16; k++) for (let r = 1; r < 40; r++) if (arpDriftSeed(5, k, r, drift) !== arpDriftSeed(5, k, r - 1, drift)) n++; return n; };
    assert.equal(changes(100), 16 * 39);
    assert.ok(changes(50) > 40 && changes(50) < 120, String(changes(50)));
    assert.ok(changes(10) < changes(50));
    let perRound = 0; for (let k = 0; k < 16; k++) if (arpDriftSeed(5, k, 7, 50) !== arpDriftSeed(5, k, 6, 50)) perRound++;
    assert.ok(perRound >= 1 && perRound <= 5, "a few places a round: " + perRound);
});

test("Arp SHIZ: Capture writes the runs as the engine plays them (accents, rests, ratchets), new each round", async () => {
    const { arpEvents, arpShiz } = await import("../src/lib/commit.mjs");
    const { createTracks } = await import("../src/lib/model.mjs");
    const tr = createTracks()[0];
    tr.steps[0] = [60, 64, 67]; tr.len[0] = 128; tr.vel[0] = 90;
    const plain = arpEvents(tr, 0, 0).events;
    assert.ok(plain.every((e) => e.vel === 90));
    const sp = arpEvents(tr, 0, 0, undefined, null, { amount: 90, seed: 7 }).events;
    assert.notDeepEqual(sp, plain);
    assert.ok(sp.some((e) => e.vel > 90) && sp.some((e) => e.vel < 90));
    assert.deepEqual(arpShiz(0, 7, 2, 3, 5, 90), { vel: 90, skip: 0, hits: 1, oct: 0 });
    /* from the engine's arp_shiz (SHIZ 85%, seed 123456789, 8 a round, velocity 96): place 3, rounds 0-11 */
    const got = []; for (let r = 0; r < 12; r++) { const o = arpShiz(85, 123456789, 3, 8, r, 96); got.push(`${o.vel},${o.skip},${o.hits},${o.oct}`); }
    assert.deepEqual(got, ["28,0,2,0","81,1,1,0","75,1,1,0","84,0,1,0","26,0,1,0","85,0,2,0","78,0,2,0","78,0,2,0","75,0,1,0","26,0,1,0","27,0,2,0","81,0,1,0"]);
});

import { arpLatchEvents } from "../src/lib/commit.mjs";
test("a latched arp captured over the whole loop: the pads' notes arpeggiated from its start, TUNE in", () => {
    const tr = createTracks()[0];
    tr.length = 32;                                      /* 2 pages */
    const ev = arpLatchEvents(tr, [60, 64, 67], 90, 0, 0, 0, 32 * 6);
    const { steps, length } = eventsToSteps(ev, 6);
    assert.equal(length, 32);
    assert.equal(steps.size, 32, "a note on every step of both pages, not one round");
    assert.deepEqual([0, 1, 2, 3, 31].map((k) => steps.get(k).notes[0]), [60, 64, 67, 60, 64]);
    assert.equal(steps.get(0).vel, 90);
    const up = eventsToSteps(arpLatchEvents(tr, [60, 64, 67], 90, 1, 0, 0, 32 * 6), 6).steps;
    assert.equal(up.get(0).notes[0], 62, "TUNE +1 scale step: C -> D");
});

import { passToSteps, passToCcLanes } from "../src/lib/commit.mjs";
test("pass capture: logged notes onto their nearest steps with the nudge; a note again on its step = a ratchet; INF kept; early notes of step 1", () => {
    const pps = 6, su = pps * 24;
    const st = passToSteps([
        { u: 0, len: 144, note: 60, vel: 100 },
        { u: 0, len: 144, note: 64, vel: 90 },            /* a chord */
        { u: su + 36, len: 72, note: 62, vel: 80 },       /* step 2, a quarter step late */
        { u: 3 * su, len: 36, note: 67, vel: 100 }, { u: 3 * su, len: 36, note: 67, vel: 90 },   /* a ratchet (logged at its first hit's place) */
        { u: 5 * su, len: -1, note: 48, vel: 70 },        /* INF */
        { u: -12, len: 72, note: 55, vel: 60 },           /* the next pass's step 1, a little early */
    ], pps, 16);
    assert.deepEqual(st.get(0).notes, [55, 60, 64]);
    assert.equal(st.get(0).vel, 60, "the first heard");
    assert.equal(st.get(1).nud, 6);
    assert.equal(st.get(1).len, 1, "72 = 3 pulses = a 32nd");
    assert.equal(st.get(3).rat, 2);
    assert.equal(st.get(5).len, 255);
    assert.equal(st.size, 4);
});
test("pass capture: CCs onto the knobs that send them, the last value a step", () => {
    const lanes = passToCcLanes([{ u: 0, num: 74, ch: -1, val: 10 }, { u: 144, num: 74, ch: -1, val: 20 }, { u: 150, num: 99, ch: -1, val: 5 }, { u: 288, num: 71, ch: 2, val: 7 }],
        [{ num: 71, ch: 2 }, { num: 74, ch: -1 }], 6, 16);
    assert.deepEqual(Object.keys(lanes).sort(), ["cc0", "cc1"]);
    assert.equal(lanes.cc1[0], 10); assert.equal(lanes.cc1[1], 20);
    assert.equal(lanes.cc0[2], 7);
});
