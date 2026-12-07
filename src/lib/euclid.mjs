/*
 * Euclidean rhythms: `hits` spread as evenly as possible over `steps`
 * (Bjorklund), rotated. Pure, unit-tested; the same algorithm as
 * src/dsp/euclid.c, which plays them.
 */

/* Where both voices hit at once: OR = both play, XOR = neither, AND = only
 * there (both), SUB = A where B doesn't (B never), A FIRST / B FIRST = only
 * that one. Same order as src/dsp/euclid.h. */
export const BOOLS = ["OR", "XOR", "AND", "SUB", "A FIRST", "B FIRST", "ACC"];   /* ACC: A plays, B's hits accent it (Track settings: Accent) */

/* E(hits, steps) as booleans, by Bjorklund's algorithm (the long gap last):
 * E(3,8) = x..x..x.  E(5,8) = x.xx.xx.  E(5,16) = x..x..x..x..x... */
export function euclid(hits, steps) {
    steps = Math.max(0, steps | 0);
    hits = Math.max(0, Math.min(steps, hits | 0));
    if (!hits) return new Array(steps).fill(false);
    let a = Array.from({ length: hits }, () => [true]);
    let b = Array.from({ length: steps - hits }, () => [false]);
    while (b.length > 1) {
        const m = Math.min(a.length, b.length);
        const joined = [];
        for (let i = 0; i < m; i++) joined.push(a[i].concat(b[i]));
        const rest = a.length > m ? a.slice(m) : b.slice(m);
        a = joined; b = rest;
    }
    return a.concat(b).flat();
}

/* Rotate right by r: the pattern starts r steps later. */
export function rotate(pattern, r) {
    const n = pattern.length;
    if (!n) return pattern.slice();
    const k = ((r % n) + n) % n;
    return pattern.map((_, i) => pattern[(i - k + n) % n]);
}

/* Euclid is a two-voice rhythm generator (the DSP plays it: src/dsp/euclid.c).
 * A voice: hits over steps (up to 16), rotated, at its own rate, with its own
 * notes (a chord, set from the pads), moved `tune` scale steps, velocity and
 * length, and hits muted by hand. */
export const EUC_MAX_STEPS = 64;      /* 4 pages */

/* Muted steps: a list of step numbers (up to `bits`: past JS's 32-bit masks).
 * As the DSP wants them: 16-bit pieces, low first (64 bits: four). */
export function maskPieces(list, bits = 64) {
    const p = new Array(bits >> 4).fill(0);
    for (const i of list) if (i >= 0 && i < bits) p[i >> 4] |= 1 << (i & 15);
    return p;
}
export function toggleMuted(list, i) { return list.includes(i) ? list.filter((x) => x !== i) : [...list, i].sort((a, b) => a - b); }
export const EUC_VOICE_DEFAULTS = [
    { hits: 4, steps: 16, rot: 0, notes: [48], tune: 0, vel: 100, len: 2, rate: 4, mute: [], play: 0, oct: 1 },   /* A: C2, four on the floor (rate: SPEEDS index, 1/16); play: PLAY_MODES index */
    { hits: 0, steps: 16, rot: 0, notes: [55], tune: 0, vel: 100, len: 2, rate: 4, mute: [], play: 0, oct: 1 },   /* B: G2, off */
];
/* PLAY (knob 8, user 2026-12-03): PULSE = each hit plays all the voice's notes
 * (a note or a chord); the rest = one note a hit, stepping through them in
 * that order (Arp's patterns), running free from Play. */
export const PLAY_MODES = ["PULSE", "UP", "DOWN", "UP-DOWN", "DOWN-UP", "CONVERGE", "DIVERGE", "PINKY", "THUMB", "PLAYED", "RANDOM"];
export function copyVoice(v) { return { ...v, notes: v.notes.slice(), mute: v.mute.slice() }; }
export function eucDefaults() { return { op: 0, v: EUC_VOICE_DEFAULTS.map(copyVoice) }; }

/* A voice's pattern (booleans, one per step). */
export function voicePattern(v) { return rotate(euclid(v.hits, v.steps), v.rot); }
