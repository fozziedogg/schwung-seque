import { test } from "node:test";
import assert from "node:assert/strict";
import { spiceAt, metric } from "../src/lib/spice.mjs";

const base = { vel: 100, len: 2, nud: 0, cond: 0, prob: 100, rat: 1, rvel: 0 };
const track = (o = {}) => ({ spice: 0, spiceSeed: 3, spiceEnd: 0, start: 0, length: 16, speed: 4,
    steps: Array.from({ length: 64 }, (_, i) => (i % 2 === 0 && i < 16 ? [60] : [])), ...o });
const all = (tr) => Array.from({ length: 16 }, (_, i) => spiceAt(tr, i, tr.steps[i], base));

test("metric: the bar's downbeat, beats, 8ths, the rest (1/16 steps)", () => {
    assert.deepEqual([0, 4, 2, 1, 16].map((k) => metric(k, 6)), [1, 0.75, 0.45, 0.2, 1]);
});

test("0 = as written; the same seed = the same spice", () => {
    const tr = track();
    for (const s of all(tr)) { const { notes, ...v } = s; assert.deepEqual(v, base); }
    const hot = track({ spice: 90 });
    assert.deepEqual(all(hot), all(hot));
    assert.notDeepEqual(all(hot), all(track({ spice: 90, spiceSeed: 4 })), "another seed: other spice");
});

test("FEEL (low): accents on the beat, softer off it; nothing added", () => {
    const s = all(track({ spice: 20 }));
    assert.ok(s[0].vel > 100 && s[4].vel > 100, "beats louder");
    assert.equal(s[2].vel, 100, "8ths as written");
    assert.ok(s.every((x, i) => x.notes.length === (i % 2 === 0 ? 1 : 0) && x.rat === 1), "no notes or ratchets yet");
});

test("high: ratchets, ghost notes and fills appear; pitches only ever repeat the note before", () => {
    let rats = 0, added = 0;
    for (let seed = 1; seed <= 20; seed++) {
        const tr = track({ spice: 100, spiceSeed: seed });
        all(tr).forEach((x, i) => {
            if (x.rat > 1) rats++;
            if (!tr.steps[i].length && x.notes.length) { added++; assert.deepEqual(x.notes, [60]); }
        });
    }
    assert.ok(rats > 20 && added > 10, rats + " ratchets, " + added + " added");
});

test("FOCUS (Shift): at 100 the ornaments / syncopation / drops gather at the loop's end", () => {
    let early = 0, late = 0;
    for (let seed = 1; seed <= 40; seed++) {
        all(track({ spice: 70, spiceEnd: 100, spiceSeed: seed })).forEach((x, i) => {
            const changed = x.rat > 1 || x.nud !== 0 || (i % 2 === 1 && x.notes.length);
            if (changed) { if (i < 8) early++; else late++; }
        });
    }
    assert.ok(late > early * 3, early + " early, " + late + " late");
});

test("outside the loop: untouched", () => {
    const tr = track({ spice: 100, start: 0, length: 8 });
    const { notes, ...v } = spiceAt(tr, 12, [60], base);
    assert.deepEqual(v, base);
});
