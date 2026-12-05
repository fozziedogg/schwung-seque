/*
 * EVOL (Performance knob 7, replacing MUT; user 2026-12-02): the melody
 * evolves as a LIVE LAYER (the steps you wrote are never edited; Capture
 * writes it in). Musical at the low end, radical at the top:
 *
 *   stage  EVOL     what can change                            fixed
 *   1      1-25     a weak-beat note, to a chord tone            first note, downbeats,
 *                   (root / 3rd / 5th) at most 2 scale steps      root notes
 *   2      26-50    any other note within a 5th (chord tones      first note, downbeats
 *                   favoured), or it borrows another step's notes
 *   3      51-75    anywhere in the scale within an octave,       first note
 *                   or an octave flip
 *   4      76-100   any scale note, octave leaps                  nothing
 *
 * EVOL also sets how many of the steps that may change do (more as it goes
 * up). Each time EVOL comes up from 0 a fresh RUN is drawn: every step gets
 * a rank (the order in which steps join as EVOL rises) and its own dice, so
 * turning up and down within a run goes the same way both ways, and 0 then
 * up again is something new. DRIFT (Shift + EVOL) re-rolls changed steps'
 * dice as it plays, so it keeps moving; at 0 the variation holds.
 * A step can be locked (never changes). The layer is a mutate.mjs mutation
 * ({src, deg, oct, add}), so playback, Capture, Gen and A-B / A-B-A-C use
 * it as they used MUT's. Pure, unit-tested (rng injected).
 */

import { SCALES } from "./scales.mjs";
import { STEPS } from "./model.mjs";
import { emptyMutation } from "./mutate.mjs";
import { transposeInScale } from "./scales.mjs";

export const EVOL_STEP = 5;                /* EVOL / DRIFT % per knob detent */
export const DRIFT_DEFAULT = 0;

export function stageOf(amount) { return !amount ? 0 : amount <= 25 ? 1 : amount <= 50 ? 2 : amount <= 75 ? 3 : 4; }
export function stageName(amount) { return ["OFF", "GENTLE", "DEVELOP", "WANDER", "WILD"][stageOf(amount)]; }

/* A fresh run: per step a rank and dice for two variants (A-B-A-C's B and C). */
/* A run from a saved seed: the same EVOL variation after a reopen. */
export function seededRun(seed) {
    let x = (seed >>> 0) || 1;
    return newRun(() => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; });
}
export function newRun(rng = Math.random) {
    return {
        rank: Array.from({ length: STEPS }, () => rng()),
        dice: [0, 1].map(() => Array.from({ length: STEPS }, () => [rng(), rng(), rng()])),
    };
}
/* DRIFT: each changed step (of `active`) re-rolls its dice with chance p (0..1). -> steps re-rolled */
export function driftRun(run, active, p, rng = Math.random) {
    const out = [];
    for (const i of active) {
        if (rng() >= p) continue;
        for (const v of [0, 1]) run.dice[v][i] = [rng(), rng(), rng()];
        out.push(i);
    }
    return out;
}

const deg7 = (note, root, scale) => SCALES[scale].steps.indexOf((((note - root) % 12) + 12) % 12);
const CHORD = [0, 2, 4];

/* Weighted pick of a scale-step move d from `range`, by the degree it lands on. */
function pickMove(hd, n, range, weight, r) {
    const c = [];
    let total = 0;
    for (let d = -range; d <= range; d++) {
        if (!d) continue;
        const w = weight((((hd + d) % n) + n) % n, d);
        if (w > 0) { c.push([d, w]); total += w; }
    }
    if (!total) return 0;
    let x = r * total;
    for (const [d, w] of c) if ((x -= w) < 0) return d;
    return c[c.length - 1][0];
}

/* May step i (k steps into the loop) change at this stage? */
function eligible(stage, k, notes, root) {
    if (stage >= 4) return true;
    if (k === 0) return false;                                   /* the first note: an anchor */
    if (stage >= 3) return true;
    if (k % 4 === 0) return false;                               /* downbeats */
    if (stage >= 2) return true;
    return !notes.some((n) => (((n - root) % 12) + 12) % 12 === 0);   /* root notes */
}

/* The layer for a track's steps start..start+len-1 (a mutation object). */
export function makeEvolution(steps, locks, start, len, run, variant, amount, root = 0, scale = 0) {
    const m = emptyMutation(), stage = stageOf(amount);
    if (!stage || !run) return m;
    const n = SCALES[scale].steps.length;
    const share = 0.15 + 0.85 * amount / 100;                    /* how many of the eligible steps change */
    const filled = [];
    for (let k = 0; k < len && start + k < STEPS; k++) if (steps[start + k].length) filled.push(start + k);
    for (let k = 0; k < len && start + k < STEPS; k++) {
        const i = start + k, notes = steps[i];
        if (!notes.length || (locks && locks[i] === 0)) continue;
        if (!eligible(stage, k, notes, root) || run.rank[i] >= share) continue;
        const [r1, r2, r3] = run.dice[variant][i];
        const hd = deg7(Math.min(...notes), root, scale);
        if (hd < 0) continue;                                    /* off the scale: left alone */
        if (stage === 2 && r2 < 0.3 && filled.length > 1) {      /* borrow another step's notes (keeps motifs) */
            const others = filled.filter((j) => j !== i);
            m.src[i] = others[Math.floor(r1 * others.length)];
            continue;
        }
        if (stage === 3 && r2 < 0.2) { m.oct[i] = r3 < 0.5 ? -1 : 1; continue; }   /* an octave flip */
        const d = stage === 1 ? pickMove(hd, n, 2, (dg) => (CHORD.includes(dg) ? 1 : 0), r1)
            : stage === 2 ? pickMove(hd, n, 4, (dg) => (CHORD.includes(dg) ? 4 : 1), r1)
            : stage === 3 ? pickMove(hd, n, 7, (dg) => (CHORD.includes(dg) ? 2 : 1), r1)
            : pickMove(hd, n, 7, () => 1, r1);
        m.deg[i] = d;
        if (stage === 4 && r2 < 0.35) m.oct[i] = r3 < 0.5 ? -1 : 1;   /* leaps */
    }
    return m;
}
/* The steps the layer changes (for DRIFT). */
export function changedSteps(m) {
    const out = [];
    for (let i = 0; i < STEPS; i++) if (m.src[i] >= 0 || m.deg[i] || m.oct[i] || m.add[i]) out.push(i);
    return out;
}

/* Gen's line (notes, -1 = rest), evolved the same way. */
export function evolveLine(line, run, amount, root = 0, scale = 0) {
    if (!amount || !line.length || !run) return line.slice();
    const len = Math.min(line.length, STEPS);
    const m = makeEvolution(line.slice(0, len).map((x) => (x < 0 ? [] : [x])), null, 0, len, run, 0, amount, root, scale);
    return line.map((x, i) => {
        if (x < 0 || i >= len) return x;
        let note = m.src[i] >= 0 && line[m.src[i]] >= 0 ? line[m.src[i]] : x;
        if (m.deg[i]) note = (transposeInScale([note], root, scale, m.deg[i]) || [note])[0];
        if (m.oct[i] && note + 12 * m.oct[i] >= 0 && note + 12 * m.oct[i] <= 127) note += 12 * m.oct[i];
        return note;
    });
}
