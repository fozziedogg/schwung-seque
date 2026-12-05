import { test } from "node:test";
import assert from "node:assert/strict";
import { createLedSurface } from "../src/lib/leds.mjs";

function rig(perFlush = 16, failAfter = Infinity) {
    const log = [];
    let n = 0;
    const ok = () => n++ < failAfter;
    const s = createLedSurface({
        sendNote: (note, c) => ok() && (log.push(["n", note, c]), true),
        sendCC: (cc, c) => ok() && (log.push(["c", cc, c]), true),
        perFlush,
    });
    return { s, log };
}

test("sends only changes", () => {
    const { s, log } = rig();
    s.pad(0, 5); s.step(0, 7);
    assert.equal(s.flush(), 2);
    assert.equal(s.flush(), 0);
    s.pad(0, 5);
    assert.equal(s.flush(), 0);
    s.pad(0, 6);
    assert.equal(s.flush(), 1);
    assert.deepEqual(log.at(-1), ["n", 68, 6]);
});

test("caps sends per flush and finishes over later flushes", () => {
    const { s } = rig(8);
    for (let i = 0; i < 32; i++) s.pad(i, 3);
    assert.equal(s.flush(), 8);
    assert.equal(s.dirtyCount(), 24);
    s.flush(); s.flush(); s.flush();
    assert.equal(s.dirtyCount(), 0);
});

test("a refused send is retried", () => {
    const { s } = rig(16, 1);
    s.pad(0, 1); s.pad(1, 1);
    assert.equal(s.flush(), 1);
    assert.equal(s.dirtyCount(), 1);
});

test("invalidate repaints everything", () => {
    const { s } = rig();
    s.button(43, 9); s.pad(3, 2);
    s.flush();
    s.invalidate();
    assert.equal(s.dirtyCount(), 2);
});

test("pads paused (Move draws them): left alone; unpaused: all redrawn", () => {
    const { s, log } = rig(64);
    s.pad(0, 5); s.step(0, 7); s.flush();
    log.length = 0;
    s.pausePads(true);
    s.pad(0, 9); s.step(0, 8);
    s.flush();
    assert.deepEqual(log, [["n", 16, 8]], "only the step");
    log.length = 0;
    s.pausePads(false);
    s.flush();
    assert.deepEqual(log, [["n", 68, 9]], "the pad, as it should be now");
});

test("buttons someone else draws (Move's knob rings): off once, then left alone; back: redrawn", () => {
    const { s, log } = rig(64);
    s.button(71, 5); s.flush();
    log.length = 0;
    s.pauseButtons([71], true);
    s.flush();
    assert.deepEqual(log, [["c", 71, 0]], "turned off once");
    log.length = 0;
    s.button(71, 9); s.flush();
    assert.deepEqual(log, [], "then left to Move");
    assert.equal(s.dirtyCount(), 0);
    s.pauseButtons([71], false);
    s.flush();
    assert.deepEqual(log, [["c", 71, 9]]);
});

test("pads paused with colours to show first: shown once, then left to Move", () => {
    const { s, log } = rig(64);
    s.pad(0, 5); s.flush();
    log.length = 0;
    const last = new Array(32).fill(0); last[0] = 7; last[1] = 3;
    s.pausePads(true, last);
    s.flush();
    assert.deepEqual(log.filter((e) => e[1] < 70).sort((x, y) => x[1] - y[1]), [["n", 68, 7], ["n", 69, 3]]);
    assert.equal(log.length, 32, "every pad once (0 = off)");
    log.length = 0;
    s.pad(0, 9); s.flush();
    assert.deepEqual(log, [], "then Move's");
});

test("a full redraw (invalidate) leaves what Move draws alone", () => {
    const { s, log } = rig(64);
    s.pad(0, 5); s.button(71, 4); s.step(0, 2); s.flush();
    s.pausePads(true); s.pauseButtons([71], true); s.flush();
    log.length = 0;
    s.invalidate(); s.flush();
    assert.deepEqual(log, [["n", 16, 2]], "only our own (the step)");
});
