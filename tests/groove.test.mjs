import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAgr, shortName, grooveGrid, grooveList, grooveCommands, validGroove, BUILTIN_GROOVES, GROOVE_MAX } from "../src/lib/groove.mjs";

/* A made-up groove in Live's XML layout (not one of Live's own). */
function agr(notes, { end = 4, timing = 100, velocity = 100 } = {}) {
    const ev = notes.map(([t, v]) => `<MidiNoteEvent Time="${t}" Duration="0.1" Velocity="${v}" OffVelocity="64" IsEnabled="true" />`).join("\n");
    return `<?xml version="1.0" encoding="UTF-8"?>
<Ableton><Groove><Clip><Value><MidiClip><CurrentEnd Value="${end}" /><VelocityAmount Value="0" />
<Notes>${ev}</Notes></MidiClip></Value></Clip>
<Grid Value="3" /><QuantizationAmount Value="0" /><TimingAmount Value="${timing}" /><RandomAmount Value="0" /><VelocityAmount Value="${velocity}" />
</Groove></Ableton>`;
}

test("grid from the name: 16ths / 8ths / 4ths; triplets, 32nds and none: null", () => {
    assert.equal(grooveGrid("Funk Modern 16ths"), 0.25);
    assert.equal(grooveGrid("Cha-Cha-Cha Shaker 8ths 127 bpm"), 0.5);
    assert.equal(grooveGrid("Utility Push Two and Four 4ths"), 1);
    assert.equal(grooveGrid("Swing 32nds 66"), null);
    assert.equal(grooveGrid("Quantize 16T"), null);
    assert.equal(grooveGrid("Something"), null);
});

test("an .agr's notes become nudges (24ths of a 16th) and accents (below the loudest)", () => {
    const g = parseAgr(agr([[0, 120], [0.3, 100], [0.5, 1], [0.7, 120]]), "/x/My Groove 16ths.agr");
    assert.equal(g.name, "MY GROOVE");
    assert.equal(g.len, 16);
    assert.deepEqual(g.nud.slice(0, 4), [0, 5, 0, -5]);      /* 0.05 beat = 0.2 of a 16th = 4.8 -> 5 */
    assert.deepEqual(g.vel.slice(0, 4), [0, -20, 0, 0]);     /* velocity 1: a placeholder, no accent */
    assert.deepEqual(g.nud.slice(4), new Array(12).fill(0)); /* no note: as written */
});

test("Live's own amounts in the file scale it; an 8ths / 4ths groove moves the 16ths on its grid", () => {
    const g = parseAgr(agr([[0, 127], [0.6, 100]], { timing: 50, velocity: 0 }), "Loose 8ths.agr");
    assert.equal(g.nud[2], 5);                               /* 0.1 beat late = 9.6 -> x0.5 */
    assert.deepEqual(g.vel, new Array(16).fill(0));           /* velocity amount 0: no accents */
    const q = parseAgr(agr([[0, 127], [0.95, 127], [2, 127]], { end: 16 }), "Push 4ths.agr");
    assert.equal(q.len, 16);                                 /* 4 bars, notes in bar 1 only: 1 bar */
    assert.equal(q.nud[4], -5);
    assert.equal(q.nud[8], 0);
});

test("names: no tempo, grid or Utility; long clips stop at 2 bars", () => {
    assert.equal(shortName("Hip Hop Subtle 16ths 80 bpm"), "HIP HOP SUBTLE");
    assert.equal(shortName("Swing MPC 3000 16ths 61"), "SWING MPC 3000 61");
    assert.equal(shortName("Utility Push Two and Four 4ths"), "PUSH TWO AND FOUR");
    assert.equal(shortName("Rock Fatback Accent 16ths"), "ROCK FATBACK");
    assert.equal(shortName("Funk Late On The One 16ths"), "FUNK LATE ON THE");
    const notes = []; for (let b = 0; b < 64; b++) notes.push([b * 0.25, 100]);
    assert.equal(parseAgr(agr(notes, { end: 16 }), "x 16ths.agr").len, 32);
});

test("options on top of the file's: accents a third as deep, a name of your own", () => {
    const g = parseAgr(agr([[0, 127], [0.3, 37]]), "x 16ths.agr", { velocity: 35, timing: 50, name: "uk garage" });
    assert.equal(g.name, "UK GARAGE");
    assert.equal(g.vel[1], -31);                             /* -90 x 0.35 = -31.5 */
    assert.equal(g.nud[1], 2);                               /* 4.8 x 0.5 */
});

test("what it cannot read says why", () => {
    assert.match(parseAgr("\xab\x1eVx binary", "a 16ths.agr").error, /binary/);
    assert.match(parseAgr(agr([[0, 100]]), "Quantize 16T.agr").error, /16ths/);
    assert.match(parseAgr(agr([]), "x 16ths.agr").error, /no notes/);
});

test("grooves.json: its grooves (checked, 16 at most) and seque's own, A-Z", () => {
    assert.deepEqual(grooveList(null).map((g) => g.name), BUILTIN_GROOVES.map((g) => g.name).sort());   /* A-Z */
    assert.deepEqual(grooveList("not json"), grooveList(null));
    const zb = { name: "ZED", len: 1, nud: [0], vel: [0] }, ab = { name: "ABC", len: 1, nud: [0], vel: [0] };
    const own = BUILTIN_GROOVES.map((g) => g.name);
    assert.deepEqual(grooveList(JSON.stringify([zb, ab])).map((g) => g.name), ["ABC", "ZED", ...own].sort());
    const one = { name: "mine", len: 2, nud: [0, 40], vel: [0, 30] };
    const got = grooveList(JSON.stringify({ grooves: [one, { name: "" }] }));
    assert.deepEqual(got.find((g) => g.name === "MINE"), { name: "MINE", len: 2, nud: [0, 23], vel: [0, 0] });   /* clamped: accents only soften */
    assert.equal(got.length, own.length + 1);
    const many = Array.from({ length: 20 }, (_, i) => ({ ...one, name: "G" + i }));
    assert.equal(grooveList(JSON.stringify(many)).length, GROOVE_MAX + own.length);
    const same = { name: "GALLOP", len: 1, nud: [3], vel: [0] };   /* (seque's own name) */
    assert.deepEqual(grooveList(JSON.stringify([same])).filter((g) => g.name === "GALLOP"), [same], "a name in both: yours");
    assert.equal(validGroove({ name: "x", len: 40, nud: [], vel: [] }), null);
});

test("engine commands: the table 16 at a time, then on; none: off", () => {
    const g = BUILTIN_GROOVES[0];
    const c = grooveCommands(g, 80);
    assert.deepEqual(c.map(([op, a]) => [op, a[0], a.length]), [["grn", 0, 17], ["grn", 16, 17], ["grl", 0, 17], ["grl", 16, 17], ["grv", 1, 4]]);
    assert.deepEqual(c[4][1], [1, 80, 16, 1]);
    assert.deepEqual(grooveCommands(g, 80, 0)[4][1], [1, 80, 16, 0]);   /* drums only */
    assert.deepEqual(c[0][1].slice(1), g.nud);
    assert.deepEqual(grooveCommands(null, 80), [["grv", [0, 80, 16, 1]]]);
    for (const b of BUILTIN_GROOVES) {                     /* seque's own are valid */
        assert.equal(validGroove(b).nud.join(), b.nud.join()); assert.equal(validGroove(b).vel.join(), b.vel.join());
        assert.ok(b.name.length <= 18, b.name);
    }
    for (const b of BUILTIN_GROOVES) assert.ok(b.nud.every((n) => n >= 0), b.name);   /* none plays early (the tick modes can't) */
});

