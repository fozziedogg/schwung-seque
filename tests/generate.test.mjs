import { test } from "node:test";
import assert from "node:assert/strict";
import { generateLine, GEN_DEFAULTS } from "../src/lib/generate.mjs";
import { findScale, isInScale } from "../src/lib/scales.mjs";

const MAJOR = findScale("Major");

test("the same seed gives the same line; a different seed a different one", () => {
    const a = generateLine(GEN_DEFAULTS, 16, 60, 0, MAJOR);
    assert.deepEqual(generateLine(GEN_DEFAULTS, 16, 60, 0, MAJOR), a);
    assert.notDeepEqual(generateLine({ ...GEN_DEFAULTS, seed: 2 }, 16, 60, 0, MAJOR), a);
    assert.equal(a.length, 16);
});

test("notes stay in the scale and in range; density controls how many play", () => {
    for (let seed = 1; seed < 40; seed++) {
        const g = { dens: 100, range: 7, move: 3, seed };
        const line = generateLine(g, 16, 60, 0, MAJOR);
        assert.ok(line.every((n) => n !== null && isInScale(n, 0, MAJOR) && n >= 60 && n <= 72), String(line));
    }
    assert.ok(generateLine({ ...GEN_DEFAULTS, dens: 0 }, 16, 60, 0, MAJOR).every((n) => n === null));
    const count = (d) => generateLine({ ...GEN_DEFAULTS, dens: d, seed: 7 }, 64, 60, 0, MAJOR).filter((n) => n !== null).length;
    assert.ok(count(25) < count(75));
});

test("MOVE limits the jump between neighbouring steps (in scale steps)", () => {
    const line = generateLine({ dens: 100, range: 14, move: 1, seed: 5 }, 32, 60, 0, MAJOR);
    for (let k = 1; k < line.length; k++) assert.ok(Math.abs(line[k] - line[k - 1]) <= 2, line[k - 1] + " -> " + line[k]);
});

test("DENS only thins or fills one melody: every note of a sparser line plays the same pitch in a denser one", () => {
    for (let seed = 1; seed < 30; seed++) {
        const sparse = generateLine({ ...GEN_DEFAULTS, dens: 30, seed }, 16, 60, 0, MAJOR);
        const dense = generateLine({ ...GEN_DEFAULTS, dens: 70, seed }, 16, 60, 0, MAJOR);
        sparse.forEach((n, k) => { if (n !== null) assert.equal(dense[k], n, "seed " + seed + " step " + k); });
    }
});

test("a pool of notes: the line uses only those, in their octaves, within RNGE", async () => {
    const { generateLine } = await import("../src/lib/generate.mjs");
    const line = generateLine({ dens: 100, range: 5, move: 2, seed: 3 }, 32, 60, 0, 0, [64, 60, 67]);
    const ok = new Set([60, 64, 67, 72, 76, 79]);
    assert.ok(line.every((n) => ok.has(n)), line.join());
    assert.ok(new Set(line).size >= 3, "it moves around the pool");
});

test("RNGE goes to 48 scale steps (49 notes, 7 octaves of a 7-note scale); past MIDI's top: rests", async () => {
    const { generateLine, GEN_LIMITS } = await import("../src/lib/generate.mjs");
    assert.deepEqual(GEN_LIMITS.range, [1, 48]);
    const line = generateLine({ dens: 100, range: 48, move: 7, seed: 5 }, 64, 36, 0, 0);
    const notes = line.filter((n) => n !== null);
    assert.ok(Math.max(...notes) - Math.min(...notes) > 36, "spans more than 3 octaves: " + Math.min(...notes) + "-" + Math.max(...notes));
    assert.ok(notes.every((n) => n >= 36 && n <= 127));
});
