/*
 * Diatonic chords for Chords mode. Pure, unit-tested.
 *
 * A pad's root note is a scale note; its chord stacks every other scale
 * note above it (thirds within the scale): triad = 3 notes, 7th = 4, 9th = 5.
 * Then inversion (lowest notes up an octave) and spread (open voicings).
 */

import { isInScale, KEY_NAMES } from "./scales.mjs";

export const CHORD_SIZES = ["TRIAD", "7TH", "9TH"];
export const SPREADS = ["CLOSE", "OPEN", "WIDE"];
export const STRUM_MAX = 120;     /* ms between a chord's notes */
export const STRUM_STEP = 5;

/* Move a scale note `deg` scale degrees (any note: off-scale snaps first). */
function scaleStep(note, root, scale, deg) {
    let x = note;
    const dir = deg >= 0 ? 1 : -1;
    for (let k = 0; k < Math.abs(deg); k++) {
        do { x += dir; } while (x > -48 && x < 176 && !isInScale(x, root, scale));
    }
    return x;
}

/* The chord's notes before voicing: thirds stacked in the scale. */
export function stackChord(rootNote, root, scale, size) {
    const n = 3 + size;
    const out = [rootNote];
    for (let k = 1; k < n; k++) out.push(scaleStep(rootNote, root, scale, 2 * k));
    return out;
}

/* Voice a stacked chord: inversion i moves the i lowest notes up an octave;
 * spread OPEN raises the 2nd note from the bottom an octave, WIDE also the 4th. */
export function voiceChord(stacked, inversion, spread) {
    let v = stacked.slice();
    const inv = ((inversion % v.length) + v.length) % v.length;
    for (let k = 0; k < inv; k++) v.push(v.shift() + 12);
    if (spread >= 1 && v.length > 2) v[1] += 12;
    if (spread >= 2 && v.length > 3) v[3] += 12;
    v = [...new Set(v)].sort((a, b) => a - b);
    return v.every((n) => n >= 0 && n <= 127) ? v : null;
}

export function buildChord(rootNote, root, scale, size, inversion, spread) {
    return voiceChord(stackChord(rootNote, root, scale, size), inversion, spread);
}

const same = (a, b) => a && b && a.length === b.length && a.every((x, k) => x === b[k]);
/* A step's chord as Chords built it: { rootNote, size, inv, spread }, found
 * by trying the shapes on its notes; a hand-made chord: its lowest in-scale
 * note as a close triad-ish root (size from its note count). */
export function chordShape(notes, root, scale) {
    const ns = [...notes].sort((a, b) => a - b);
    if (!ns.length) return null;
    for (const n of ns) for (const k of [0, -12, -24]) {
        const r = n + k;
        if (r < 0 || !isInScale(r, root, scale)) continue;
        for (let size = 0; size < CHORD_SIZES.length; size++)
            for (let inv = 0; inv <= 2 + size; inv++)
                for (let spread = 0; spread < SPREADS.length; spread++)
                    if (same(buildChord(r, root, scale, size, inv, spread), ns)) return { rootNote: r, size, inv, spread };
    }
    const r = ns.find((n) => isInScale(n, root, scale)) ?? ns[0];
    return { rootNote: r, size: Math.max(0, Math.min(CHORD_SIZES.length - 1, ns.length - 3)), inv: 0, spread: 0 };
}
/* A held step's SIZE / INV / SPRD turned: its chord rebuilt on its own root.
 * -> the new notes, or null (no change / out of range). */
export function reshapeChord(notes, root, scale, what, delta) {
    const c = chordShape(notes, root, scale);
    if (!c || !delta) return null;
    let { size, inv, spread } = c;
    if (what === "size") { size = Math.max(0, Math.min(CHORD_SIZES.length - 1, size + delta)); inv = Math.min(inv, 2 + size); }
    else if (what === "inv") inv = Math.max(0, Math.min(2 + size, inv + delta));
    else spread = Math.max(0, Math.min(SPREADS.length - 1, spread + delta));
    if (size === c.size && inv === c.inv && spread === c.spread) return null;
    return buildChord(c.rootNote, root, scale, size, inv, spread);
}

/* A name for a stacked chord, from its intervals above the root: "Dm7", "Bdim", "Cmaj9". */
export function chordName(stacked) {
    const r = stacked[0];
    const iv = stacked.map((n) => (n - r + 120) % 12);
    const third = iv[1], fifth = iv[2], seventh = iv[3], ninth = iv[4];
    let q;
    if (third === 4 && fifth === 7) q = "";
    else if (third === 3 && fifth === 7) q = "m";
    else if (third === 3 && fifth === 6) q = "dim";
    else if (third === 4 && fifth === 8) q = "aug";
    else if (third === 2 && fifth === 7) q = "sus2";
    else if (third === 5 && fifth === 7) q = "sus4";
    else q = "?";
    let name = q;
    if (seventh !== undefined) {
        const ext = ninth !== undefined ? "9" : "7";
        if (q === "" && seventh === 11) name = "maj" + ext;
        else if (q === "" && seventh === 10) name = ext;
        else if (q === "m" && seventh === 10) name = "m" + ext;
        else if (q === "m" && seventh === 11) name = "m(maj" + ext + ")";
        else if (q === "dim" && seventh === 10) name = "m" + ext + "b5";
        else if (q === "dim" && seventh === 9) name = "dim" + ext;
        else name = q + (seventh === 11 ? "maj" : "") + ext;
        if (ninth !== undefined && ninth !== 2) name += ninth === 1 ? "(b9)" : "(#9)";
    }
    return KEY_NAMES[((r % 12) + 12) % 12] + name;
}
