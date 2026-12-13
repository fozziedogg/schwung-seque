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

/* ---- Chord types, voice leading and bass (Orchid-style playing) ----
 *
 * Chords mode's top pad row holds 7 chord-type buttons and LEAD; held,
 * a type colours the chords played (nothing held: plain triads). Held while a chord pad
 * is played, they change that chord, staying in key: every note comes from
 * the scale, except with BORROW, which swaps in the one outside chord songs
 * most often use on that degree. Extensions that would sit a half step
 * above a chord tone are swapped for a better one, so nothing clashes.
 */
export const COLOURS = ["SUS2", "SUS4", "6", "7", "9", "ADD9", "BORROW"];
export const COLOUR_PAD0 = 24;               /* the top row: pads 24-30 */
export const LEAD_PAD = 31;                  /* the top row's last pad: LEAD (voice leading) on / off */
/* The top row's colours (Move palette hues no track uses; dim idle, full held / on):
 * SUS Teal Green, 6 / 7 / 9 / ADD9 Vivid Yellow (Chords' own), BORROW rose. LEAD: pulsing white on, dark off. */
export const COLOUR_HUES = { SUS2: 12, SUS4: 12, 6: 7, 7: 7, 9: 7, ADD9: 7, BORROW: 24 };
export const HOLDS = ["OFF", "ON"];
export const BASSES = ["OFF", "1 OCT DOWN", "2 OCT DOWN"];
export const VOICE_LEAD = -1;                /* chordInv: voice leading (else a fixed inversion) */
const UPPER_MAX = 5;                         /* the chord's own notes; the bass makes 6 (the DSP's pad limit) */

const pcOf = (n) => ((n % 12) + 12) % 12;

/* The chord on a scale note, with the held colours.
 * size: SIZE's default (triad / 7th / 9th), used when no 6 / 7 / 9 / ADD9 is held.
 * -> { ints: intervals above the root ([0, 3rd, 5th, ...]), name: "Dm7" } */
export function colourChord(rootNote, root, scale, size, colours = []) {
    const has = (c) => colours.includes(c);
    const iv = (deg) => scaleStep(rootNote, root, scale, deg) - rootNote;
    let third = iv(2), fifth = iv(4), sixth = iv(5), seventh = iv(6), ninth = iv(8) - 12;
    let second = iv(1), fourth = iv(3);
    let force7 = false;
    if (has("BORROW")) {
        const major = third === 4 && fifth === 7;
        if (major && pcOf(rootNote - root) === 0) force7 = true;           /* I -> I7, heading to IV */
        else if (major) third = 3;                                         /* IV -> iv, V -> v: borrowed minor */
        else { third = 4; force7 = true; }                                 /* ii -> II7, vi -> VI7, vii -> VII7: secondary dominants */
        fifth = 7; seventh = 10; sixth = 9; ninth = 2; second = 2; fourth = 5;
    }
    let sus = "";
    if (fifth === 7) {                                                     /* sus: only on a perfect fifth, never a tritone */
        const s4 = fourth === 5, s2 = second === 2;
        if (has("SUS4") && (s4 || s2)) sus = s4 ? "sus4" : "sus2";
        else if (has("SUS2") && (s2 || s4)) sus = s2 ? "sus2" : "sus4";
    }
    const explicit = has("6") || has("7") || has("9") || has("ADD9");
    let want6 = has("6");
    let want7 = has("7") || (has("9") && !has("6")) || force7 || (!explicit && size >= 1);
    const want9 = has("9") || has("ADD9") || (!explicit && size >= 2);
    if (want6 && (fifth !== 7 || sixth - fifth === 1)) { want6 = false; want7 = true; }   /* b6 over the 5th, or a dim chord: the 7th instead */
    const q = third === 4 && fifth === 7 ? "" : third === 3 && fifth === 7 ? "m" : third === 3 && fifth === 6 ? "dim" : third === 4 && fifth === 8 ? "aug" : "";
    let ext9 = want9 ? ninth + 12 : -1, eleven = false;
    if (want9 && (ninth === 1 || (ninth === 3 && third === 4))) {          /* b9 / #9: the 11th instead, if it doesn't rub the 3rd */
        ext9 = fourth - third === 1 || sus === "sus4" ? -1 : fourth + 12;
        eleven = ext9 > 0;
    }
    if (sus) third = sus === "sus4" ? fourth : second;
    const out = [0, third, fifth];
    if (want6) out.push(sixth);
    if (want7) out.push(seventh);
    if (ext9 > 0) out.push(ext9);
    /* one of each pitch class (SUS2 + ADD9 share one); too many: drop the 5th */
    const seen = new Set(), ints = [];
    for (const i of out) if (!seen.has(pcOf(i))) { seen.add(pcOf(i)); ints.push(i); }
    while (ints.length > UPPER_MAX) ints.splice(ints.indexOf(fifth), 1);
    /* the name */
    const nine = ext9 > 0 && !eleven;
    let name;
    if (want7) {
        const top = nine ? "9" : "7";
        if (q === "" && seventh === 11) name = "maj" + top;
        else if (q === "m" && seventh === 11) name = "m(maj" + top + ")";
        else if (q === "dim" && seventh === 10) name = "m" + top + "b5";
        else if (q === "dim" && seventh === 9) name = "dim7";
        else name = q + top;
    } else if (want6) name = q + (nine ? "6/9" : "6");
    else name = q + (nine ? "add9" : "");
    if (eleven) name += want7 ? "(11)" : "add11";
    if (sus) name = name.replace(/^m(?!aj)/, "") + sus;
    return { ints, name: KEY_NAMES[pcOf(rootNote)] + name };
}
export function chordIntervals(rootNote, root, scale, size, colours) { return colourChord(rootNote, root, scale, size, colours).ints; }

/* Close voicings of the intervals on rootNote: every inversion, at the
 * octaves that keep its lowest note in the pad row's register (anchor: the
 * row's first note), so a row's chords lead into each other. */
function closeVoicings(rootNote, ints, anchor) {
    const pcs = ints.map((i) => rootNote + i);
    const out = [];
    for (let k = 0; k < pcs.length; k++) {
        const order = pcs.slice(k).concat(pcs.slice(0, k));
        const v = [order[0]];
        for (let j = 1; j < order.length; j++) {
            let n = order[j];
            while (n <= v[j - 1]) n += 12;
            while (n - 12 > v[j - 1]) n -= 12;
            v.push(n);
        }
        for (let o = -3; o <= 3; o++) {
            const w = v.map((n) => n + 12 * o);
            if (w[0] >= anchor - 5 && w[0] <= anchor + 9) out.push({ inv: k, v: w });
        }
    }
    return out;
}

function spreadOut(v, spread) {
    const w = v.slice();
    if (spread >= 1 && w.length > 2) w[1] += 12;
    if (spread >= 2 && w.length > 3) w[3] += 12;
    return [...new Set(w)].sort((a, b) => a - b);
}

/* How far a chord's voices move from the last chord: each note to its
 * nearest, both ways, and the top line counted again (the ear follows it). */
export function voiceDistance(a, b) {
    const near = (n, set) => Math.min(...set.map((x) => Math.abs(x - n)));
    return a.reduce((s, n) => s + near(n, b), 0) + b.reduce((s, n) => s + near(n, a), 0)
        + Math.abs(a[a.length - 1] - b[b.length - 1]);
}

/* The voicing for a chord: with prev (the last chord played), the inversion
 * that moves least; without, root position. Low chords open up so they don't
 * get muddy. -> sorted notes, or null if out of MIDI range. */
export function leadVoicing(rootNote, ints, prev, spread, anchor = rootNote) {
    if (!prev || !prev.length) return voiceChord(ints.map((i) => rootNote + i), 0, spread);
    let best = null, bestScore = Infinity;
    for (const c of closeVoicings(rootNote, ints, anchor)) {
        const s = c.v[0] < 48 && spread === 0 ? 1 : spread;   /* below C2: open it */
        const v = spreadOut(c.v, s);
        if (v[0] < 0 || v[v.length - 1] > 127) continue;
        const score = voiceDistance(v, prev) + Math.abs(v[0] - anchor) * 0.1 + c.inv * 0.01;
        if (score < bestScore) { bestScore = score; best = v; }
    }
    return best || voiceChord(ints.map((i) => rootNote + i), 0, spread);
}

/* The bass under a voiced chord: its root, in the octave below the pad
 * row's register (anchor: the row's first note), and below the chord.
 * BASS 1 there, BASS 2 an octave lower. The same note whether the chord on
 * top is inverted or not (voice leading inverts; the bass shouldn't sink). */
export function withBass(voiced, rootNote, bass, anchor = rootNote) {
    if (!voiced || !bass) return voiced;
    const top = Math.min(anchor, voiced[0]) - 1;
    const b = top - pcOf(top - rootNote) - 12 * (bass - 1);
    return b >= 0 ? [b, ...voiced] : voiced;
}

/* REGISTER: a voicing moved up (reg > 0: its lowest note up an octave, reg
 * times) or down (its highest down), so the chord gets brighter or darker
 * one note at a time and stays the same chord. */
export function shiftVoicing(v, reg) {
    if (!v || !reg) return v;
    let w = v.slice();
    for (let k = 0; k < Math.abs(reg); k++) {
        if (reg > 0) w.push(w.shift() + 12); else w.unshift(w.pop() - 12);
        w.sort((a, b) => a - b);
    }
    return w.every((n) => n >= 0 && n <= 127) ? w : v;
}

/* A pad's chord, everything applied.
 * opts: { size, inv (VOICE_LEAD or a fixed inversion), reg, spread, bass, colours, prev, anchor }
 * -> { base: the voicing before REGISTER and bass (voice leading follows these),
 *      notes: what the pad plays } */
export function padVoicing(rootNote, root, scale, opts) {
    const { size = 0, inv = 0, reg = 0, spread = 0, bass = 0, colours = [], prev = null, anchor = rootNote } = opts || {};
    const ints = chordIntervals(rootNote, root, scale, size, colours);
    let v;
    if (inv === VOICE_LEAD) v = leadVoicing(rootNote, ints, prev, spread, anchor);
    else v = voiceChord(ints.map((i) => rootNote + i), Math.min(inv, ints.length - 1), spread);
    return { base: v, notes: withBass(shiftVoicing(v, reg), rootNote, bass, anchor) };
}
export function padChord(rootNote, root, scale, opts) { return padVoicing(rootNote, root, scale, opts).notes; }
