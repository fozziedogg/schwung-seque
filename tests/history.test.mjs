import { test } from "node:test";
import assert from "node:assert/strict";
import { createHistory } from "../src/lib/history.mjs";
import { createTracks } from "../src/lib/model.mjs";

test("one gesture undoes as one; undo then redo round-trips", () => {
    const tr = createTracks(), h = createHistory();
    h.checkpoint(2, 1, tr[2]); tr[2].steps[0] = [60];
    h.checkpoint(2, 1, tr[2]); tr[2].vel[0] = 50;           /* same gesture: no new entry */
    h.checkpoint(2, 2, tr[2]); tr[2].steps[1] = [62];
    assert.equal(h.undo(tr), 2);
    assert.deepEqual(tr[2].steps[1], []); assert.deepEqual(tr[2].steps[0], [60]); assert.equal(tr[2].vel[0], 50);
    assert.equal(h.undo(tr), 2);
    assert.deepEqual(tr[2].steps[0], []); assert.equal(tr[2].vel[0], 100);
    assert.equal(h.undo(tr), -1);
    assert.equal(h.redo(tr), 2); assert.equal(h.redo(tr), 2);
    assert.deepEqual(tr[2].steps[1], [62]); assert.equal(tr[2].vel[0], 50);
    assert.equal(h.redo(tr), -1);
});

test("a new edit clears redo; depth is capped; tracks are independent", () => {
    const tr = createTracks(), h = createHistory(3);
    for (let g = 0; g < 5; g++) { h.checkpoint(0, g, tr[0]); tr[0].steps[g] = [60 + g]; }
    let n = 0; while (h.undo(tr) >= 0) n++;
    assert.equal(n, 3);
    assert.deepEqual(tr[0].steps[1], [61], "older than the cap stays");
    h.checkpoint(5, 9, tr[5]); tr[5].steps[0] = [40];
    assert.ok(!h.canRedo);
    h.undo(tr);
    assert.deepEqual(tr[5].steps[0], []); assert.deepEqual(tr[0].steps[1], [61]);
});

test("a checkpoint with live = true also brings MUT / SPICE back (and redo takes them off again)", () => {
    const tr = createTracks(), h = createHistory();
    tr[1].mutAmt = 3; tr[1].spice = 20;
    h.checkpoint(1, 1, tr[1], true);
    tr[1].steps[0] = [60]; tr[1].mutAmt = 0; tr[1].spice = 0;
    h.undo(tr);
    assert.deepEqual([tr[1].mutAmt, tr[1].spice, tr[1].steps[0]], [3, 20, []]);
    h.redo(tr);
    assert.deepEqual([tr[1].mutAmt, tr[1].spice, tr[1].steps[0]], [0, 0, [60]]);
    h.checkpoint(1, 2, tr[1]); tr[1].mutAmt = 5; h.undo(tr);
    assert.equal(tr[1].mutAmt, 5, "an ordinary checkpoint leaves MUT alone");
});

test("custom gestures undo / redo; a track's history can leave and come back (pattern slots)", () => {
    const tr = createTracks(), h = createHistory();
    let x = 0;
    h.checkpoint(0, 1, tr[0]); tr[0].steps[0] = [60];
    h.custom(() => { x = 0; }, () => { x = 1; }); x = 1;
    assert.equal(h.undo(tr), -2); assert.equal(x, 0);
    assert.equal(h.redo(tr), -2); assert.equal(x, 1);
    h.checkpoint(2, 2, tr[2]); tr[2].steps[0] = [50];
    const saved = h.takeTrack(0);
    assert.equal(saved.undos.length, 1);
    assert.equal(h.undo(tr), 2);
    assert.equal(h.undo(tr), -2, "track 0's entry has left");
    h.putTrack(saved);
    assert.equal(h.undo(tr), 0);
    assert.deepEqual(tr[0].steps[0], []);
});
