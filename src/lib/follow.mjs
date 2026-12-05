/*
 * FOLLOW (user 2026-12-02): one track per project is the chord source
 * (Keys & Scales); a track with Follow on moves its notes by the source's
 * current chord root, in scale steps (the DSP does it as each note plays).
 * Here: a step's chord root, as a scale degree. Pure, unit-tested.
 */

import { SCALES } from "./scales.mjs";
import { chordShape } from "./chords.mjs";

export const CHORD_REST = -128;            /* (the DSP's ENG_CHORD_REST: a rest, the last chord holds) */

/* A step's chord root as a pitch (the note its chord is built on), or null. */
export function chordRootNote(notes, root, scale) {
    if (!notes || !notes.length) return null;
    const c = chordShape(notes, root, scale);
    return c ? c.rootNote : null;
}
/* Home: the key's root nearest a note (the chord track's first chord). */
export function tonicNear(note, root) {
    const below = note - ((((note - root) % 12) + 12) % 12);
    return note - below <= 6 ? below : below + 12;
}
/* A note's distance from home in scale steps, octaves included (off-scale: the scale step below). */
export function stepsFrom(home, note, scale) {
    const st = SCALES[scale].steps, n = st.length, semis = note - home;
    const oct = Math.floor(semis / 12), pc = semis - oct * 12;
    let d = 0;
    for (let k = 0; k < n; k++) if (st[k] <= pc) d = k;
    return oct * n + d;
}
/* The chord source's steps, as the DSP wants them: each chord's root in
 * scale steps from home (home = the key's root nearest its first chord in
 * the loop), CHORD_REST for a rest. SHIFT moves a follower exactly that. */
export function chordSteps(steps, start, length, root, scale) {
    let first = null;
    for (let k = 0; k < length && first === null; k++) first = chordRootNote(steps[start + k], root, scale);
    if (first === null) for (const s of steps) { first = chordRootNote(s, root, scale); if (first !== null) break; }
    const home = first === null ? 60 : tonicNear(first, root);
    return steps.map((s) => { const r = chordRootNote(s, root, scale); return r === null ? CHORD_REST : stepsFrom(home, r, scale); });
}

export const HARM_MAX = 7;                 /* a follower's own interval: up to an octave of the scale */
/* RNGE (user 2026-12-02): how far the follower's notes may go either way of
 * its own notes' middle, in semitones: 0 = no limit, 1 = +-1 note .. 36 =
 * +-3 octaves. Outside: an octave back in; a zone narrower than an octave:
 * the nearest scale note inside it. (The DSP gets the whole width.) */
export const RANGE_MIN = 1, RANGE_MAX = 36;
export function rangeLabel(r) {
    if (!r) return "OFF";
    const o = Math.floor(r / 12), m = r % 12;
    return "+-" + (o ? o + " OCT" + (m ? " +" + m : "") : m);
}
export function stepRange(r, delta) { return Math.max(0, Math.min(RANGE_MAX, r + delta)); }
/* Saves from before: v1 = a whole width 12..36 in semitones -> half; older = an index (OFF, 1, 1.5, 2, 3, 4 octaves wide). */
export function rangeFromOld(i) { return [0, 6, 9, 12, 18, 24][i] ?? 0; }
/* PHRS: the shape across the loop (the DSP's ENG_PHR_* order). */
export const PHRASES = ["OFF", "RISE", "FALL", "ARCH", "VALLEY", "SINE", "RANDOM"];

/* The middle of a track's own notes (the zone's centre): halfway between its
 * lowest and highest, or C4 with none. */
export function notesCentre(lists) {
    const all = lists.flat().filter((n) => Number.isInteger(n) && n >= 0);
    if (!all.length) return 60;
    return Math.round((Math.min(...all) + Math.max(...all)) / 2);
}

/* The scale degree (0..n-1) of a step's chord root, -1 for a rest (or no
 * note in the scale). The root is the note the others stack on in thirds
 * (inversions and spread work); otherwise the lowest in-scale note. */
export function chordRootDegree(notes, root, scale) {
    const st = SCALES[scale].steps, n = st.length;
    const degs = [...new Set((notes || []).map((x) => st.indexOf((((x - root) % 12) + 12) % 12)).filter((d) => d >= 0))];
    if (!degs.length) return -1;
    if (n === 7) {                                        /* stacked thirds: every note at an even distance up from the root */
        for (const d of degs) if (degs.every((e) => (((e - d) % n) + n) % n % 2 === 0)) return d;
    }
    const lowest = (notes || []).filter((x) => st.includes((((x - root) % 12) + 12) % 12)).sort((a, b) => a - b)[0];
    return st.indexOf((((lowest - root) % 12) + 12) % 12);
}
