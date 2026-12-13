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

import { validValues, ccText, ccBar, ccTurn, ccDefault, ccIsChoice, optOf, optValue, deviceEntry, slotFor } from "../src/lib/devices.mjs";

test("a parameter's values: bipolar, a range, choices (even or at the chart's values), a default; odd ones ignored", () => {
    assert.deepEqual(validValues({ bi: true }), { kind: "bi", def: null });
    assert.deepEqual(validValues({ min: -24, max: 24, unit: "st" }), { kind: "range", min: -24, max: 24, unit: "ST", def: null });
    assert.deepEqual(validValues({ opts: ["saw", "square wave", "tri"] }), { kind: "opts", opts: ["SAW", "SQUARE W", "TRI"], at: null, def: null });
    assert.deepEqual(validValues({ opts: ["A", "B"], at: [0, 64], def: 64 }).at, [0, 64]);
    assert.equal(validValues({ opts: ["A", "B"], at: [64, 0] }).at, null, "at must climb: then even");
    assert.equal(validValues({ opts: ["A"] }), null, "one choice isn't a choice");
    assert.equal(validValues({ min: 5, max: 5 }), null);
    assert.deepEqual(validValues({ def: 0 }), { kind: "plain", def: 0 });
    for (const bad of [null, 3, "bi", [], {}, { bi: "yes" }, { def: 200 }]) assert.equal(validValues(bad), null, JSON.stringify(bad));
});

test("shown in the device's terms; bars centred where they should be", () => {
    const v = (spec) => ({ v: validValues(spec) });
    const plain = { v: null }, bi = v({ bi: true }), st = v({ min: -24, max: 24, unit: "st" }), pct = v({ min: 0, max: 100, unit: "%" }), fine = v({ min: 0, max: 1 });
    assert.equal(ccText(plain, 100), "100");
    assert.deepEqual([0, 64, 127].map((x) => ccText(bi, x)), ["-64", "0", "+63"]);
    assert.deepEqual([0, 64, 127].map((x) => ccText(st, x)), ["-24 ST", "0 ST", "+24 ST"]);
    assert.equal(ccText(pct, 127), "100 %");
    assert.equal(ccText(fine, 64), "0.5", "a small range: a decimal");
    assert.deepEqual(ccBar(bi, 64), { kind: "bi", frac: 0 });
    assert.equal(ccBar(st, 0).kind, "bi"); assert.equal(ccBar(st, 0).frac, -1);
    assert.equal(ccBar(pct, 127).kind, "uni");
    assert.deepEqual(ccBar(plain, 127), { kind: "uni", frac: 1 });
});

test("choices: even shares (sent from the middle), or the chart's exact values; turning steps one at a time", () => {
    const even = { v: validValues({ opts: ["SAW", "SQR", "TRI"] }) }, at = { v: validValues({ opts: ["SAW", "SQR", "TRI"], at: [0, 1, 2] }) };
    assert.deepEqual([0, 42, 43, 85, 86, 127].map((x) => ccText(even, x)), ["SAW", "SAW", "SQR", "SQR", "TRI", "TRI"]);
    assert.deepEqual([0, 1, 2].map((i) => optValue(even, i)), [21, 64, 106]);
    assert.deepEqual([0, 1, 2].map((i) => optValue(at, i)), [0, 1, 2], "the chart's values, as they are");
    assert.equal(optOf(at, 100), 2, "past the last: the last");
    assert.equal(ccTurn(even, 21, 1), 64); assert.equal(ccTurn(even, 64, -5), 21, "one at a time, whatever the turn");
    assert.equal(ccTurn(even, 106, 1), 106, "the ends hold");
    assert.equal(ccTurn({ v: null }, 126, 5), 127);
    assert.ok(ccIsChoice(even)); assert.ok(!ccIsChoice({ v: validValues({ bi: true }) }));
});

test("defaults: def, else a choice's first, else 64; a knob starts there", () => {
    assert.equal(ccDefault({ v: validValues({ def: 0 }) }), 0);
    assert.equal(ccDefault({ v: validValues({ opts: ["A", "B"] }) }), 31, "the middle of 0-63");
    assert.equal(ccDefault({ v: validValues({ bi: true }) }), 64);
    assert.equal(ccDefault({ v: null }), 64);
    assert.equal(slotFor({ cc: 1, ch: -1, name: "X", short: "X", v: validValues({ def: 10 }) }).val, 10);
});

test("devices.json lines with values (after the CC or the channel), and back again unchanged", () => {
    const src = { name: "Gear", params: [["DET", "DETUNE", 94, { bi: true }], ["WAV", "WAVE", 70, 2, { opts: ["SAW", "SQR"], at: [0, 64] }], ["CUT", "CUTOFF", 74]], knobs: ["CUT"] };
    const d = validDevice(src);
    assert.equal(d.params[0].v.kind, "bi"); assert.equal(d.params[0].ch, -1);
    assert.equal(d.params[1].ch, 1); assert.deepEqual(d.params[1].v.at, [0, 64]);
    assert.equal(d.params[2].v, null);
    const e = deviceEntry(d);
    assert.deepEqual(e.params, [["DET", "DETUNE", 94, { bi: true }], ["WAV", "WAVE", 70, 2, { opts: ["SAW", "SQR"], at: [0, 64] }], ["CUT", "CUTOFF", 74]]);
    assert.deepEqual(validDevice(e), d, "round trip");
    assert.equal(DEVICE_MAX, 16);
});

test("a parameter's section (from its chart) kept, with or without values, and written back", () => {
    const d = validDevice({ name: "Box", params: [["SPD", "SPEED", 46, { sec: "disc" }], ["LVL", "LEVEL", 46, 16, { sec: "Mix", bi: true }], ["CUT", "CUTOFF", 74]] });
    assert.equal(d.params[0].sec, "DISC"); assert.equal(d.params[0].v, null);
    assert.equal(d.params[1].sec, "MIX"); assert.equal(d.params[1].v.kind, "bi");
    assert.equal(d.params[2].sec, undefined);
    assert.deepEqual(deviceEntry(d).params, [["SPD", "SPEED", 46, { sec: "DISC" }], ["LVL", "LEVEL", 46, 16, { sec: "MIX", bi: true }], ["CUT", "CUTOFF", 74]]);
    assert.deepEqual(validDevice(deviceEntry(d)), d);
});
