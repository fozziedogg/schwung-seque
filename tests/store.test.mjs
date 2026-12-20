import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore, restore, snapshot, FORMAT } from "../src/lib/store.mjs";
import { createTracks } from "../src/lib/model.mjs";

const DEF = { root: 0, scale: 0, src: 0, bpm10: 1200, clockOut: 0, velocity: 100, length: 4, sel: 0 };

function memfs() {
    const files = new Map();
    return {
        files,
        io: { read: (p) => (files.has(p) ? files.get(p) : null), write: (p, t) => (files.set(p, t), true), ensureDir() {} },
    };
}

function sample() {
    const tr = createTracks();
    tr[3].steps[5] = [60, 64]; tr[3].vel[5] = 90; tr[3].len[5] = 16; tr[3].nud[5] = -4; tr[3].cond[5] = 30; tr[3].rat[5] = 3;
    tr[3].muted = true; tr[3].trans = -2; tr[3].start = 2; tr[3].length = 12; tr[3].layout = 2; tr[3].octave = 1;
    return tr;
}

test("save then load gives the same tracks and settings", () => {
    const { io } = memfs();
    const st = createStore(io, "/d");
    assert.equal(st.load(DEF), null, "nothing saved yet");
    st.save({ ...DEF, root: 2, sel: 3, length: 12, swing: 62 }, sample());
    const got = createStore(io, "/d").load(DEF);
    assert.equal(got.settings.root, 2);
    assert.equal(got.settings.sel, 3);
    assert.equal(got.settings.length, 12);
    assert.equal(got.settings.groove, "SWING");      /* an older save's Swing 62%: SWING at that feel */
    assert.equal(got.settings.swing, 62);
    const t = got.tracks[3];
    assert.deepEqual(t.steps[5], [60, 64]);
    assert.equal(t.vel[5], 90); assert.equal(t.len[5], 16); assert.equal(t.nud[5], -4); assert.equal(t.cond[5], 30); assert.equal(t.rat[5], 3);
    assert.equal(t.muted, true); assert.equal(t.trans, -2); assert.equal(t.start, 2); assert.equal(t.length, 12); assert.equal(t.layout, 2); assert.equal(t.octave, 1);
});

test("copies alternate, and a torn newest copy falls back to the other", () => {
    const { files, io } = memfs();
    const st = createStore(io, "/d");
    const tr = sample();
    st.save(DEF, tr);                     /* -> a, counter 1 */
    tr[3].vel[5] = 50;
    st.save(DEF, tr);                     /* -> b, counter 2 */
    assert.ok(files.has("/d/state-a.json") && files.has("/d/state-b.json"));
    assert.equal(createStore(io, "/d").load(DEF).tracks[3].vel[5], 50, "newest wins");
    files.set("/d/state-b.json", files.get("/d/state-b.json").slice(0, 40));   /* torn write */
    const st2 = createStore(io, "/d");
    assert.equal(st2.load(DEF).tracks[3].vel[5], 90, "falls back to the good copy");
    st2.save(DEF, tr);                    /* must overwrite the torn copy, not the good one */
    assert.equal(JSON.parse(files.get("/d/state-a.json")).counter, 1);
    assert.equal(JSON.parse(files.get("/d/state-b.json")).counter, 2);
});

test("restore rejects other formats and repairs bad values", () => {
    assert.equal(restore({ format: 99, tracks: [] }, DEF), null);
    assert.equal(restore(null, DEF), null);
    const obj = snapshot(DEF, sample());
    obj.settings.root = 40; obj.settings.length = 5; obj.settings.bpm10 = "fast";
    obj.tracks[3].steps[5] = [60, 60, 200, -1, "x", 64];
    obj.tracks[3].vel[5] = 0; obj.tracks[3].nud[5] = 99; obj.tracks[3].length = 0;
    const got = restore(obj, DEF);
    assert.equal(got.settings.root, 0); assert.equal(got.settings.length, 4); assert.equal(got.settings.bpm10, 1200);
    assert.deepEqual(got.tracks[3].steps[5], [60, 64]);
    assert.equal(got.tracks[3].vel[5], 100); assert.equal(got.tracks[3].nud[5], 0); assert.equal(got.tracks[3].length, 16, "a bad length becomes one page");
    assert.equal(obj.format, FORMAT);
});

test("an older save's separate octave transpose is handed over for the UI to fold in", () => {
    const obj = snapshot(DEF, createTracks());
    obj.tracks[2].trans = 1; obj.tracks[2].transOct = -1;
    const got = restore(obj, DEF);
    assert.equal(got.tracks[2].trans, 1); assert.equal(got.tracks[2].transOct, -1);
    assert.equal(got.tracks[3].transOct, undefined);
});

test("an older save's combined condition list is split into condition + probability", () => {
    const obj = snapshot(DEF, createTracks());
    delete obj.tracks[1].condv;
    obj.tracks[1].steps[0] = [60]; obj.tracks[1].cond[0] = 11;      /* old "50%" */
    obj.tracks[1].steps[1] = [62]; obj.tracks[1].cond[1] = 30;      /* old 1:2 */
    obj.tracks[1].prob = undefined;
    const got = restore(obj, DEF);
    assert.equal(got.tracks[1].cond[0], 0); assert.equal(got.tracks[1].prob[0], 50);
    assert.equal(got.tracks[1].cond[1], 7); assert.equal(got.tracks[1].prob[1], 100);
    assert.equal(got.tracks[1].rvel[0], 0);
});

test("condition list 2 saves (no FILL) move up two; repeat rates saved", () => {
    const obj = snapshot({ ...DEF, repRates: [0, 2, 4, 6] }, createTracks());
    obj.tracks[1].condv = 2;
    obj.tracks[1].steps[0] = [60]; obj.tracks[1].cond[0] = 1;       /* list 2's PRE */
    obj.tracks[1].steps[1] = [62]; obj.tracks[1].cond[1] = 5;       /* list 2's 1:2 */
    const got = restore(JSON.parse(JSON.stringify(obj)), DEF);
    assert.equal(got.tracks[1].cond[0], 3);
    assert.equal(got.tracks[1].cond[1], 7);
    assert.deepEqual(got.settings.repRates, [0, 2, 4, 6]);
    assert.deepEqual(restore(snapshot(DEF, createTracks()), DEF).settings.repRates, [3, 5, 6, 7], "defaults: 1/8 1/16 1/16T 1/32");
    assert.deepEqual(restore(snapshot({ ...DEF, repRates: [1, 3, 5, 7] }, createTracks()), DEF).settings.repRates, [3, 5, 6, 7], "never changed (the old defaults): the new ones");
});

test("older saves: lengths in steps become absolute lengths at each track's speed", () => {
    const obj = snapshot({ ...DEF, length: 4 }, createTracks());
    for (const t of obj.tracks) { delete t.lenv; delete t.ratev; }   /* an old save: old rate indices too */
    obj.tracks[0].speed = 2; obj.tracks[0].len[0] = 8;    /* 1/16 track, one full step = a 1/16 */
    obj.tracks[1].speed = 4; obj.tracks[1].len[0] = 4;    /* 1/8 track, half a step = a 1/16 */
    obj.tracks[2].speed = 2; obj.tracks[2].len[0] = 16;   /* two 1/16 steps = an 1/8 */
    const got = restore(obj, DEF);
    assert.equal(got.tracks[0].len[0], 2);
    assert.equal(got.tracks[1].len[0], 2);
    assert.equal(got.tracks[2].len[0], 4);
    assert.equal(got.settings.length, 1, "new-step length: half a 1/16 = 0.125");
});

test("each mode's waiting sequence is saved and restored; button 2 keeps the mode last used, from older saves too", () => {
    const tracks = createTracks();
    const tr = tracks[2];
    tr.mode = 2;                                          /* playing: Arp */
    tr.steps[4] = [60, 64, 67];
    tr.sets = { notes: { steps: Array.from({ length: 64 }, (_, i) => (i === 1 ? [62] : [])) }, euc: null };
    for (const f of ["vel", "len", "nud", "cond", "prob", "rat", "rvel", "aptn", "arng", "lock", "strm"]) tr.sets.notes[f] = tr[f].slice();
    tr.sets.notes.vel[1] = 77;
    delete tr.sets.euc;
    const obj = JSON.parse(JSON.stringify(snapshot(DEF, tracks)));
    obj.tracks[4].b2 = 5;
    for (const [t, b3] of [[2, 4], [5, 3], [6, 5]]) { delete obj.tracks[t].b2; obj.tracks[t].b3 = b3; }   /* as saved before */
    const got = restore(obj, DEF);
    assert.deepEqual(got.tracks[2].steps[4], [60, 64, 67], "the playing sequence");
    assert.deepEqual(got.tracks[2].sets.notes.steps[1], [62], "the notes, waiting");
    assert.equal(got.tracks[2].sets.notes.vel[1], 77);
    assert.deepEqual([2, 4, 5, 6].map((t) => got.tracks[t].b2), [2, 5, 2, 5], "the mode it's in; as saved; the old default: Arp; the old one last used");
});

test("strum per step: older saves give a Chords track's chords its strum; new saves keep each step's", () => {
    const tracks = createTracks();
    tracks[1].mode = 1; tracks[1].strum = 30; tracks[1].steps[2] = [60, 64, 67];
    const obj = JSON.parse(JSON.stringify(snapshot(DEF, tracks)));
    delete obj.tracks[1].strm;                            /* as saved before per-step strum */
    let got = restore(obj, DEF);
    assert.equal(got.tracks[1].strm[2], 30, "the chord strums as it did");
    assert.equal(got.tracks[1].strm[3], 0, "an empty step: none");
    tracks[1].strm[2] = 45;
    got = restore(JSON.parse(JSON.stringify(snapshot(DEF, tracks))), DEF);
    assert.equal(got.tracks[1].strm[2], 45);
});

test("rates: saves before 1/64T and 1/32T keep their rates (indices shift up two)", () => {
    const tracks = createTracks();
    const obj = JSON.parse(JSON.stringify(snapshot(DEF, tracks)));
    const t = obj.tracks[3];
    delete t.ratev;
    t.speed = 2; t.gen.rate = 4; t.poly.rate = 0; t.euc.v[0].rate = 3;   /* old: 1/16, 1/8, 1/32, 1/8T */
    const got = restore(obj, DEF).tracks[3];
    assert.equal(got.speed, 4, "1/16");
    assert.equal(got.gen.rate, 6, "1/8");
    assert.equal(got.poly.rate, 2, "1/32");
    assert.equal(got.euc.v[0].rate, 5, "1/8T");
    const now = restore(JSON.parse(JSON.stringify(snapshot(DEF, tracks))), DEF).tracks[3];
    assert.equal(now.speed, 4, "new saves: as saved");
});

test("GEARS: a save still on the old defaults (/1 /2 /3 /5, A B A B) gets today's; a changed one is kept", () => {
    const tracks = createTracks();
    const obj = JSON.parse(JSON.stringify(snapshot(DEF, tracks)));
    obj.tracks[0].poly.div = [1, 2, 3, 5]; obj.tracks[0].poly.route = [1, 2, 1, 2];
    obj.tracks[1].poly.div = [1, 2, 3, 6]; obj.tracks[1].poly.route = [1, 2, 1, 2];
    const got = restore(obj, DEF).tracks;
    assert.deepEqual(got[0].poly.div, [4, 5, 3, 2]); assert.deepEqual(got[0].poly.route, [1, 2, 0, 0]);
    assert.deepEqual(got[1].poly.div, [1, 2, 3, 6]); assert.deepEqual(got[1].poly.route, [1, 2, 1, 2]);
});

test("a groove saved under an old name opens on its new one (the list cut down 2026-12-05)", () => {
    const obj = JSON.parse(JSON.stringify(snapshot(DEF, createTracks())));
    obj.settings.groove = "TECHNO DRIVE";
    assert.equal(restore(obj, DEF).settings.groove, "DRIVE");
    obj.settings.groove = "SWING MPC 3000 61";
    assert.equal(restore(obj, DEF).settings.groove, "SWING");
    obj.settings.groove = "GALLOP";
    assert.equal(restore(obj, DEF).settings.groove, "GALLOP");
});

test("a MOVE track playing a device (a Schwung synth such as MOONO) keeps it; older saves are Move's own", () => {
    const tracks = createTracks();
    tracks[1].output = 1; tracks[1].mdev = 1; tracks[1].device = "moono";
    const obj = snapshot(DEF, tracks);
    const got = restore(obj, DEF);
    assert.equal(got.tracks[1].mdev, 1); assert.equal(got.tracks[1].device, "moono");
    delete obj.tracks[1].mdev;
    assert.equal(restore(obj, DEF).tracks[1].mdev, 0);
    obj.tracks[1].mdev = 7;
    assert.equal(restore(obj, DEF).tracks[1].mdev, 0, "a bad value: Move's own");
});

test("a MOONO track keeps its sound and its automation (points); older per-step saves fill their steps; bad ones are dropped", () => {
    const tracks = createTracks();
    tracks[2].output = 2; tracks[2].mstate = "moono=2;cutoff=0.4";
    tracks[2].mlocks = { cutoff: new Array(768).fill(null), emphasis: new Array(768).fill(null) };
    tracks[2].mlocks.cutoff[25] = 0.065; tracks[2].mlocks.emphasis[0] = 0.5;
    const obj = JSON.parse(JSON.stringify(snapshot(DEF, tracks)));
    const got = restore(obj, DEF).tracks[2];
    assert.equal(got.mstate, "moono=2;cutoff=0.4");
    assert.equal(got.mlocks.cutoff.length, 768);
    assert.equal(got.mlocks.cutoff[25], 0.065); assert.equal(got.mlocks.cutoff[24], null); assert.equal(got.mlocks.emphasis[0], 0.5);
    obj.tracks[2].mlocks = { cutoff: [[3, 0.25]] };     /* an older save: one value a step */
    assert.deepEqual(restore(obj, DEF).tracks[2].mlocks.cutoff.slice(18, 24), new Array(6).fill(0.25), "its step's points");
    obj.tracks[2].mlocks = { "bad key!": { sub: 6, p: [[1, 0.2]] }, cutoff: { sub: 6, p: [[9999, 0.1], [2, "x"], [3, 0.25]] }, res: { sub: 4, p: [[1, 0.1]] } };
    const g2 = restore(obj, DEF).tracks[2];
    assert.deepEqual(Object.keys(g2.mlocks), ["cutoff"]);
    assert.equal(g2.mlocks.cutoff[3], 0.25); assert.equal(g2.mlocks.cutoff[2], null);
    assert.deepEqual(restore({ ...obj, tracks: obj.tracks.map((t, i) => (i === 2 ? { ...t, mlocks: undefined } : t)) }, DEF).tracks[2].mlocks, {});
});

