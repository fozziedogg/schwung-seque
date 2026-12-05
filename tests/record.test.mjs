import { test } from "node:test";
import assert from "node:assert/strict";
import { createTracks } from "../src/lib/model.mjs";
import { storedNote, writeRecordedNote, eraseNotes } from "../src/lib/record.mjs";

const MAJOR = 0;

test("recorded notes are stored so they play back as heard (transpose taken off)", () => {
    const tr = createTracks()[0];
    assert.equal(storedNote(tr, 64, 0, MAJOR), 64);
    tr.trans = 1;
    assert.equal(storedNote(tr, 64, 0, MAJOR), 62, "E4 heard at +1 scale step = D4 stored");
});

test("Overdub adds; Replace swaps a step for each new chord, adds that chord's notes", () => {
    const tr = createTracks()[0];
    const ev = (note, chord) => ({ note, vel: 90, len32: 4, nudge: -2, chord });
    assert.equal(writeRecordedNote(tr, 3, ev(60, 1), false), true);
    assert.deepEqual(tr.steps[3], [60]);
    assert.equal(tr.vel[3], 90); assert.equal(tr.len[3], 4); assert.equal(tr.nud[3], -2);
    writeRecordedNote(tr, 3, ev(64, 2), false, 1);       /* overdub: added */
    assert.deepEqual(tr.steps[3], [60, 64]);
    writeRecordedNote(tr, 3, ev(67, 5), true, 2);        /* replace, a new chord: swapped */
    assert.deepEqual(tr.steps[3], [67]);
    writeRecordedNote(tr, 3, ev(71, 5), true, 5);        /* the same chord: added */
    assert.deepEqual(tr.steps[3], [67, 71]);
    assert.equal(writeRecordedNote(tr, 3, ev(71, 5), true, 5), false, "already there");
});

test("the eraser takes notes off a step; an emptied step gets default values", () => {
    const tr = createTracks()[0];
    tr.steps[2] = [60, 64]; tr.vel[2] = 50;
    assert.equal(eraseNotes(tr, 2, new Set([64])), true);
    assert.deepEqual(tr.steps[2], [60]);
    assert.equal(eraseNotes(tr, 2, new Set([62])), false);
    eraseNotes(tr, 2, new Set([60]));
    assert.deepEqual(tr.steps[2], []);
    assert.notEqual(tr.vel[2], 50);
});
