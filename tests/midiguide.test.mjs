import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, csvRecords, usageValues, shortName, longName, midiguideDevice, midiguideIndex, midiguideUrl, notesChannel, midiguideSections, sectionClashes, profileName } from "../src/lib/midiguide.mjs";
import { validDevice } from "../src/lib/devices.mjs";

/* An invented device in midi.guide's format (not midi.guide's data). */
const HEAD = "manufacturer,device,section,parameter_name,parameter_description,cc_msb,cc_lsb,cc_min_value,cc_max_value,cc_default_value,nrpn_msb,nrpn_lsb,nrpn_min_value,nrpn_max_value,nrpn_default_value,orientation,notes,usage";
const row = (section, name, cc, orient = "0-based", usage = "", def = "") => ["Acme", "Box 9", section, name, "", cc, "", 0, 127, def, "", "", "", "", "", orient, "", usage].map((x) => (/[",\n]/.test(String(x)) ? '"' + String(x).replace(/"/g, '""') + '"' : x)).join(",");
const CSV = [HEAD,
    row("Global", "Bank select", 0),
    row("Filter", "Filter cutoff", 74, "0-based", "", 127),
    row("Filter", "Filter resonance", 71),
    row("Oscillator 1", "Oscillator 1 waveform", 70, "0-based", "0-31: Saw; 32-63: Square; 64-95: Triangle; 96-127: Sine"),
    row("Oscillator 2", "Oscillator 2 detune", 94, "centered"),
    row("Keyboard", "Transpose", 30, "centered", "0~127: -12 to +12 semitones"),
    row("Amp envelope", "Attack", 73),
    row("Filter envelope", "Attack", 75),
    row("Reserved", "Mystery", 90),
    row("FX", "Delay feedback, wet", 91),
    row("Filter", "Filter cutoff again", 74),
    ["Acme", "Box 9", "NRPN", "Fine thing", "", "", "", "", "", "", 3, 1, 0, 16383, "", "0-based", "", ""].join(","),
].join("\r\n") + "\r\n";

test("CSV: quotes, doubled quotes, commas and line breaks inside quotes, CRLF", () => {
    assert.deepEqual(parseCsv('a,"b,c","say ""hi""",d\r\n1,"two\nlines",3,4\n'), [["a", "b,c", 'say "hi"', "d"], ["1", "two\nlines", "3", "4"]]);
    assert.deepEqual(csvRecords("X,Y\n1,2\n"), [{ x: "1", y: "2" }]);
    assert.deepEqual(parseCsv(""), []);
});

test("usage: choices with their CC values, a range in words, anything else nothing", () => {
    assert.deepEqual(usageValues("0-63: Off; 64-127: On"), { opts: ["OFF", "ON"], at: [0, 64] });
    assert.deepEqual(usageValues("0: Saw; 1: Square; 2: Triangle"), { opts: ["SAW", "SQUARE", "TRIANGLE"], at: [0, 1, 2] });
    assert.deepEqual(usageValues("0~127: -12 to +13 semitones"), { min: -12, max: 13, unit: "ST" });
    assert.deepEqual(usageValues("0~127: 0 to 100 %"), { min: 0, max: 100, unit: "%" });
    assert.equal(usageValues("0~127: Filter cutoff"), null, "a sweep without numbers: plain");
    assert.equal(usageValues(""), null);
    assert.equal(usageValues("64-127: On; 0-63: Off").opts[0], "OFF", "sorted by value");
    assert.equal(usageValues("whatever"), null);
    assert.equal(usageValues("0: A"), null, "one choice isn't a choice");
});

test("knob names: what it is, short; whose it is as a letter; the obvious ones bare", () => {
    const sn = (n, sec, o) => shortName(n, sec, o);
    assert.equal(sn("Filter cutoff"), "CUT");
    assert.equal(sn("Resonance", "Filter"), "RES");
    assert.equal(sn("Filter envelope amount"), "FENV", "an amount is about the thing before it");
    assert.equal(sn("Filter envelope attack"), "FATK");
    assert.equal(sn("Decay", "Amp envelope"), "ADEC", "the section says whose");
    assert.equal(sn("Amplifier envelope release"), "AREL");
    assert.equal(sn("VCA ENV Sustain"), "ASUS");
    assert.equal(sn("Attack time"), "ATK");
    assert.equal(sn("Oscillator 1 octave"), "O1OC");
    assert.equal(sn("Oscillator 1 octave", "", { bareNumbers: true }), "1OCT", "only oscillators are numbered: the number's enough");
    assert.equal(sn("OSC2 Shape"), "O2SH", "OSC2 is OSC 2");
    assert.equal(sn("Depth LFO 1"), "L1DP", "the numbered thing first");
    assert.equal(sn("Pitch bend up amount"), "PBUP");
    assert.equal(sn("Glide on"), "GLON", "a switch");
    assert.equal(sn("Glide time"), "GLID");
});

test("long names: the usual short forms, then squeezed, never cut mid-word", () => {
    assert.equal(longName("Filter envelope attack"), "FILT ENV ATK");
    assert.equal(longName("Amplifier envelope velocity amount"), "AMP VEL AMT");
    assert.equal(longName("Osc 1 LFO 1 depth"), "OSC1 LFO1 DPTH");
    assert.equal(longName("Type", "Filter"), "FILT TYPE", "a lone word gets whose");
    assert.equal(longName("Hold pedal/sustain"), "HOLD PEDAL SUS");
    for (const n of ["Oscillator 2 beat frequency", "Modulation 1 programmable destination amount", "ARP/SEQ rate (free)"]) assert.ok(longName(n).length <= 14, n);
});

test("clashes: the next sensible name, a number only as a last resort", () => {
    const rows = [["Filter", "Filter envelope amount", 20], ["Filter", "Filter keyboard amount", 21], ["Glide", "Glide on", 22], ["Glide", "Glide time", 23],
        ["Mod", "Mod 1 pitch destination", 24], ["Mod", "Mod 1 pitch amount", 25]];
    const { device } = midiguideDevice([HEAD, ...rows.map(([sec, n, cc]) => row(sec, n, cc))].join("\n"));
    assert.deepEqual(device.params.map((p) => p[0]), ["FENV", "FKEY", "GLON", "GLID", "1PDS", "1PIT"], "(only MOD is numbered here: the number is enough)");
});

test("a device from its CSV: CCs only, no bank select / duplicates / reserved; values, defaults, unique names; seque takes it as it is", () => {
    const { device, skipped, maker, model } = midiguideDevice(CSV);
    assert.equal(maker, "Acme"); assert.equal(model, "Box 9");
    assert.equal(device.name, "BOX 9"); assert.equal(device.id, undefined, "the id comes from the name (two profiles from one chart)");
    const by = Object.fromEntries(device.params.map((p) => [p[2], p]));
    assert.deepEqual(Object.keys(by).map(Number).sort((a, b) => a - b), [30, 70, 71, 73, 74, 75, 91, 94]);
    assert.equal(skipped, 4, "bank select, reserved, CC 74 again, NRPN only");
    assert.deepEqual(by[74][3], { def: 127, sec: "FILTER" });
    assert.deepEqual(by[70][3], { opts: ["SAW", "SQUARE", "TRIANGLE", "SINE"], at: [0, 32, 64, 96], sec: "OSCILLATOR 1" });
    assert.deepEqual(by[94][3], { bi: true, sec: "OSCILLATOR 2" });
    assert.deepEqual(by[30][3], { min: -12, max: 12, unit: "ST", sec: "KEYBOARD" }, "and its section kept");
    assert.notEqual(by[73][1], by[75][1], "two Attacks: told apart by their section");
    assert.equal(new Set(device.params.map((p) => p[0])).size, device.params.length, "4-letter names unique");
    assert.equal(device.knobs.length, 8);
    assert.deepEqual(device.knobs.slice(0, 2), [by[74][0], by[71][0]], "cutoff and resonance first");
    const v = validDevice(device);
    assert.ok(v, "a valid seque device");
    assert.equal(v.params.length, device.params.length, "nothing dropped by seque's own check");
    assert.equal(v.params.find((p) => p.cc === 70).v.kind, "opts");
});

test("the file list: the CSVs by maker and model, no template; URLs encoded", () => {
    const tree = { tree: [
        { path: "Moog", type: "tree" }, { path: "Moog/Sub 37.csv", type: "blob" }, { path: "Acme/Box 9.csv", type: "blob" },
        { path: "template.csv", type: "blob" }, { path: "README.md", type: "blob" }, { path: "Acme/docs/x.csv", type: "blob" },
    ] };
    assert.deepEqual(midiguideIndex(tree), [{ maker: "Acme", model: "Box 9", path: "Acme/Box 9.csv" }, { maker: "Moog", model: "Sub 37", path: "Moog/Sub 37.csv" }]);
    assert.deepEqual(midiguideIndex("nope"), []);
    assert.equal(midiguideUrl("Moog/Sub 37.csv"), "https://raw.githubusercontent.com/pencilresearch/midi/main/Moog/Sub%2037.csv");
});

/* An invented box with three engines on the same CCs, an effect, a "General" set and a mixer on channel 16. */
const rowN = (section, name, cc, notes = "") => ["Acme", "Box 9", section, name, "", cc, "", 0, 127, "", "", "", "", "", "", "0-based", notes, ""].join(",");
const MULTI = [HEAD,
    rowN("GRAIN", "Speed", 46), rowN("GRAIN", "Size", 47),
    rowN("LOOP", "Speed", 46), rowN("LOOP", "Length", 47),
    rowN("SYNTH", "Pitch", 46), rowN("SYNTH", "Tone", 48),
    rowN("FX", "Delay", 60),
    rowN("MIX", "Track 1 level", 46, "Channel 16"), rowN("MIX", "Main level", 61, "Channel 16"),
].join("\n");

test("a row's channel from its notes; none: the track's", () => {
    assert.equal(notesChannel("Channel 16"), 16);
    assert.equal(notesChannel("Sent on ch. 3 only"), 3);
    assert.equal(notesChannel("ch 17"), 0);
    assert.equal(notesChannel(""), 0);
});

test("sections: which share CCs (alternatives), a first pick of one of each, a name from it", () => {
    const info = midiguideSections(MULTI);
    assert.deepEqual(info.sections.map((x) => [x.name, x.n, x.clash]), [
        ["GRAIN", 2, ["LOOP", "SYNTH"]], ["LOOP", 2, ["GRAIN", "SYNTH"]], ["SYNTH", 2, ["GRAIN", "LOOP"]], ["FX", 1, []], ["MIX", 2, []]]);
    assert.deepEqual(info.pick, ["GRAIN", "FX", "MIX"], "MIX: same CC 46, but on channel 16: no clash");
    assert.equal(profileName(info, info.pick), "BOX 9 GRAIN");
    assert.equal(profileName(info, ["LOOP", "FX"]), "BOX 9 LOOP");
    assert.equal(profileName(info, ["FX"]), "BOX 9");
    assert.deepEqual(sectionClashes(info, ["GRAIN", "SYNTH", "FX"]), [["GRAIN", "SYNTH"]]);
    assert.deepEqual(sectionClashes(info, info.pick), []);
});

test("a General set is the first pick among its alternatives", () => {
    const t = [HEAD, rowN("Synth: Kick", "Tune", 17), rowN("Synth: General", "Param 1", 17), rowN("Synth: Snare", "Tone", 17)].join("\n");
    assert.deepEqual(midiguideSections(t).pick, ["Synth: General"]);
});

test("a device from some sections; channel-16 rows keep their channel; starting knobs on the track's channel", () => {
    const { device } = midiguideDevice(MULTI, { sections: ["LOOP", "FX", "MIX"] });
    assert.deepEqual(device.params.map((p) => p[p.length - 1].sec), ["LOOP", "LOOP", "FX", "MIX", "MIX"]);
    assert.deepEqual(device.params.map((p) => p.slice(1, typeof p[3] === "number" ? 4 : 3)),
        [["SPEED", 46], ["LENGTH", 47], ["DELAY", 60], ["TRACK 1 LVL", 46, 16], ["MAIN LVL", 61, 16]]);
    assert.ok(!device.knobs.slice(0, 3).some((k) => device.params.find((p) => p[0] === k)[3] === 16), "the track's own first");
    assert.ok(validDevice(device), "seque takes it (CC 46 twice: on two channels)");
    assert.equal(validDevice(device).params.length, 5);
    assert.equal(midiguideDevice(MULTI).device.params.length, 6, "all sections: the first of each CC + channel");
});
