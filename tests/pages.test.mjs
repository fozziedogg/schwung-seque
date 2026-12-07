import { test } from "node:test";
import assert from "node:assert/strict";
import { createTracks } from "../src/lib/model.mjs";
import { pageOf, loopLastPage, maxPage, pageExists } from "../src/lib/pages.mjs";

test("pages: page of a step; the loop's last page; the furthest page (+ page)", () => {
    const tr = createTracks()[0];
    assert.equal(pageOf(0), 0); assert.equal(pageOf(15), 0); assert.equal(pageOf(16), 1); assert.equal(pageOf(63), 3);
    assert.equal(loopLastPage(tr), 0);
    assert.equal(maxPage(tr), 1, "one page loop: the + page after it");
    tr.length = 40; assert.equal(loopLastPage(tr), 2); assert.equal(maxPage(tr), 3);
    tr.length = 64; assert.equal(maxPage(tr), 4, "4 pages: the + page after them");
    tr.length = 128; assert.equal(maxPage(tr), 7, "never past 8 pages"); assert.equal(pageOf(127), 7);
    tr.length = 16; tr.steps[40] = [60];
    assert.equal(maxPage(tr), 3, "a page with steps on it counts, then its + page");
});

test("pages: a page exists if the loop covers it or it has steps", () => {
    const tr = createTracks()[0];
    tr.start = 16; tr.length = 8;                         /* part of page 2 */
    assert.equal(pageExists(tr, 0), false);
    assert.equal(pageExists(tr, 1), true);
    tr.steps[50] = [62];
    assert.equal(pageExists(tr, 3), true);
    assert.equal(pageExists(tr, 2), false);
});
