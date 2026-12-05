import { test } from "node:test";
import assert from "node:assert/strict";
import { createDetents, detentsFor } from "../src/lib/detents.mjs";

test("few-value settings need 4 detents, medium 2, wide 1", () => {
    assert.equal(detentsFor("size"), 4);
    assert.equal(detentsFor("trans"), 2);
    assert.equal(detentsFor("vel"), 1);
    assert.equal(detentsFor("cc"), 1);
    const d = createDetents();
    assert.deepEqual([1, 1, 1, 1, 1, 1, 1, 1].map(() => d.feed(0, "size", 1)), [0, 0, 0, 1, 0, 0, 0, 1]);
    assert.deepEqual([1, 1, 1].map(() => d.feed(1, "trans", 1)), [0, 1, 0]);
    assert.equal(d.feed(2, "vel", 3), 3);
});

test("a fast turn of several detents at once still counts them all", () => {
    const d = createDetents();
    assert.equal(d.feed(0, "size", 9), 2);
    assert.equal(d.partial(0), 0.25);
    assert.equal(d.feed(0, "size", -1), 0, "reversing drops the partial count");
    assert.equal(d.partial(0), -0.25);
});

test("letting go, or the knob changing job, starts again", () => {
    const d = createDetents();
    d.feed(0, "size", 3);
    d.reset(0);
    assert.equal(d.feed(0, "size", 1), 0);
    d.feed(5, "size", 3);
    assert.equal(d.feed(5, "inv", 1), 0, "new role: count from zero");
    assert.equal(d.partial(5), 0.25);
});
