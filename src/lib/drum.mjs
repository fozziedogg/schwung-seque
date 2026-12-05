/*
 * Drum mode (a Move drum kit, user 2026-11-30): 16 drums, one lane of steps
 * each. The selected lane's steps are the track's live step arrays (steps,
 * vel, len, ...: every step gesture, held-step knob, copy and ALL edit works on
 * it as in Notes); the other lanes wait in tr.drum.seq (null = the live one),
 * as seqsets.mjs does for a track's sequences. A lane's step holds [its note]
 * or nothing.
 *
 * Per lane: velocity / length / probability (what new hits get, as Notes'
 * knobs; and what Euclidean hits play: hand hits keep their own), mute, Euclid (HITS 0 = a hand lane; else
 * its own pattern STPS long, replacing the hand hits while on: they're kept),
 * accents (ACNT hits spread over the lane's hits, + the kit's accent amount).
 *
 * Pads: the left 4x4 = the drums as on Move (note 36 bottom left, rows up;
 * Mute + pad mutes one), the right 4x4 = the selected drum at 8 velocity
 * levels and 8 roll rates. Pure, unit-tested.
 */

import { STEPS, STEP_FIELDS, stepDefaults, NUDGE_MAX } from "./model.mjs";
import { euclid, rotate, maskPieces } from "./euclid.mjs";
import { MODE_DRUM } from "./knobview.mjs";
import { spiceAt } from "./spice.mjs";

export const DRUM_LANES = 16;
export const DRUM_NOTE0 = 36;                 /* Move's drum tracks: note 36 up, one pad each */
export const ACCENT_DEFAULT = 40;
export const ACCENT_MAX = 80;

export const laneNote = (k) => DRUM_NOTE0 + k;
/* HUM (Performance knob 7 on a Drum track): how each drum is humanized. Same
 * order as the DSP (engine.h ENG_HUM_*). Defaults as on a GM-style kit, which
 * Move's kits mostly follow: change them per drum (Shift + its pad). */
export const ROLES = ["KICK", "SNARE", "HAT", "PERC", "TOM", "CYMBAL", "TIGHT"];
export const ROLE_TIGHT = ROLES.indexOf("TIGHT");
const R = (n) => ROLES.indexOf(n);
export const DEFAULT_ROLES = ["KICK", "PERC", "SNARE", "SNARE", "SNARE", "TOM", "HAT", "TOM", "HAT", "TOM", "HAT", "TOM", "TOM", "CYMBAL", "TOM", "CYMBAL"].map(R);
export const HUM_MAX = 16;
/* What each part of HUM's range adds (velocity; + timing; + ghosts and flams). */
export function humStage(h) { return !h ? "OFF" : h <= 5 ? "VELOCITY" : h <= 10 ? "+ TIMING" : "+ GHOSTS"; }
/* A new kit's hits: 1/16 long (user, 2026-11-30). */
export function laneDefaults(k = 0) { return { vel: 100, len: 2, prob: 100, mute: 0, hits: 0, steps: 16, rot: 0, acnt: 0, arot: 0, shift: 0, role: DEFAULT_ROLES[k], evel: [], choke: 0 }; }
/* Choke groups (user, 2026-11-30): a drum in one cuts the others in it
 * (note-offs: closed hat cuts open hat). 0 = none. */
export const CHOKES = ["OFF", "A", "B"];
export function drumDefaults() {
    return { sel: 0, lanes: Array.from({ length: DRUM_LANES }, (_, k) => laneDefaults(k)), seq: new Array(DRUM_LANES).fill(null) };
}

/* Pad i (0 = bottom left, 8 a row) -> { lane } (the left 4x4) or null. */
export function padLane(i) {
    if (i < 0 || i >= 32 || (i & 7) >= 4) return null;
    return { lane: (i >> 3) * 4 + (i & 3) };
}
/* Lane k's drum pad. */
export function lanePad(k) { return (k >> 2) * 8 + (k & 3); }

/* The right 4x4 (user, 2026-11-30): the selected drum, played. The bottom
 * two rows = 8 velocity levels (quiet bottom left .. loud), the top two =
 * rolls while held: 1/4 1/8 1/16 1/32 on row 3, their triplets on top. */
export const DRUM_VELS = [16, 32, 48, 64, 79, 100, 111, 127];   /* 100 = a new drum's VELO (user, 2026-11-30) */
export const ROLL_RATES = [
    { label: "1/4", pulses: 24 }, { label: "1/8", pulses: 12 }, { label: "1/16", pulses: 6 }, { label: "1/32", pulses: 3 },
    { label: "1/4T", pulses: 16 }, { label: "1/8T", pulses: 8 }, { label: "1/16T", pulses: 4 }, { label: "1/32T", pulses: 2 },
];
/* Pad i -> { vel: level 0-7 } | { roll: ROLL_RATES index } | null (not the right 4x4). */
export function padTool(i) {
    if (i < 0 || i >= 32 || (i & 7) < 4) return null;
    const row = i >> 3, n = (row & 1) * 4 + (i & 7) - 4;
    return row < 2 ? { vel: n } : { roll: n };
}
/* What the DSP gets for the 32 pads: fixed velocities (pvel; the roll pads
 * play the drum's VELO, `rollVel`) and roll rates (prol), 0 = none. */
export function padVels(rollVel = 0) { return Array.from({ length: 32 }, (_, i) => { const p = padTool(i); return !p ? 0 : p.vel !== undefined ? DRUM_VELS[p.vel] : rollVel; }); }
export function padRolls() { return Array.from({ length: 32 }, (_, i) => { const p = padTool(i); return p && p.roll !== undefined ? ROLL_RATES[p.roll].pulses : 0; }); }

/* An empty lane: no hits, step values from the lane. */
export function emptyLaneSet(lane = laneDefaults()) {
    const d = stepDefaults(lane.vel, lane.len);
    d.prob = lane.prob;
    const set = { steps: Array.from({ length: STEPS }, () => []) };
    for (const f of STEP_FIELDS) set[f] = new Array(STEPS).fill(d[f]);
    return set;
}
function takeLive(tr) {
    const set = { steps: tr.steps };
    for (const f of STEP_FIELDS) set[f] = tr[f];
    return set;
}
function putLive(tr, set) {
    tr.steps = set.steps;
    for (const f of STEP_FIELDS) tr[f] = set[f];
}

/* Is the kit the track's playing sequence (Drum mode)? Then the selected
 * lane's steps are the live arrays; otherwise they wait in tr.sets.drum. */
export const kitLive = (tr) => tr.mode === MODE_DRUM;

/* Lane k's steps (made empty if missing). */
export function laneSet(tr, k, live = kitLive(tr)) {
    if (k === tr.drum.sel) {
        if (live) return tr;
        if (!tr.sets) tr.sets = {};
        if (!tr.sets.drum) tr.sets.drum = emptyLaneSet(tr.drum.lanes[k]);
        return tr.sets.drum;
    }
    if (!tr.drum.seq[k]) tr.drum.seq[k] = emptyLaneSet(tr.drum.lanes[k]);
    return tr.drum.seq[k];
}

/* Select lane k: the live arrays become its steps. */
export function selectLane(tr, k) {
    const d = tr.drum;
    if (k === d.sel || k < 0 || k >= DRUM_LANES || !kitLive(tr)) return false;
    d.seq[d.sel] = takeLive(tr);
    putLive(tr, d.seq[k] || emptyLaneSet(d.lanes[k]));
    d.seq[k] = null;
    d.sel = k;
    return true;
}

/* Does lane k (live = the selected one's arrays are live) have hand hits? */
export function laneHasHits(tr, k, live = kitLive(tr)) { return laneSet(tr, k, live).steps.some((n) => n.length); }
/* Is anything in the kit: hand hits or a Euclidean lane. */
export function kitHasContent(tr, live = kitLive(tr)) {
    for (let k = 0; k < DRUM_LANES; k++) if (tr.drum.lanes[k].hits > 0 || laneHasHits(tr, k, live)) return true;
    return false;
}

/* A Euclidean lane's pattern (booleans, `steps` long). */
export function lanePattern(l) { return rotate(euclid(l.hits, l.steps), l.rot); }

/* Editing one Euclidean hit (hold it + VELO): edits belong to the hit, by
 * its number in the unrotated pattern, so ROT carries them along; changing
 * HITS or STPS clears them. -> the hit number at step i, or -1. */
export function eucHitAt(l, i) {
    if (!(l.hits > 0) || i < 0 || i >= l.steps) return -1;
    const u = euclid(l.hits, l.steps);
    let j = -1;
    for (let p = 0; p < l.steps; p++) if (u[p]) { j++; if ((p + l.rot) % l.steps === i) return j; }
    return -1;
}
/* The hits' own velocities by step, as the DSP wants them (0 = the lane's). */
export function eucVelSteps(l) {
    const out = new Array(64).fill(0);
    if (!(l.hits > 0) || !l.evel || !l.evel.some(Boolean)) return out;
    const u = euclid(l.hits, l.steps);
    let j = -1;
    for (let p = 0; p < l.steps; p++) if (u[p]) { j++; if (l.evel[j]) out[(p + l.rot) % l.steps] = l.evel[j]; }
    return out;
}

/* Accented hits as a list of step numbers: ACNT spread (Euclid) over the
 * lane's hits, rotated by ARot: a hand lane's hits in the loop (by step), a
 * Euclidean lane's (by its own step). */
export function accentSteps(l, set, start, length) {
    if (!l.acnt) return [];
    const hits = [];
    if (l.hits > 0) lanePattern(l).forEach((on, i) => { if (on) hits.push(i); });
    else for (let i = start; i < start + length && i < STEPS; i++) if (set.steps[i].length) hits.push(i);
    if (!hits.length) return [];
    const pat = rotate(euclid(Math.min(l.acnt, hits.length), hits.length), l.arot);
    return hits.filter((_, j) => pat[j]);
}

/* The DSP's lane command arguments: dln <t> <k> ... */
export function laneArgs(tr, t, k, live = kitLive(tr)) {
    const l = tr.drum.lanes[k];
    return [t, k, laneNote(k), l.vel, l.len, l.hits > 0 ? l.prob : 100, l.mute ? 1 : 0, l.shift, l.hits > 0 ? l.steps : 0, l.hits, l.rot,
        ...maskPieces(accentSteps(l, laneSet(tr, k, live), tr.start, tr.length)), tr.roleOn === 0 ? ROLE_TIGHT : l.role];   /* ROLE off: as written (no GROOVE / HUM) */
}
/* A hand hit's arguments: dh <t> <k> <i> <on> <vel> <len> <nud> <cond> <prob> <rat> <rvel> */
export function hitArgs(set, t, k, i) {
    return [t, k, i, set.steps[i].length ? 1 : 0, set.vel[i], set.len[i], set.nud[i], set.cond[i], set.prob[i], set.rat[i], set.rvel[i]];
}

/* Hold a drum pad + Left / Right: every hit of the lane (in the loop)
 * nudges `delta` 24ths of a step; past the nudge range a hit carries into the
 * next step (unless another hit is there: it stops). |delta| = 24 (Shift):
 * the whole lane a step, round the loop. Each hit keeps its own values.
 * -> false if there were none. */
export function nudgeLane(set, start, length, delta, lane = laneDefaults()) {
    const end = Math.min(STEPS, start + length), n = end - start;
    const hits = [];
    for (let i = start; i < end; i++) {
        if (!set.steps[i].length) continue;
        const h = { i, steps: set.steps[i] };
        for (const f of STEP_FIELDS) h[f] = set[f][i];
        hits.push(h);
    }
    if (!hits.length || n <= 0) return false;
    const wrap = (i) => start + (((i - start) % n) + n) % n;
    if (Math.abs(delta) >= 24) for (const h of hits) h.to = wrap(h.i + Math.sign(delta));
    else {
        for (const h of hits) {
            const v = h.nud + delta;
            if (Math.abs(v) <= NUDGE_MAX) { h.to = h.i; h.nud = v; }
            else { h.to = wrap(h.i + Math.sign(v)); h.nud = v - Math.sign(v) * 24; h.carry = true; }
        }
        const taken = new Set(hits.filter((h) => !h.carry).map((h) => h.to));
        for (const h of hits) {
            if (!h.carry) continue;
            if (taken.has(h.to)) { h.to = h.i; h.nud = Math.sign(delta) * NUDGE_MAX; }   /* another hit there: stops */
            taken.add(h.to);
        }
    }
    const d = stepDefaults(lane.vel, lane.len);
    for (const h of hits) { set.steps[h.i] = []; for (const f of STEP_FIELDS) set[f][h.i] = d[f]; }
    for (const h of hits) {
        set.steps[h.to] = h.steps;
        for (const f of STEP_FIELDS) set[f][h.to] = h[f];
    }
    return true;
}

/* Undo (history.mjs): the whole kit's hits, and which lane was live. */
export function snapKit(tr, live = kitLive(tr)) {
    const lanes = [];
    for (let k = 0; k < DRUM_LANES; k++) {
        const s = laneSet(tr, k, live);
        const c = { steps: s.steps.map((n) => n.slice()) };
        for (const f of STEP_FIELDS) c[f] = s[f].slice();
        lanes.push(c);
    }
    return lanes;
}
export function applyKit(tr, lanes, live = kitLive(tr)) {
    lanes.forEach((c, k) => {
        const copy = { steps: c.steps.map((n) => n.slice()) };
        for (const f of STEP_FIELDS) copy[f] = c[f].slice();
        if (k !== tr.drum.sel) tr.drum.seq[k] = copy;
        else if (live) putLive(tr, copy);
        else { if (!tr.sets) tr.sets = {}; tr.sets.drum = copy; }
    });
}

/* Saving: a lane's hits only (sparse), and back. */
export function saveLane(set) {
    const out = [];
    for (let i = 0; i < STEPS; i++) if (set.steps[i].length) out.push([i, set.vel[i], set.len[i], set.nud[i], set.cond[i], set.prob[i], set.rat[i], set.rvel[i]]);
    return out;
}
export function loadLane(list, k, lane, check) {
    const set = emptyLaneSet(lane);
    if (!Array.isArray(list)) return set;
    for (const h of list) {
        if (!Array.isArray(h) || !Number.isInteger(h[0]) || h[0] < 0 || h[0] >= STEPS) continue;
        const i = h[0];
        set.steps[i] = [laneNote(k)];
        set.vel[i] = check.vel(h[1]); set.len[i] = check.len(h[2]); set.nud[i] = check.nud(h[3]);
        set.cond[i] = check.cond(h[4]); set.prob[i] = check.prob(h[5]); set.rat[i] = check.rat(h[6]); set.rvel[i] = check.rvel(h[7]);
    }
    return set;
}

/* Capture: the Euclidean lanes' hits become hand hits over the kit's loop
 * (their pattern repeated from the loop start), Euclid off. -> lanes changed. */
export function bakeEuclid(tr, live = kitLive(tr)) {
    const changed = [];
    for (let k = 0; k < DRUM_LANES; k++) {
        const l = tr.drum.lanes[k];
        if (!(l.hits > 0)) continue;
        const set = laneSet(tr, k, live), pat = lanePattern(l), d = stepDefaults(l.vel, l.len);
        d.prob = l.prob;                                 /* what the Euclidean hits played */
        for (let p = 0; p < tr.length; p++) {
            const i = tr.start + p;
            if (i >= STEPS) break;
            if (pat[p % l.steps]) {
            set.steps[i] = [laneNote(k)];
            for (const f of STEP_FIELDS) set[f][i] = d[f];
            const v = eucVelSteps(l)[p % l.steps];
            if (v) set.vel[i] = v;                       /* a hit's own velocity, kept */
        }
            else set.steps[i] = [];
        }
        l.hits = 0; l.evel = [];
        changed.push(k);
    }
    return changed;
}

/* SPICE on a kit (user 2026-12-03): each hand lane spiced as a Notes track
 * would be, by its ROLE: KICK and CYMBAL the accents only (they hold the
 * groove), TIGHT untouched, the rest (snare, hat, perc, tom) the lot: ghosts,
 * flams into the beat, fills at the loop's end. Each lane its own dice.
 * -> a set (steps + step fields) for the DSP; the lane as written if none. */
export function spicedLane(tr, k, set) {
    const l = tr.drum.lanes[k];
    if (!tr.spice || l.hits > 0 || l.role === R("TIGHT")) return set;
    const feelOnly = l.role === R("KICK") || l.role === R("CYMBAL");
    const pt = { spice: tr.spice, spiceSeed: (tr.spiceSeed || 1) + k * 101, spiceEnd: tr.spiceEnd, start: tr.start, length: tr.length, speed: tr.speed, steps: set.steps };
    const out = { steps: set.steps.slice() };
    for (const f of STEP_FIELDS) out[f] = set[f].slice();
    for (let i = tr.start; i < tr.start + tr.length && i < STEPS; i++) {
        const base = { vel: set.vel[i], len: set.len[i], nud: set.nud[i], cond: set.cond[i], prob: set.prob[i], rat: set.rat[i], rvel: set.rvel[i] };
        const sp = spiceAt(pt, i, set.steps[i], base, feelOnly);
        out.steps[i] = sp.notes;
        for (const f of ["vel", "len", "nud", "cond", "prob", "rat", "rvel"]) out[f][i] = sp[f];
    }
    return out;
}
