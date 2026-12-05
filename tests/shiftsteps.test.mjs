import { test } from "node:test";
import assert from "node:assert/strict";
import { SHIFT_STEPS, shiftStepAvailable } from "../src/lib/shiftsteps.mjs";

test("Shift + step: Move's list (1 2 3 5 6 7 9 10 13 15 16); 15 only while the loop can double", () => {
    assert.deepEqual(SHIFT_STEPS.map((b) => b + 1), [1, 2, 3, 5, 6, 7, 9, 10, 13, 15, 16]);
    const tr = { start: 0, length: 16 };
    assert.equal(shiftStepAvailable(14, tr), true);
    assert.equal(shiftStepAvailable(3, tr), false);
    assert.equal(shiftStepAvailable(14, { start: 0, length: 48 }), false);
    assert.equal(shiftStepAvailable(14, { start: 16, length: 24 }), true);
});
