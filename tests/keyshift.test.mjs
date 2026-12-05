import { test } from "node:test";
import assert from "node:assert/strict";
import { rootShift, shiftTrackNotes } from "../src/lib/keyshift.mjs";
import { createTrack } from "../src/lib/model.mjs";
import { MODE_DRUM } from "../src/lib/knobview.mjs";

test("rootShift: the shortest way; a tritone and back lands where it was", () => {
    assert.equal(rootShift(0, 2), 2);
    assert.equal(rootShift(0, 9), -3);
    assert.equal(rootShift(0, 7), -5);
    assert.equal(rootShift(0, 6) + rootShift(6, 0), 0);
    assert.equal(rootShift(4, 4), 0);
});

test("shiftTrackNotes: steps, other modes' sequences, Euclid, Gen, GEARS; DRUM tracks never", () => {
    const tr = createTrack();
    tr.steps[0] = [60, 64]; tr.sets = { arp: { steps: [[48]] }, drum: { steps: [[36]] } };
    tr.euc.v[0].notes = [48, 55]; tr.genBase = 50; tr.gen.pool = [60, 62]; tr.poly.notes[0][0] = 60;
    shiftTrackNotes(tr, 2);
    assert.deepEqual(tr.steps[0], [62, 66]);
    assert.deepEqual(tr.sets.arp.steps[0], [50]);
    assert.deepEqual(tr.sets.drum.steps[0], [36], "a kit's lanes stay");
    assert.deepEqual(tr.euc.v[0].notes, [50, 57]);
    assert.equal(tr.genBase, 52); assert.deepEqual(tr.gen.pool, [62, 64]); assert.equal(tr.poly.notes[0][0], 62);
    const dr = createTrack(); dr.dtype = 1; dr.steps[0] = [36]; shiftTrackNotes(dr, 3);
    assert.deepEqual(dr.steps[0], [36]);
    const kit = createTrack(); kit.mode = MODE_DRUM; kit.steps[0] = [36]; shiftTrackNotes(kit, 3);
    assert.deepEqual(kit.steps[0], [36]);
});
