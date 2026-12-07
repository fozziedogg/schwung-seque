import { test } from "node:test";
import assert from "node:assert/strict";
import { createTrack, STEPS } from "../src/lib/model.mjs";
import { MOT_NONE, motLane, roleKey, clearMotion, hasMotion, anyMotion, motionCommands, saveMotion, restoreMotion } from "../src/lib/motion.mjs";

const lane = (pairs) => { const l = new Array(STEPS).fill(null); for (const [s, v] of pairs) l[s] = v; return l; };

test("CC knob lanes: only the CC knobs, in the DSP's lane order", () => {
    assert.equal(roleKey("cc", 3), "cc3");
    assert.equal(roleKey("mut", 4), null);
    assert.equal(motLane("cc0"), 0); assert.equal(motLane("cc7"), 7);
});

test("a pattern with a lane has it; cleared", () => {
    const tr = createTrack();
    assert.ok(!anyMotion(tr));
    tr.motion.cc2 = lane([[5, 64]]);
    assert.ok(hasMotion(tr, "cc2") && anyMotion(tr));
    assert.ok(clearMotion(tr, "cc2"));
    assert.ok(!anyMotion(tr) && !clearMotion(tr));
});

test("commands: cleared, then 16-step pieces that have a value", () => {
    const tr = createTrack();
    tr.motion.cc1 = lane([[0, 2], [40, 100]]);
    const c = motionCommands(tr, 7);
    assert.deepEqual(c[0], ["mclr", [7, -1]]);
    assert.equal(c.length, 3);
    assert.deepEqual(c[1][1].slice(0, 5), [7, 1, 0, 2, MOT_NONE]);
    assert.equal(c[1][1].length, 3 + 16);
    assert.deepEqual(c[2][1].slice(0, 4), [7, 1, 32, MOT_NONE]);
});

test("saved sparse; restored checked; older lanes of other kinds dropped", () => {
    const tr = createTrack();
    assert.equal(saveMotion(tr), undefined);
    tr.motion.cc0 = lane([[3, 10]]);
    const s = JSON.parse(JSON.stringify(saveMotion(tr)));
    assert.deepEqual(s, { cc0: [[3, 10]] });
    const back = restoreMotion({ ...s, cc4: [[1, 999], [-1, 2], ["x", 1]], trans: [[0, 2]], evol: [[0, 50]], cc5: [] });
    assert.equal(back.cc0[3], 10);
    assert.equal(back.cc4[1], 127, "clamped");
    assert.deepEqual(Object.keys(back).sort(), ["cc0", "cc4"]);
    assert.deepEqual(restoreMotion(null), {});
});
