import { test } from "node:test";
import assert from "node:assert/strict";
import {
    DRUM_LANES, laneNote, padLane, lanePad, laneSet, selectLane, laneHasHits, kitHasContent, lanePattern, accentSteps,
    laneArgs, hitArgs, bakeEuclid, snapKit, applyKit, eucHitAt, eucVelSteps, padTool, padVels, padRolls, ROLL_RATES, DRUM_VELS, nudgeLane,
} from "../src/lib/drum.mjs";
import { createTrack, createTracks } from "../src/lib/model.mjs";
import { MODE_DRUM, MODE_NOTES } from "../src/lib/knobview.mjs";
import { switchGroup } from "../src/lib/seqsets.mjs";
import { createHistory } from "../src/lib/history.mjs";
import { snapshot, restore } from "../src/lib/store.mjs";
import { isEmptyPattern, blankPattern } from "../src/lib/patterns.mjs";

const drumTrack = () => { const tr = createTrack(); switchGroup(tr, "notes", "drum"); tr.mode = MODE_DRUM; return tr; };
const hit = (tr, i, k = tr.drum.sel) => { const s = laneSet(tr, k); s.steps[i] = [laneNote(k)]; };
const DEF = { root: 0, scale: 0, src: 0, bpm10: 1200, clockOut: 0, swing: 50, velocity: 100, length: 1, sel: 0 };

test("pads: the left 4x4 are drums 1-16 as on Move (36 bottom left); the right 4x4 velocity levels and rolls", () => {
    assert.deepEqual(padLane(0), { lane: 0 });
    assert.deepEqual(padLane(3), { lane: 3 });
    assert.equal(padLane(4), null);
    assert.deepEqual(padLane(8), { lane: 4 });
    assert.deepEqual(padLane(27), { lane: 15 });
    for (let k = 0; k < DRUM_LANES; k++) assert.equal(padLane(lanePad(k)).lane, k);
    assert.equal(laneNote(0), 36);
    assert.equal(laneNote(15), 51);
    assert.deepEqual(padTool(4), { vel: 0 }, "quietest bottom left");
    assert.deepEqual(padTool(15), { vel: 7 });
    assert.deepEqual(padTool(20), { roll: 0 }, "row 3: 1/4 ..");
    assert.deepEqual(padTool(31), { roll: 7 }, "top row: triplets, 1/32T top right");
    assert.equal(padTool(0), null);
    const v = padVels(), r = padRolls();
    assert.equal(v[4], 16); assert.equal(v[15], 127); assert.equal(v[0], 0); assert.equal(v[20], 0, "rolls: as struck, then pressure");
    assert.equal(r[20], 24); assert.equal(r[23], 3); assert.equal(r[28], 16); assert.equal(r[31], 2); assert.equal(r[4], 0);
    assert.deepEqual(ROLL_RATES.map((x) => x.label), ["1/4", "1/8", "1/16", "1/32", "1/4T", "1/8T", "1/16T", "1/32T"]);
    assert.ok(DRUM_VELS.every((x, i) => i === 0 || x > DRUM_VELS[i - 1]));
});

test("lanes: the selected one is the live steps; selecting swaps them, nothing is lost", () => {
    const tr = drumTrack();
    hit(tr, 0); hit(tr, 8);                              /* drum 1 */
    assert.ok(selectLane(tr, 2));
    assert.ok(!tr.steps.some((n) => n.length), "drum 3 is empty");
    hit(tr, 4);
    selectLane(tr, 0);
    assert.deepEqual(tr.steps[0], [36]);
    assert.deepEqual(tr.steps[8], [36]);
    assert.deepEqual(laneSet(tr, 2).steps[4], [38]);
    assert.ok(laneHasHits(tr, 2) && !laneHasHits(tr, 5));
    assert.equal(selectLane(tr, 0), false, "already selected");
});

test("out of Drum mode the kit waits (selected lane in sets.drum); back in, it's there", () => {
    const tr = drumTrack();
    hit(tr, 3);
    selectLane(tr, 1); hit(tr, 5);
    switchGroup(tr, "drum", "notes"); tr.mode = MODE_NOTES;
    assert.ok(!tr.steps.some((n) => n.length), "Notes' own steps");
    assert.deepEqual(laneSet(tr, 1).steps[5], [37], "the selected lane, waiting");
    assert.deepEqual(laneSet(tr, 0).steps[3], [36]);
    assert.ok(kitHasContent(tr));
    switchGroup(tr, "notes", "drum"); tr.mode = MODE_DRUM;
    assert.deepEqual(tr.steps[5], [37]);
});

test("Euclid lanes and accents", () => {
    const tr = drumTrack(), l = tr.drum.lanes[0];
    assert.deepEqual(accentSteps(l, tr, 0, 16), [], "no accents");
    [0, 4, 8, 12].forEach((i) => hit(tr, i));
    l.acnt = 2;
    assert.deepEqual(accentSteps(l, tr, 0, 16), [0, 8], "2 of 4 hits");
    l.arot = 1;
    assert.deepEqual(accentSteps(l, tr, 0, 16), [4, 12], "rotated a hit");
    assert.deepEqual(accentSteps(l, tr, 0, 8), [0, 4], "only hits in the loop count: 2 of 2");
    l.hits = 3; l.steps = 8; l.rot = 0; l.acnt = 1; l.arot = 0;
    assert.deepEqual(lanePattern(l), [true, false, false, true, false, false, true, false]);
    assert.deepEqual(accentSteps(l, tr, 0, 16), [0], "Euclid: over its own hits");
    const a = laneArgs(tr, 9, 0);
    assert.deepEqual(a.slice(0, 11), [9, 0, 36, 100, 2, 100, 0, 0, 8, 3, 0], "a new kit: 1/16 hits");
    assert.deepEqual(a.slice(11, 15), [1, 0, 0, 0], "accent mask: step 0");
    assert.equal(a[15], 0, "HUM role: kick");
    assert.deepEqual(hitArgs(tr, 9, 0, 4), [9, 0, 4, 1, 100, 1, 0, 0, 100, 1, 0]);
    assert.deepEqual(hitArgs(tr, 9, 0, 5).slice(0, 4), [9, 0, 5, 0]);
});

test("Capture: Euclidean lanes become hand hits over the loop, Euclid off", () => {
    const tr = drumTrack();
    selectLane(tr, 2);
    const l = tr.drum.lanes[2];
    l.hits = 3; l.steps = 8;                           /* x..x..x. over a 16-step loop */
    hit(tr, 1);                                          /* a hand hit it replaces */
    assert.deepEqual(bakeEuclid(tr), [2]);
    assert.equal(l.hits, 0);
    const on = tr.steps.map((n, i) => (n.length ? i : -1)).filter((i) => i >= 0);
    assert.deepEqual(on, [0, 3, 6, 8, 11, 14]);
    assert.deepEqual(bakeEuclid(tr), [], "nothing left to bake");
});

test("undo: the whole kit, whichever lane is selected now", () => {
    const tracks = [drumTrack()], tr = tracks[0], h = createHistory();
    hit(tr, 0);
    h.checkpoint(0, 1, tr);
    hit(tr, 2);
    selectLane(tr, 4); hit(tr, 7);                     /* another lane changed too, then */
    h.undo(tracks);
    assert.equal(tr.drum.sel, 4, "the selection stays");
    assert.ok(!tr.steps[7].length, "drum 5's hit undone");
    assert.deepEqual(laneSet(tr, 0).steps[0], [36]);
    assert.ok(!laneSet(tr, 0).steps[2].length, "drum 1's second hit undone");
    h.redo(tracks);
    assert.deepEqual(tr.steps[7], [40]);
    const snap = snapKit(tr);
    applyKit(tr, snap);
    assert.deepEqual(tr.steps[7], [40], "applying a snapshot of now changes nothing");
});

test("saving: the kit (lane settings, sparse hits, selection) comes back, in and out of Drum mode", () => {
    const tracks = createTracks(), tr = tracks[3];
    switchGroup(tr, "notes", "drum"); tr.mode = MODE_DRUM;
    hit(tr, 0);
    tr.vel[0] = 77;
    selectLane(tr, 5); hit(tr, 9);
    tr.drum.lanes[5].hits = 2; tr.drum.lanes[5].acnt = 1; tr.drum.lanes[2].mute = 1; tr.accent = 35;
    const json = JSON.parse(JSON.stringify(snapshot(DEF, tracks, null)));
    assert.ok(JSON.stringify(json.tracks[3].drum).length < 3000, "small: hits saved sparse");
    const back = restore(json, DEF).tracks[3];
    assert.equal(back.mode, MODE_DRUM);
    assert.equal(back.drum.sel, 5);
    assert.deepEqual(back.steps[9], [41], "the selected lane live");
    assert.equal(laneSet(back, 0).vel[0], 77);
    assert.equal(back.drum.lanes[5].hits, 2);
    assert.equal(back.drum.lanes[2].mute, 1);
    assert.equal(back.accent, 35);
    /* a track that left Drum mode keeps its kit */
    switchGroup(tr, "drum", "notes"); tr.mode = MODE_NOTES;
    tr.steps[1] = [60];
    const back2 = restore(JSON.parse(JSON.stringify(snapshot(DEF, tracks, null))), DEF).tracks[3];
    assert.deepEqual(back2.steps[1], [60]);
    assert.deepEqual(laneSet(back2, 5).steps[9], [41]);
    assert.deepEqual(laneSet(back2, 0).steps[0], [36]);
});

test("patterns: a kit with hits isn't empty; an empty slot on a kit is still a kit", () => {
    const tr = drumTrack();
    assert.ok(isEmptyPattern(tr));
    selectLane(tr, 3); hit(tr, 2);
    assert.ok(!isEmptyPattern(tr));
    const t2 = drumTrack();
    t2.drum.lanes[1].hits = 4;
    assert.ok(!isEmptyPattern(t2), "a Euclidean lane is content");
    assert.equal(blankPattern(tr).mode, MODE_DRUM);
});

test("a kit's lanes are all reachable as step sets (Shift + Step 15 doubles each)", () => {
    const tr = drumTrack();
    hit(tr, 1);
    selectLane(tr, 7); hit(tr, 3);
    const sets = Array.from({ length: DRUM_LANES }, (_, k) => laneSet(tr, k));
    assert.equal(sets[7], tr, "the selected lane is the live arrays");
    assert.deepEqual(sets[0].steps[1], [36]);
    assert.equal(new Set(sets).size, DRUM_LANES, "16 distinct lanes");
});

test("Euclid hit edits: by hit number, so ROT carries them; only hits can be edited", () => {
    const tr = drumTrack(), l = tr.drum.lanes[0];
    l.hits = 3; l.steps = 8;                             /* x..x..x. */
    assert.equal(eucHitAt(l, 3), 1);
    assert.equal(eucHitAt(l, 4), -1, "not a hit");
    l.evel = [0, 70];
    assert.equal(eucVelSteps(l)[3], 70);
    l.rot = 2;                                           /* ..x..x.x: hit 2 moves to step 5 */
    assert.equal(eucHitAt(l, 5), 1);
    assert.equal(eucVelSteps(l)[5], 70);
    assert.equal(eucVelSteps(l)[3], 0);
    l.rot = 0;
    bakeEuclid(tr);
    assert.equal(tr.vel[3], 70, "Capture keeps a hit's own velocity");
    assert.equal(tr.vel[0], 100);
    assert.deepEqual(l.evel, []);
});

test("hold a drum pad + Left / Right: the whole lane nudges (carrying past the range); Shift: a step, round the loop", () => {
    const tr = drumTrack();
    const on = () => tr.steps.map((x, i) => (x.length ? i : -1)).filter((i) => i >= 0);
    hit(tr, 0); hit(tr, 4); hit(tr, 15);
    tr.vel[4] = 70; tr.nud[15] = 22;
    assert.ok(nudgeLane(tr, 0, 16, 1));
    assert.deepEqual([tr.nud[0], tr.nud[4], tr.nud[15]], [1, 1, 23]);
    nudgeLane(tr, 0, 16, 1);                             /* step 16 past +23/24: carries to the loop start... */
    assert.deepEqual(on(), [0, 4, 15], "...but step 1 has a hit: it stops");
    assert.equal(tr.nud[15], 23);
    tr.steps[0] = []; tr.nud[0] = 0;
    nudgeLane(tr, 0, 16, 1);
    assert.deepEqual(on(), [0, 4], "now it carries: step 16 + 24/24 = step 1, -0/24");
    assert.equal(tr.nud[0], 0);
    assert.equal(tr.nud[4], 3);
    nudgeLane(tr, 0, 16, 24);                            /* Shift: a whole step later */
    assert.deepEqual(on(), [1, 5]);
    assert.equal(tr.vel[5], 70, "values travel with the hit");
    assert.equal(tr.vel[4], 100, "the old step back to the lane's");
    nudgeLane(tr, 0, 16, -24); nudgeLane(tr, 0, 16, -24);
    assert.deepEqual(on(), [3, 15], "round the loop");
    assert.equal(nudgeLane(drumTrack(), 0, 16, 1), false, "no hits");
    hit(tr, 20);                                         /* outside the loop: stays */
    nudgeLane(tr, 0, 16, 24);
    assert.deepEqual(tr.steps[20], [36]);
});

test("VELO LEN PROB are what new hits get; a hand lane's PROB isn't sent as a scale on its hits", () => {
    const tr = drumTrack(), l = tr.drum.lanes[3];
    l.prob = 50; l.vel = 70; l.len = 4;
    assert.equal(laneArgs(tr, 0, 3)[5], 100, "hand lane: hits carry their own");
    const set = laneSet(tr, 3);
    assert.equal(set.prob[0], 50); assert.equal(set.vel[0], 70); assert.equal(set.len[0], 4);
    l.hits = 4;
    assert.equal(laneArgs(tr, 0, 3)[5], 50, "Euclid lane: its probability");
});

import { spicedLane as spicedLane2 } from "../src/lib/drum.mjs";
import { createTrack as createTrack2 } from "../src/lib/model.mjs";
test("SPICE on a kit: snare / hat lanes get ghosts, flams, fills; KICK accents only; TIGHT and Euclidean lanes as written", () => {
    const tr = createTrack2(); tr.mode = 6; tr.spice = 100; tr.length = 16;
    const lane = (k, hitsAt) => { const set = { steps: Array.from({ length: 64 }, (_, i) => (hitsAt.includes(i) ? [36 + k] : [])) };
        for (const f of ["vel", "len", "nud", "cond", "prob", "rat", "rvel", "aptn", "arng", "lock", "strm", "evo"]) set[f] = new Array(64).fill(f === "vel" || f === "prob" || f === "evo" ? 100 : f === "rat" ? 1 : f === "len" ? 2 : 0); return set; };
    let changed = 0;
    for (let seed = 1; seed <= 10; seed++) {
        tr.spiceSeed = seed;
        tr.drum.lanes[2].role = 1;                                  /* SNARE */
        const sn = lane(2, [4, 12]), out = spicedLane2(tr, 2, sn);
        for (let i = 0; i < 16; i++) if (out.steps[i].length !== sn.steps[i].length || out.rat[i] !== 1 || out.nud[i] !== 0) changed++;
        tr.drum.lanes[0].role = 0;                                  /* KICK */
        const kk = lane(0, [0, 4, 8, 12]), ko = spicedLane2(tr, 0, kk);
        for (let i = 0; i < 16; i++) { assert.equal(ko.steps[i].length, kk.steps[i].length); assert.equal(ko.rat[i], 1); assert.equal(ko.nud[i], 0); }
    }
    assert.ok(changed > 5, changed + " snare changes");
    tr.drum.lanes[3].role = 6; const ti = lane(3, [2]); assert.equal(spicedLane2(tr, 3, ti), ti, "TIGHT");
    tr.drum.lanes[4].hits = 5; const eu = lane(4, [1]); assert.equal(spicedLane2(tr, 4, eu), eu, "Euclidean lane");
});

/* USB drum tracks (user 2026-12-05): Type DRUM on a USB track = the 16-pad
 * drum layout, each pad a note of its own; Move kits keep pads 36 up. */
import { laneOut, laneOfNote, notesToKit, toDrumTrack, applyDrumMap } from "../src/lib/drum.mjs";
import { setDevices, deviceList } from "../src/lib/devices.mjs";

test("USB drums: each lane plays its own note (a Move kit: 36 up, fixed); a played note finds its lane, the selected one first", () => {
    const tr = createTrack();
    tr.drum.lanes[0].note = 64; tr.drum.lanes[3].note = 64;
    assert.equal(laneOut(tr, 0), 64);
    assert.equal(laneOut(tr, 1), 37, "untouched: 36 up");
    assert.equal(laneArgs(tr, 9, 0)[2], 64, "the DSP gets the lane's note");
    assert.equal(laneOfNote(tr, 64), 0);
    tr.drum.sel = 3;
    assert.equal(laneOfNote(tr, 64), 3, "the selected drum first (the right 4x4 plays it)");
    assert.equal(laneOfNote(tr, 100), -1);
    tr.output = 1;
    assert.equal(laneOut(tr, 0), 36, "a Move kit: its pads");
    assert.equal(laneOfNote(tr, 39), 3);
});

test("USB drums: a Notes track's notes become the kit, each pitch a lane (lowest first) on that note, hits keeping their values; not into a kit with hits", () => {
    const tr = createTrack();
    tr.steps[0] = [36]; tr.steps[4] = [38, 42]; tr.steps[8] = [36];
    tr.vel[4] = 77; tr.nud[8] = -5; tr.cond[0] = 2;
    assert.equal(notesToKit(tr, tr, 1), 3);
    assert.deepEqual([0, 1, 2].map((k) => tr.drum.lanes[k].note), [36, 38, 42]);
    assert.equal(tr.drum.lanes[0].role, 1, "the old track's role on each");
    const kick = laneSet(tr, 0, false), sn = laneSet(tr, 1, false), hat = laneSet(tr, 2, false);
    assert.ok(kick.steps[0].length && kick.steps[8].length && !kick.steps[4].length);
    assert.equal(kick.cond[0], 2); assert.equal(kick.nud[8], -5);
    assert.ok(sn.steps[4].length && hat.steps[4].length, "a chord: a hit on each of its drums");
    assert.equal(sn.vel[4], 77);
    assert.deepEqual(tr.steps[0], [36], "the notes themselves are kept");
    assert.equal(notesToKit(tr, tr), 0, "the kit has hits: left alone");
    const many = createTrack();
    for (let i = 0; i < 20; i++) many.steps[i] = [40 + i];
    assert.equal(notesToKit(many, many), 16, "16 drums at most");
});

test("USB drums: an older save's DRUM-type track becomes a drum track (Drum mode, its notes the kit); a device's drum map lays out an empty one", () => {
    const tr = createTrack();
    tr.dtype = 1; tr.steps[2] = [64]; tr.steps[6] = [64];
    assert.equal(toDrumTrack(tr, []), true);
    assert.equal(tr.mode, MODE_DRUM);
    assert.equal(laneOut(tr, 0), 64);
    assert.ok(tr.steps[2].length && tr.steps[6].length, "drum 1's hits live");
    assert.deepEqual(tr.sets.notes.steps[2], [64], "the notes wait (Type MEL brings them back)");
    assert.equal(toDrumTrack(tr, []), false, "already one");
    const empty = createTrack();
    toDrumTrack(empty, [{ note: 35 }, { note: 40 }]);
    assert.deepEqual([laneOut(empty, 0), laneOut(empty, 1), laneOut(empty, 2)], [35, 40, 38], "the map, then the lanes' own");
    applyDrumMap(empty, null);
    assert.equal(laneOut(empty, 0), 35);
});

test("USB drums: lane notes are saved; loading converts USB DRUM-type tracks (every pattern slot), never Move ones", () => {
    const tracks = createTracks();
    tracks[2].dtype = 1; tracks[2].steps[0] = [50];
    tracks[3].dtype = 1; tracks[3].output = 1; tracks[3].steps[0] = [60];
    const slot = createTrack(); slot.dtype = 1; slot.steps[1] = [51];
    const pats = tracks.map((_, t) => (t === 2 ? { cur: 0, slots: [null, slot, null, null, null, null, null, null] } : null));
    const back = restore(JSON.parse(JSON.stringify(snapshot(DEF, tracks, pats))), DEF);
    const t2 = back.tracks[2];
    assert.equal(t2.mode, MODE_DRUM);
    assert.equal(laneOut(t2, 0), 50);
    assert.equal(back.pats[2].slots[1].mode, MODE_DRUM, "its pattern slot too");
    assert.equal(laneOut(back.pats[2].slots[1], 0), 51);
    assert.equal(back.tracks[3].mode, MODE_NOTES, "a Move track's Type DRUM: as it was");
    t2.drum.lanes[5].note = 99;
    const again = restore(JSON.parse(JSON.stringify(snapshot(DEF, back.tracks, null))), DEF).tracks[2];
    assert.equal(again.drum.lanes[5].note, 99, "a lane's note kept");
    assert.equal(laneOut(again, 0), 50);
});

test("USB drums: a devices.json drum map (16 at most, each note once) on device load", () => {
    const [d] = deviceList(JSON.stringify({ devices: [{ name: "BEATBOX", drums: [["BD", "KICK", 36], ["SD", "SNARE", 38], ["X", "DUP", 36], ["BAD", "BAD", 200]] }] }));
    assert.ok(d, "drums alone are enough (the CC knobs: GENERIC's)");
    assert.deepEqual(d.drums.map((x) => [x.short, x.name, x.note]), [["BD", "KICK", 36], ["SD", "SNARE", 38]]);
    assert.equal(d.params.length, 128);
    setDevices([d]);
    setDevices([]);
});

import { oneSound, layoutEmpty, TYPE_DRUM, TYPE_KIT } from "../src/lib/drum.mjs";

test("DRUM (one sound) vs KIT: a one-sound track's notes land on their own pitch's pad (chromatic from the lowest), unused pads carry on chromatically; a kit's go in order, unused pads 36 up or the map", () => {
    const one = createTrack(); one.dtype = TYPE_DRUM;
    one.steps[0] = [64]; one.steps[4] = [67]; one.steps[8] = [64];
    assert.equal(oneSound(one), true);
    notesToKit(one, one, -1, true); layoutEmpty(one, []);
    assert.deepEqual([0, 1, 2, 3, 15].map((k) => laneOut(one, k)), [64, 65, 66, 67, 79], "64 on pad 1, 67 on pad 4, the rest chromatic");
    assert.ok(laneSet(one, 3, false).steps[4].length, "67's hit on pad 4");
    const wide = createTrack(); wide.dtype = TYPE_DRUM;
    wide.steps[0] = [40]; wide.steps[1] = [70];
    notesToKit(wide, wide, -1, true);
    assert.deepEqual([laneOut(wide, 0), laneOut(wide, 1)], [40, 70], "wider than 16: in order");
    const fresh = createTrack(); fresh.dtype = TYPE_DRUM; layoutEmpty(fresh, [{ note: 35 }]);
    assert.deepEqual([laneOut(fresh, 0), laneOut(fresh, 15)], [60, 75], "empty: from C3 (60); a drum map is a kit's");
    const kit = createTrack(); kit.dtype = TYPE_KIT;
    assert.equal(oneSound(kit), false);
    kit.steps[0] = [64]; kit.steps[4] = [67];
    notesToKit(kit, kit, -1, false); layoutEmpty(kit, []);
    assert.deepEqual([0, 1, 2, 3].map((k) => laneOut(kit, k)), [64, 67, 38, 39], "a kit: each pitch a drum, then 36 up");
    kit.output = 1;
    assert.equal(oneSound(kit), false, "a Move kit is a kit");
    one.drum.lanes[0].role = 0; one.trole = 4;
    assert.equal(laneArgs(one, 1, 0).at(-1), 4, "one sound: every drum the track's ROLE");
});

test("loading: a USB drum track converted before DRUM / KIT (unused pads still 36 up) gets its unused pads laid out chromatically; one laid out since is left alone", () => {
    const tracks = createTracks();
    const t = tracks[4]; t.dtype = TYPE_DRUM;
    t.drum.lanes[0].note = 64;
    switchGroup(t, "notes", "drum"); t.mode = MODE_DRUM;
    t.steps[3] = [36];                                    /* drum 1 (live): a hit */
    const back = restore(JSON.parse(JSON.stringify(snapshot(DEF, tracks, null))), DEF).tracks[4];
    assert.deepEqual([0, 1, 15].map((k) => laneOut(back, k)), [64, 65, 79]);
    back.drum.lanes[1].note = 90;                          /* changed by hand since */
    const again = restore(JSON.parse(JSON.stringify(snapshot(DEF, [back, ...tracks.slice(1)], null))), DEF).tracks[0];
    assert.equal(laneOut(again, 1), 90);
});
