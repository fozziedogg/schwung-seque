import { test } from "node:test";
import assert from "node:assert/strict";
import { createLoopEdit } from "../src/lib/loopedit.mjs";

test("Loop mode: two page buttons set the loop in pages, in either order", () => {
    const l = createLoopEdit(4, 16);
    assert.equal(l.press(3, 0), null);
    assert.equal(l.pending, 3);
    assert.deepEqual(l.press(1, 1000), { start: 16, len: 48 });
    assert.equal(l.pending, -1);
    l.press(0, 5000);
    assert.deepEqual(l.press(1, 5100), { start: 0, len: 32 });
    assert.equal(l.press(7, 6000), null, "buttons past the last page do nothing");
    assert.equal(l.pending, -1);
});

test("double-tap a page, or the same page twice: that page alone", () => {
    const l = createLoopEdit(4, 16);
    l.press(2, 0);
    assert.deepEqual(l.press(2, 200), { start: 32, len: 16 });
    l.press(1, 1000);
    assert.deepEqual(l.press(1, 2000), { start: 16, len: 16 });
});

test("jog: a page at a time to page boundaries; fine: a step; never past 4 pages", () => {
    const l = createLoopEdit(4, 16);
    assert.deepEqual(l.jog({ start: 0, len: 16 }, 1), { start: 0, len: 32 });
    assert.deepEqual(l.jog({ start: 0, len: 32 }, -1), { start: 0, len: 16 });
    assert.deepEqual(l.jog({ start: 0, len: 12 }, 1), { start: 0, len: 16 }, "to the next boundary");
    assert.deepEqual(l.jog({ start: 0, len: 20 }, -1), { start: 0, len: 16 });
    assert.deepEqual(l.jog({ start: 0, len: 64 }, 1), { start: 0, len: 64 });
    assert.deepEqual(l.jog({ start: 0, len: 16 }, -1), { start: 0, len: 16 }, "not below one page by coarse jog");
    assert.deepEqual(l.jog({ start: 0, len: 16 }, -3, true), { start: 0, len: 13 });
    assert.deepEqual(l.jog({ start: 4, len: 2 }, -5, true), { start: 4, len: 1 });
    assert.deepEqual(l.jog({ start: 16, len: 16 }, 5), { start: 16, len: 48 });
});
