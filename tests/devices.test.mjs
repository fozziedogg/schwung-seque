import { test } from "node:test";
import assert from "node:assert/strict";
import { DEVICES, GENERIC, deviceOf, paramOf, deviceSlots, stepParam, validDevice, deviceList, setDevices, DEVICE_MAX } from "../src/lib/devices.mjs";

const SYNTH = { name: "My Synth", params: [["cut", "Cutoff", 74], ["RES", "RESONANCE", 71], ["MAC1", "MACRO 1", 46, 15]], knobs: ["CUT", "MAC1"] };

test("GENERIC and MOONO, out of the box: plain CC numbers; stepping stops at the ends", () => {
    setDevices([]);
    assert.deepEqual(DEVICES.map((d) => d.id), ["generic", "moono"]);
    assert.equal(paramOf("generic", 74).short, "CC74");
    assert.equal(paramOf("nope", 5).name, "CC 5", "an unknown device: GENERIC");
    assert.equal(stepParam("generic", 74, -1, 1).cc, 75);
    assert.equal(stepParam("generic", 127, -1, 5).cc, 127);
    assert.equal(deviceSlots("generic").length, 8);
});

test("a device from devices.json: names cleaned, channel 1-16 kept as 0-15, knobs filled to 8", () => {
    const d = validDevice(SYNTH);
    assert.equal(d.id, "mysynth"); assert.equal(d.name, "MY SYNTH");
    assert.deepEqual(d.params.map((x) => [x.short, x.name, x.cc, x.ch]), [["CUT", "CUTOFF", 74, -1], ["RES", "RESONANCE", 71, -1], ["MAC1", "MACRO 1", 46, 14]]);
    assert.deepEqual(d.knobs, ["CUT", "MAC1", "RES", "RES", "RES", "RES", "RES", "RES"]);
    setDevices([d]);
    assert.deepEqual(DEVICES.map((x) => x.name), ["GENERIC", "MOONO", "MY SYNTH"]);
    assert.equal(paramOf("mysynth", 46, 14).name, "MACRO 1");
    assert.equal(deviceSlots("mysynth")[1].ch, 14);
    setDevices([]);
});

test("what doesn't make sense is skipped, never an error", () => {
    assert.equal(validDevice(null), null);
    assert.equal(validDevice({ name: "X", params: [] }), null, "no parameters");
    assert.equal(validDevice({ name: "Generic", params: [["A", "A", 1]] }), null, "GENERIC is seque's");
    const d = validDevice({ name: "x", params: [["A", "A", 1], ["A", "DUP SHORT", 2], ["B", "DUP CC", 1], ["C", "BAD CC", 200], ["D", "BAD CH", 3, 17], ["E", "OK", 3, 16], "junk"] });
    assert.deepEqual(d.params.map((x) => x.short), ["A", "E"]);
    assert.ok(d.params.every((x) => x.short.length <= 4 && x.name.length <= 14));
    assert.deepEqual(deviceList("not json"), []);
    assert.deepEqual(deviceList(null), []);
    const many = Array.from({ length: 40 }, (_, i) => ({ name: "D" + i, params: [["A", "A", 1]] }));
    assert.equal(deviceList(JSON.stringify({ devices: many })).length, DEVICE_MAX);
    assert.equal(deviceList(JSON.stringify([SYNTH, SYNTH])).length, 1, "one per id");
    assert.equal(deviceOf("gone"), GENERIC);
});

test("on: \"move\" marks a device for a Move track's slot (a Schwung synth); anything else is USB gear", () => {
    assert.equal(validDevice({ ...SYNTH, on: "move" }).on, "move");
    assert.equal(validDevice(SYNTH).on, "usb", "the default");
    assert.equal(validDevice({ ...SYNTH, on: "MOVE!" }).on, "usb", "only \"move\" counts");
    assert.equal(GENERIC.on, "usb");
});

test("MOONO is built in (made from moono/), offered for MOVE tracks; a devices.json MOONO replaces it", () => {
    setDevices([]);
    const m = deviceOf("moono");
    assert.equal(m.id, "moono"); assert.equal(m.on, "move");
    assert.ok(m.params.length > 60, `${m.params.length} parameters`);
    assert.ok(m.params.some((x) => x.name === "CUTOFF") && m.params.some((x) => x.name === "MOD WHEEL" && x.cc === 1));
    setDevices(deviceList(JSON.stringify({ devices: [{ name: "MOONO", id: "moono", on: "move", params: [["ZZ", "MINE", 3]] }] })));
    assert.equal(DEVICES.filter((d) => d.id === "moono").length, 1);
    assert.equal(deviceOf("moono").params[0].name, "MINE");
    setDevices([]);
});
