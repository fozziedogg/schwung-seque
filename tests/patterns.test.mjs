import { test } from "node:test";
import assert from "node:assert/strict";
import { createPats, isEmptyPattern, clonePattern, blankPattern, keepTrack, slotContent, slotUsed } from "../src/lib/patterns.mjs";
import { createTracks } from "../src/lib/model.mjs";
import { MODE_EUCLID } from "../src/lib/knobview.mjs";
import { snapshot, restore } from "../src/lib/store.mjs";

test("empty patterns: no notes anywhere and not a generator", () => {
    const [a] = createTracks();
    assert.ok(isEmptyPattern(a));
    a.sets = { arp: { steps: [[], [60]] } };
    assert.ok(!isEmptyPattern(a), "Arp's waiting sequence has a note");
    const [b] = createTracks();
    b.mode = MODE_EUCLID;
    assert.ok(!isEmptyPattern(b));
});

test("blank and cloned patterns keep the track's own things; clones are deep", () => {
    const [a] = createTracks();
    a.output = 2; a.muted = true; a.cc[0].num = 74; a.steps[0] = [60];
    const b = blankPattern(a);
    assert.equal(b.output, 2); assert.equal(b.cc[0].num, 74); assert.deepEqual(b.steps[0], []);
    const c = clonePattern(a);
    c.steps[0].push(64);
    assert.deepEqual(a.steps[0], [60]);
    const d = createTracks()[0];
    keepTrack(d, a);
    d.cc[0].num = 1;
    assert.equal(a.cc[0].num, 74, "kept by copy");
});

test("slot contents: the playing slot is the track; used = something in it on any track", () => {
    const tracks = createTracks(), pats = createPats(16);
    assert.equal(slotContent(tracks, pats, 0, 0), null);
    tracks[0].steps[3] = [60];
    assert.equal(slotContent(tracks, pats, 0, 0), tracks[0]);
    pats[5].slots[2] = clonePattern(tracks[0]);
    assert.ok(slotUsed(tracks, pats, [0, 5], 2));
    assert.ok(!slotUsed(tracks, pats, [0], 2));
});

test("save: the slots and the playing slot round-trip; older saves get slot 1", () => {
    const tracks = createTracks(), pats = createPats(16);
    tracks[1].steps[0] = [62];
    pats[1].cur = 3;
    const other = createTracks()[0]; other.steps[5] = [70]; other.length = 8;
    pats[1].slots[6] = other;
    const obj = JSON.parse(JSON.stringify(snapshot({}, tracks, pats)));
    const got = restore(obj, { root: 0, scale: 0, src: 0, bpm10: 1200, clockOut: 0, velocity: 100, length: 2, sel: 0 });
    assert.equal(got.pats[1].cur, 3);
    assert.deepEqual(got.tracks[1].steps[0], [62]);
    assert.deepEqual(got.pats[1].slots[6].steps[5], [70]);
    assert.equal(got.pats[1].slots[6].length, 8);
    assert.equal(got.pats[1].slots[3], null, "the playing one lives in the track");
    delete obj.tracks[1].pat; delete obj.tracks[1].slots;
    const old = restore(obj, { root: 0, scale: 0, src: 0, bpm10: 1200, clockOut: 0, velocity: 100, length: 2, sel: 0 });
    assert.equal(old.pats[1].cur, 0);
    assert.ok(old.pats[1].slots.every((x) => x === null));
});
