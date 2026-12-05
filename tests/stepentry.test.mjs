import { test } from "node:test";
import assert from "node:assert/strict";
import { advance, entryLength, inLoop, ENTRY_ADVANCES } from "../src/lib/stepentry.mjs";

test("the cursor moves on and wraps inside the loop", () => {
    assert.equal(advance(0, 1, 0, 16), 1);
    assert.equal(advance(15, 1, 0, 16), 0);
    assert.equal(advance(14, 4, 0, 16), 2);
    assert.equal(advance(20, 1, 16, 8), 21);
    assert.equal(advance(23, 1, 16, 8), 16, "loop of steps 17-24 wraps to 17");
    assert.equal(advance(16, -1, 16, 8), 23, "back past the start wraps to the end");
    assert.equal(advance(40, 1, 16, 8), 17, "outside the loop: counts from the loop start");
});

test("inLoop", () => {
    assert.ok(inLoop(16, 16, 8));
    assert.ok(!inLoop(24, 16, 8));
});

test("tied lengths: steps at the track's rate", () => {
    assert.equal(entryLength(1, 6), 2, "a 1/16 step = 2 32nds");
    assert.equal(entryLength(4, 6), 8);
    assert.equal(entryLength(2, 12), 8, "1/8 rate: two steps = a quarter");
    assert.equal(entryLength(200, 6), 128, "capped at the longest length");
    assert.ok(ENTRY_ADVANCES.includes(1) && ENTRY_ADVANCES[0] === 1);
});
