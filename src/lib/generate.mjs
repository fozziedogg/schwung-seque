/*
 * Gen mode: a seeded melodic line in the scale. Pure, unit-tested.
 *
 * VARY (the seed) is the melody. For each step of the loop it draws, in a
 * fixed order, how far the melody moves (up to MOVE scale steps either way,
 * within RNGE scale notes above the base) and whether the step plays (DENS).
 * The melody walks on EVERY step, played or not, so DENS only thins or fills
 * one fixed melody: a note that plays at 40% plays the same pitch at 80%.
 */

import { transposeInScale } from "./scales.mjs";

export const GEN_DEFAULTS = { dens: 50, range: 7, move: 2, seed: 1 };
export const GEN_LIMITS = { dens: [0, 100], range: [1, 48], move: [1, 7], seed: [1, 999], steps: [1, 64] };

/* Gen is a live line (the DSP loops it): these are its other settings. base:
 * the lowest note (-1 = from the pads when first used); pool: notes held
 * together on the pads (the melody uses only those, in any octave), [] = the
 * whole scale; mute: steps muted by hand. */
export const GEN_LINE_DEFAULTS = { steps: 16, vel: 100, len: 2, rate: 4, base: -1, pool: [], mute: [] };

/* xorshift32, the same generator as the DSP (engine.c rng_next). */
export function createRng(seed) {
    let x = (seed * 2654435761) >>> 0 || 1;
    return () => {
        x ^= x << 13; x >>>= 0;
        x ^= x >>> 17;
        x ^= x << 5; x >>>= 0;
        return x;
    };
}

/* -> one entry per loop step: a MIDI note, or null for a rest.
 * base: the lowest note of the range (a scale note); root, scale: the key. */
export function generateLine({ dens, range, move, seed }, steps, base, root, scale, pool = []) {
    /* a pool of notes: the melody walks over them (and their octaves up from
     * the lowest), as many as RNGE allows, instead of the scale */
    const cands = [];
    if (pool.length > 1) {
        const ps = [...new Set(pool)].sort((a, b) => a - b);
        for (let o = 0; o < 11 && cands.length <= range; o++) for (const n of ps) if (n + 12 * o <= 127) cands.push(n + 12 * o);
        range = Math.min(range, cands.length - 1);
    }
    const rnd = createRng(seed);
    const out = [];
    let deg = Math.floor(range / 2);                  /* start mid-range */
    for (let k = 0; k < steps; k++) {
        const playRoll = rnd() % 100;
        const stepRoll = rnd() % (2 * move + 1);
        deg += stepRoll - move;                       /* the melody moves every step */
        if (deg < 0) deg = -deg;                      /* bounce off the ends */
        if (deg > range) deg = 2 * range - deg;
        deg = Math.max(0, Math.min(range, deg));
        if (playRoll >= dens) { out.push(null); continue; }
        if (cands.length) { out.push(cands[deg]); continue; }
        const n = transposeInScale([base], root, scale, deg);
        out.push(n ? n[0] : null);
    }
    return out;
}
