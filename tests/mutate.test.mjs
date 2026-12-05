import { test } from "node:test";
import assert from "node:assert/strict";
import { makeMutation, mutateLine, mutationOps, emptyMutation, hasMutation, playedStep, strengthFromHold } from "../src/lib/mutate.mjs";
import { createTracks } from "../src/lib/model.mjs";
import { findScale, isInScale } from "../src/lib/scales.mjs";
import { snapTrack } from "../src/lib/history.mjs";

const MAJOR = findScale("Major");
function sample() {
    const tr = createTracks()[0];
    for (const i of [0, 4, 8, 12]) { tr.steps[i] = [60, 64, 67]; tr.vel[i] = 100; tr.len[i] = 2; }
    return tr;
}

const ROOT = 0;
const played = (tr) => Array.from({ length: 16 }, (_, i) => playedStep(tr, i, ROOT, MAJOR).notes);
function melody() {                                      /* C E G E | D F A F | ... a line, one note per step */
    const tr = createTracks()[0];
    const line = [60, 64, 67, 64, 62, 65, 69, 65, 64, 67, 71, 67, 65, 69, 72, 69];
    line.forEach((n, i) => { if (i % 3 !== 2) tr.steps[i] = [n]; });   /* with some rests */
    return tr;
}

test("Mutate is a live layer, pitch only: steps never edited, rests stay rests, notes stay in the scale", () => {
    for (let seed = 1; seed < 60; seed++) for (const level of [1, 5, 11, 16]) {
        const tr = melody();
        const before = snapTrack(tr);
        tr.mut = makeMutation(tr, 0, 16, seed, level, ROOT, MAJOR);
        assert.deepEqual(snapTrack(tr), before, "steps untouched");
        played(tr).forEach((ns, i) => {
            assert.equal(ns.length > 0, tr.steps[i].length > 0, "rhythm untouched: seed " + seed + " level " + level + " step " + i);
            ns.forEach((n) => assert.ok(isInScale(n, ROOT, MAJOR)));
        });
        assert.deepEqual(playedStep(tr, 4, ROOT, MAJOR).len, tr.len[4], "lengths are Spice's");
    }
});

test("cumulative: MUT n is MUT n-1 plus one more operation; 0 = as written", () => {
    const tr = melody();
    assert.ok(!hasMutation(makeMutation(tr, 0, 16, 7, 0, ROOT, MAJOR)));
    const ops = mutationOps(tr, 0, 16, 7, ROOT, MAJOR);
    assert.equal(ops.length, 16);
    for (let level = 1; level <= 16; level++) {
        const m = emptyMutation();
        for (let k = 0; k < level; k++) ops[k](m);
        assert.deepEqual(makeMutation(tr, 0, 16, 7, level, ROOT, MAJOR).src, m.src, "level " + level);
    }
});

test("related at low MUT (the first note and the downbeats stay; small moves), wild at high", () => {
    let low = 0, high = 0, n = 0;
    for (let seed = 1; seed < 80; seed++) {
        const tr = melody(), orig = played(tr);
        tr.mut = makeMutation(tr, 0, 16, seed, 4, ROOT, MAJOR);
        const p4 = played(tr);
        assert.deepEqual(p4[0], orig[0], "the anchor stays");
        for (const i of [4, 8, 12]) if (orig[i].length) assert.deepEqual(p4[i], orig[i], "downbeats stay: seed " + seed);
        tr.mut = makeMutation(tr, 0, 16, seed, 16, ROOT, MAJOR);
        const p16 = played(tr);
        for (let i = 0; i < 16; i++) if (orig[i].length) {
            low += Math.abs(p4[i][0] - orig[i][0]); high += Math.abs(p16[i][0] - orig[i][0]); n++;
        }
    }
    assert.ok(low / n < 2.5, "subtle: " + low / n);
    assert.ok(high / n > 2 * (low / n), "wild goes much further: " + high / n + " vs " + low / n);
});

test("playedStep applies the layer: another step's notes, scale steps, octaves, a stacked note", () => {
    const tr = sample();
    tr.mut = emptyMutation();
    tr.steps[8] = [62];
    tr.mut.src[0] = 8; tr.mut.deg[4] = 1; tr.mut.oct[12] = 1; tr.mut.add[8] = 2;
    assert.deepEqual(playedStep(tr, 0, 0, MAJOR).notes, [62]);
    assert.deepEqual(playedStep(tr, 4, 0, MAJOR).notes, [62, 65, 69]);
    assert.deepEqual(playedStep(tr, 8, 0, MAJOR).notes, [62, 65]);
    assert.deepEqual(playedStep(tr, 12, 0, MAJOR).notes, [72, 76, 79]);
    assert.deepEqual(playedStep(tr, 2, 0, MAJOR).notes, [], "a rest stays a rest");
});


test("mutateLine (Gen): MUT 0 = the line; rests stay rests; in the scale; cumulative and repeatable", () => {
    const line = [48, -1, 52, 55, -1, 57, 60, -1, 59, 55, -1, 52, 50, -1, 48, 47];
    assert.deepEqual(mutateLine(line, 5, 0), line);
    const major = findScale("Major");
    let changed = 0;
    for (let lvl = 1; lvl <= 16; lvl++) {
        const m = mutateLine(line, 5, lvl, 0, major);
        assert.deepEqual(m, mutateLine(line, 5, lvl, 0, major), "same every time");
        m.forEach((n, i) => { assert.equal(n < 0, line[i] < 0); if (n >= 0) assert.ok(isInScale(n, 0, major), n + " in C major"); });
        if (m.join() !== line.join()) changed++;
    }
    assert.ok(changed >= 12, "most levels change something: " + changed);
});

import { MODE_ARP } from "../src/lib/knobview.mjs";
import { makeEvolution, seededRun } from "../src/lib/evolve.mjs";
test("Arp: its steps as written under SHIZ (SHIZ plays inside the runs, in the engine: arp_shiz)", () => {
    const tr = createTracks()[0];
    tr.mode = MODE_ARP;
    for (let i = 0; i < 16; i += 4) tr.steps[i] = [60, 64, 67];
    tr.mut = makeEvolution(tr.steps, tr.evo, 0, 16, seededRun(5), 0, 100, 0, 0);
    const bent = [0, 4, 8, 12].filter((i) => playedStep(tr, i, 0, 0).notes.join() !== "60,64,67").length;
    assert.ok(bent > 0, "some chords bent");
    tr.mut = null; tr.spice = 100; tr.spiceSeed = 3;
    for (let i = 0; i < 16; i++) {
        const p = playedStep(tr, i, 0, 0);
        assert.equal(p.len, tr.len[i]); assert.equal(p.rat, tr.rat[i]); assert.equal(p.nud, tr.nud[i]);
        assert.equal(p.notes.length, tr.steps[i].length, "no notes added or dropped");
    }
    assert.equal(playedStep(tr, 0, 0, 0).vel, tr.vel[0], "no step accents: the engine accents inside the run");
});
