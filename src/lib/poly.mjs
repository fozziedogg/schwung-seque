/*
 * GEARS (code name: poly): a polyrhythm sequencer per track, after the Moog Subharmonicon's
 * sequencer section (user, 2026-11-27). Pure, unit-tested; the DSP runs the
 * clock (src/dsp/poly.c mirrors polyFires / polyCycle).
 *
 * Two 4-step sequencers. Four rhythms, each the track's POLY rate divided by
 * 1..16, each routed to sequencer 1, 2, both or neither. On every base tick
 * where any rhythm routed to a sequencer fires, that sequencer plays its
 * current step and moves on one (rhythms firing together = one move). So the
 * pitches cycle through 4 steps while the rhythm is the OR of the dividers:
 * lopsided phrases that realign only after a long cycle.
 */

import { SPEEDS } from "./model.mjs";
import { evolveLine } from "./evolve.mjs";

export const POLY_DIV_MAX = 16;
export const POLY_ROUTES = ["OFF", "S1", "S2", "BOTH"];   /* route bits: 1 = S1, 2 = S2 */

export const POLY_DEFAULTS = {
    div: [4, 5, 3, 2],          /* user 2026-12-05: rhythm 1 /4 -> A only, rhythm 2 /5 -> B only; 3 and 4 off */
    route: [1, 2, 0, 0],
    notes: [[60, 64, 67, 71], [48, 52, 55, 59]],   /* snapped into the key when played */
    mute: [[], []],
    vel: 100, len: 2, rate: 4,                     /* rate: SPEEDS index (1/16) */
};
/* A step's own velocity (hold it + VELO), 0 = the track's VELO. */
export const polyStepVel = (poly, s, k) => (poly.svel && poly.svel[s][k]) || poly.vel;
/* The defaults before 2026-12-05: a saved track still on them (never touched) gets the new ones. */
export const POLY_OLD_DEFAULTS = { div: [1, 2, 3, 5], route: [1, 2, 1, 2] };
export function polyDefaults() {
    const d = POLY_DEFAULTS;
    return { div: d.div.slice(), route: d.route.slice(), notes: d.notes.map((n) => n.slice()), mute: [[], []], svel: [[0, 0, 0, 0], [0, 0, 0, 0]], vel: d.vel, len: d.len, rate: d.rate };
}

/* Cleared (Delete / Capture): back to the defaults (user 2026-12-05: so a cleared track still sounds good). */
export function polyCleared() { return polyDefaults(); }

/* Which sequencers fire on base tick `tick` (from the track's origin): bit 0 = S1, bit 1 = S2. */
export function polyFires(poly, tick) {
    let bits = 0;
    for (let k = 0; k < 4; k++) if (poly.route[k] && tick % poly.div[k] === 0) bits |= poly.route[k];
    return bits;
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const lcm = (a, b) => (a / gcd(a, b)) * b;

/* Base ticks until the rhythms AND both sequencers' positions are back in line. */
export function polyCycleTicks(poly) {
    const used = poly.div.filter((d, k) => poly.route[k]);
    const t = used.length ? used.reduce(lcm, 1) : 1;
    let cycle = t;
    for (let s = 0; s < 2; s++) {
        let adv = 0;
        for (let i = 0; i < t; i++) if (polyFires(poly, i) & (1 << s)) adv++;
        if (adv) cycle = lcm(cycle, t * (4 / gcd(adv, 4)));
    }
    return cycle;
}
/* ... in pulses at the mode's rate. */
export function polyCycle(poly) { return polyCycleTicks(poly) * SPEEDS[poly.rate].pps; }

/* What POLY plays over `pulses`: events { p, notes, vel, len32 } for Capture.
 * notesOf(s, k) gives sequencer s's step k notes as played (key-snapped). */
export function polyEvents(poly, notesOf, pulses) {
    const pps = SPEEDS[poly.rate].pps, pos = [0, 0], out = [];
    for (let p = 0, tick = 0; p < pulses; p += pps, tick++) {
        const bits = polyFires(poly, tick);
        for (let s = 0; s < 2; s++) {
            if (!(bits & (1 << s))) continue;
            const k = pos[s] % 4;
            pos[s]++;
            if (poly.mute[s].includes(k)) continue;
            out.push({ p, notes: notesOf(s, k), vel: polyStepVel(poly, s, k), len32: poly.len });
        }
    }
    return { events: out, pulses };
}

/* Capture length: the full cycle if it fits in `maxPulses`; otherwise the
 * length (whole beats, at most maxPulses) after which the next stretch best
 * repeats the first, so the captured loop's seam sounds like the music going
 * on (user, 2026-11-28). Ties: whole bars, then the longer. `stepPulses` is
 * the track's step (a beat = 4 steps). */
export function polyLoopPulses(poly, notesOf, maxPulses, stepPulses) {
    const full = polyCycle(poly);
    if (full <= maxPulses) return full;
    const beat = stepPulses * 4, bar = beat * 4;
    const ev = polyEvents(poly, notesOf, 2 * maxPulses).events;
    const at = new Map();
    for (const e of ev) at.set(e.p, [...(at.get(e.p) || []), ...e.notes].sort((a, b) => a - b).join(","));
    let best = beat, bestScore = -1;
    for (let L = beat; L <= maxPulses; L += beat) {
        let match = 0, a = 0, b = 0;
        for (const [p, n] of at) {
            if (p < L) { a++; if (at.get(p + L) === n) match++; } else if (p < 2 * L) b++;
        }
        const score = a + b ? (2 * match) / (a + b) : 0;
        const better = score > bestScore + 1e-9
            || (Math.abs(score - bestScore) < 1e-9 && ((L % bar === 0) > (best % bar === 0) || ((L % bar === 0) === (best % bar === 0) && L > best)));
        if (better) { best = L; bestScore = score; }
    }
    return best;
}

/* EVOL on GEARS (user 2026-12-03): its 8 notes (A then B) bent as one line,
 * as Gen's; [[A0..A3], [B0..B3]] back. */
export function polyEvolved(notes, run, amount, root, scale) {
    const line = evolveLine([...notes[0], ...notes[1]], run, amount, root, scale);
    return [line.slice(0, 4), line.slice(4, 8)];
}
