import { test } from "node:test";
import assert from "node:assert/strict";
import { createTracks } from "../src/lib/model.mjs";
import { MODE_ARP } from "../src/lib/knobview.mjs";
import { arpCycle, arpAutoLen, arpAutoSteps } from "../src/lib/arplen.mjs";

test("arp: notes in one pass of each pattern (as arp.c)", () => {
    assert.equal(arpCycle(0, 3), 3);                      /* UP */
    assert.equal(arpCycle(2, 3), 4);                      /* UP-DOWN: 2m-2 */
    assert.equal(arpCycle(6, 4), 6);                      /* PINKY */
    assert.equal(arpCycle(9, 1), 1);
});

test("arp: a step's auto length = one pass at the arp speed, over its octaves", () => {
    const tr = createTracks()[0];
    tr.mode = MODE_ARP;                                   /* Up, 1/16, 1 octave */
    assert.equal(arpAutoLen(tr, 0, 3), 6, "3 x 1/16 = 6/32");
    tr.arp.range = 2; assert.equal(arpAutoLen(tr, 0, 3), 12);
    tr.arng[0] = 1; assert.equal(arpAutoLen(tr, 0, 3), 6, "the step's own octaves win");
    tr.aptn[0] = 3; assert.equal(arpAutoLen(tr, 0, 3), 8, "its own pattern: Up-Down, 4 a pass");
    tr.steps[0] = [60, 64, 67]; tr.len[0] = 8;
    tr.steps[1] = [60]; tr.len[1] = 30;                   /* set by hand */
    assert.deepEqual(arpAutoSteps(tr), [0]);
    tr.mode = 0; assert.deepEqual(arpAutoSteps(tr), [], "only Arp tracks");
});
