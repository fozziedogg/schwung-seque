/*
 * SPICE (user 2026-12-02): the rhythm partner of EVOL. EVOL bends the pitches;
 * SPICE bends the feel, in stages that stack as the knob goes up:
 *
 *   0-25   FEEL        accents on the beat, softer off it; on-beat notes a
 *                      little longer, the weakest ones shorter
 *   25-50  ORNAMENTS   flams / drags (2-3 hits, rising) on a weak step that
 *                      leads into a strong one
 *   50-75  SYNCOPATION a beat's note pushed half a step early; quiet ghost
 *                      notes in an empty step just after a note
 *   75-100 FILLS       rolls and bursts across the end of the loop, rising;
 *                      a few weak notes dropped
 *
 * FOCUS (Shift + SPICE): 0 = anywhere in the loop, 100 = only towards its end
 * (ornaments, syncopation and drops; fills are always at the end).
 * Pitches are never chosen here (a ghost / burst repeats the note before).
 * The same seed = the same spice; a fresh seed each time it comes up from 0.
 */
import { createRng } from "./generate.mjs";
import { SPEEDS, stepLength, RATCHET_MAX, LEN_INF } from "./model.mjs";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const stage = (a, lo) => clamp((a - lo) / 0.25, 0, 1);

/* How strong step k is in the bar: 1 downbeat, 0.75 a beat, 0.45 an 8th, 0.2 the rest. */
export function metric(k, pps) {
    const p = k * pps;
    return p % 96 === 0 ? 1 : p % 24 === 0 ? 0.75 : p % 12 === 0 ? 0.45 : 0.2;
}

/* The step's values after SPICE. base = { vel, len, nud, cond, prob, rat, rvel }. */
export function spiceAt(tr, i, notes, base, feelOnly = false) {
    const amt = (tr.spice || 0) / 100;
    const out = { ...base, notes };
    if (!amt || i < tr.start || i >= tr.start + tr.length) return out;
    const n = tr.length, k = i - tr.start;
    const pps = (SPEEDS[tr.speed] || SPEEDS[4]).pps;
    const strong = metric(k, pps), next = k + 1 >= n ? 1 : metric(k + 1, pps);   /* the loop's end leads to its start */
    const focus = (tr.spiceEnd || 0) / 100, t = (k + 1) / n;
    const where = (1 - focus) + focus * t * t * t;       /* FOCUS: towards the end */
    const rnd = createRng((tr.spiceSeed || 1) * 131 + i * 7 + 1);
    const r = () => (rnd() % 1000) / 1000;
    const rolls = [r(), r(), r(), r(), r(), r()];        /* drawn up front: one stage doesn't move another's dice */
    const feel = stage(amt, 0), orn = stage(amt, 0.25), syn = stage(amt, 0.5), fill = stage(amt, 0.75);
    const has = notes.length > 0, inf = base.len === LEN_INF;
    const prev = (() => {                                /* the notes just before (a step or two back, in the loop) */
        for (let d = 1; d <= 2 && k - d >= 0; d++) if (tr.steps[i - d].length) return tr.steps[i - d];
        return null;
    })();
    const echo = (vel, rat) => {                         /* an empty step: the note before, again */
        out.notes = [prev[prev.length - 1]]; out.vel = clamp(Math.round(vel), 1, 127); out.len = 1;
        out.nud = 0; out.cond = 0; out.prob = 100; out.rat = rat; out.rvel = rat > 1 ? 80 : 0;
    };

    if (has) {                                           /* FEEL */
        const dv = strong >= 0.75 ? 18 : strong >= 0.45 ? 0 : -22;
        out.vel = clamp(Math.round(base.vel + feel * dv), 1, 127);
        if (feel > 0.5 && !inf && !feelOnly && strong !== 0.45) out.len = stepLength(base.len, strong >= 0.75 ? 1 : -1);
    }
    if (feelOnly) {                                      /* Arp: the accents only, growing with the knob (a step's length is the run) */
        if (has) out.vel = clamp(Math.round(base.vel + amt * (strong >= 0.75 ? 22 : strong >= 0.45 ? 0 : -26)), 1, 127);
        return out;
    }
    if (has && !inf && base.rat === 1 && strong < 0.5 && next >= 0.75 && rolls[0] < orn * 0.7 * where) {
        out.rat = rolls[1] < orn * 0.5 ? 3 : 2; out.rvel = 60;   /* ORNAMENTS: a flam / drag into the beat */
    }
    if (syn) {                                           /* SYNCOPATION */
        if (has && strong >= 0.75 && k > 0 && !tr.steps[i - 1].length && base.nud === 0 && rolls[2] < syn * 0.35 * where) out.nud = -12;
        else if (!has && prev && rolls[2] < syn * 0.35 * where) echo(28 + rolls[3] * 16, 1);
    }
    const zone = Math.max(2, Math.round(n / 4));
    if (fill && k >= n - zone) {                         /* FILLS: the loop's last quarter, rising to its end */
        const z = (k - (n - zone) + 1) / zone;
        if (has && !inf && rolls[4] < fill * (0.4 + 0.5 * z)) {
            out.rat = Math.min(RATCHET_MAX, 2 + Math.floor(rolls[5] * 3)); out.rvel = 80;
            out.vel = clamp(out.vel + Math.round(z * 20), 1, 127);
        } else if (!has && prev && rolls[4] < fill * 0.6 * z) echo(45 + z * 50, Math.min(RATCHET_MAX, 2 + Math.round(fill * 2)));
    }
    if (has && !inf && fill && strong <= 0.2 && out.rat === base.rat && rolls[5] < fill * 0.2 * where) out.notes = [];   /* a few weak notes dropped */
    return out;
}
