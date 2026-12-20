import { test } from "node:test";
import assert from "node:assert/strict";
import { moveTrackOf, moveOwn, OUT_CHOICES, outChoice, trackType, typeChoices, deviceChoices, deviceLabels, deviceShown, deviceChoice } from "../src/lib/outputs.mjs";
import { createTrack, OUT_MOONO } from "../src/lib/model.mjs";
import { MODE_DRUM, MODE_NOTES } from "../src/lib/knobview.mjs";
import { TYPE_MEL, TYPE_DRUM, TYPE_KIT } from "../src/lib/drum.mjs";
import { setDevices, validDevice } from "../src/lib/devices.mjs";

const track = (o) => Object.assign(createTrack(), o);

test("Output: MOVE T1-4, USB 1-16, MOONO, DROMO, and each track finds its own entry", () => {
    assert.equal(OUT_CHOICES.length, 22);
    assert.deepEqual([OUT_CHOICES[0].label, OUT_CHOICES[4].label, OUT_CHOICES[19].label, OUT_CHOICES[20].label, OUT_CHOICES[21].label], ["MOVE T1", "USB 1", "USB 16", "MOONO", "DROMO"]);
    for (const [i, c] of OUT_CHOICES.entries()) {
        const tr = track({ output: c.out, midiCh: c.ch < 0 ? 0 : c.ch, dfam: c.dfam ? 1 : 0 });
        assert.equal(outChoice(tr), i, c.label);
    }
});

test("Move track: only a MOVE output on channels 1-4; Move's own instrument unless a device sits in its slot", () => {
    assert.equal(moveTrackOf(track({ output: 1, midiCh: 2 })), 2);
    assert.equal(moveTrackOf(track({ output: 1, midiCh: 7 })), -1);
    assert.equal(moveTrackOf(track({ output: 0, midiCh: 2 })), -1);
    assert.equal(moveOwn(track({ output: 1, mdev: 0 })), true);
    assert.equal(moveOwn(track({ output: 1, mdev: 1 })), false);
    assert.equal(moveOwn(track({ output: 0 })), false);
});

test("Type: MEL / DRUM / KIT on every output (MOONO: no KIT); a Move kit is Drum mode", () => {
    assert.equal(trackType(track({ output: 0, mode: MODE_NOTES })), TYPE_MEL);
    assert.equal(trackType(track({ output: 0, mode: MODE_DRUM, dtype: TYPE_DRUM })), TYPE_DRUM);
    assert.equal(trackType(track({ output: 0, mode: MODE_DRUM, dtype: TYPE_KIT })), TYPE_KIT);
    assert.equal(trackType(track({ output: 1, mode: MODE_DRUM, dtype: TYPE_MEL })), TYPE_KIT);
    assert.equal(trackType(track({ output: 1, mode: MODE_NOTES, dtype: TYPE_KIT })), TYPE_DRUM, "MOVE, not Drum mode: at most DRUM");
    assert.deepEqual(typeChoices(track({ output: OUT_MOONO })), ["MEL", "DRUM"]);
    assert.deepEqual(typeChoices(track({ output: 1 })), ["MEL", "DRUM", "KIT"]);
});

test("Device: the output's own devices (and the track's), MOVE for generic on a Move slot; hidden on MOONO and a Move kit", () => {
    setDevices([validDevice({ name: "Rack", on: "move", params: [["CUT", "CUTOFF", 74]] }), validDevice({ name: "Synth", params: [["CUT", "CUTOFF", 74]] })]);
    const usb = track({ output: 0, device: "generic" }), mv = track({ output: 1, mdev: 0, device: "synth" });
    assert.ok(!deviceChoices(usb).some((d) => d.id === "rack"), "a Move-slot device isn't offered on USB");
    assert.ok(deviceChoices(usb).some((d) => d.id === "synth"));
    assert.deepEqual(deviceLabels(mv), ["MOVE", "MOONO", "RACK", "SYNTH"], "Move-slot devices (the built-in MOONO is one), and the track's own (old project) too");
    assert.equal(deviceChoice(mv), 0, "Move's own instrument: MOVE, whatever device is stored");
    mv.mdev = 1; mv.device = "rack";
    assert.equal(deviceLabels(mv)[deviceChoice(mv)], "RACK");
    assert.equal(deviceShown(usb), true);
    assert.equal(deviceShown(track({ output: OUT_MOONO })), false);
    assert.equal(deviceShown(track({ output: 1, mode: MODE_DRUM })), false);
    setDevices([]);
});
