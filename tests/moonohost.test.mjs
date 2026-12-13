import { test } from "node:test";
import assert from "node:assert/strict";
import { moonoLockable, moonoLockKey, moonoEng, moonoPanelValue, moonoDelta, createMoonoHost } from "../src/lib/moonohost.mjs";

test("which Moono controls can be automated: the sound's, not Quality or a macro's assignment (its knob value can)", () => {
    assert.ok(moonoLockable("cutoff") && moonoLockable("lfo_amt"));
    assert.ok(!moonoLockable("quality") && !moonoLockable("macro1") && !moonoLockable("nope"));
    assert.ok(moonoLockable("macro1_v"));
    assert.equal(moonoLockKey("cutoff"), "cutoff");   /* (a macro's is its knob's, macro1 -> macro1_v, once the sound registers it) */
});

test("panel <-> engine units round-trip (dial, bipolar, semitones, enum)", () => {
    for (const [k, v] of [["cutoff", 5.5], ["lfo_amt", -2.5], ["osc2_tune", 7], ["lfo_wave", 2]]) {
        assert.equal(moonoPanelValue(k, moonoEng(k, v)), v, k);
    }
    assert.equal(moonoPanelValue("macro1_v", 0.3), 0.3, "a macro knob's lane is in panel units");
});

test("a knob's relative turn: 1..63 up, 65..127 down, 0 / 64 none", () => {
    assert.deepEqual([1, 63, 127, 65, 0, 64].map(moonoDelta), [1, 63, -1, -63, 0, 0]);
});

test("with no Moono screen open: no layer; a Delete hold never fires; locks for a non-MOONO track send nothing", () => {
    const sent = [];
    globalThis.host_module_set_param = (k, v) => sent.push([k, v]);
    const tracks = [{ output: 0, mlocks: { cutoff: [] } }];
    const m = createMoonoHost({ tracks, hold: { held: -1 }, flushOutbox: () => {} });
    assert.equal(m.layer, null);
    assert.equal(m.deleteHeldFor(0), false);
    m.sendLocks(0);
    assert.deepEqual(sent, []);
    delete globalThis.host_module_set_param;
});
