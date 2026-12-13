/*
 * Pattern slots (Performance view): each track has 8. The playing one IS the
 * track (tracks[t]); the others wait in pats[t].slots (null = empty). A
 * pattern is the whole track except what belongs to the track itself
 * (model.mjs TRACK_KEEP: output, mute, CC knobs, pad layout). Pure.
 */

import { createTrack, TRACK_KEEP } from "./model.mjs";
import { anyMotion } from "./motion.mjs";
import { MODE_EUCLID, MODE_GEN, MODE_POLY, MODE_DRUM } from "./knobview.mjs";
import { kitHasContent } from "./drum.mjs";
import { SLOTS } from "./store.mjs";

export { SLOTS };

export function createPats(n) {
    return Array.from({ length: n }, () => ({ cur: 0, slots: new Array(SLOTS).fill(null), hist: new Array(SLOTS).fill(null) }));
}

const hasNotes = (seq) => !!seq && Array.isArray(seq.steps) && seq.steps.some((n) => n.length);

/* Nothing made in it: no notes in any sequence, and not a generator. */
export function isEmptyPattern(tr) {
    if (!tr) return true;
    if (tr.mode === MODE_EUCLID || tr.mode === MODE_GEN || tr.mode === MODE_POLY) return false;
    if (tr.drum && kitHasContent(tr)) return false;
    if (anyMotion(tr)) return false;                     /* recorded motion is content too */
    if (tr.mlocks && Object.keys(tr.mlocks).length) return false;   /* and a MOONO track's per-step values */
    return !hasNotes(tr) && !Object.values(tr.sets || {}).some(hasNotes);
}

/* A deep copy (patterns are plain data). */
export function clonePattern(tr) {
    return tr ? JSON.parse(JSON.stringify(tr)) : null;
}

/* The track's own things onto a pattern, from the track it replaces. */
export function keepTrack(pat, from) {
    for (const f of TRACK_KEEP) pat[f] = JSON.parse(JSON.stringify(from[f]));
    return pat;
}

/* An empty slot: a blank pattern, the track's own things kept. */
export function blankPattern(from) {
    const p = createTrack();
    p.mutSeed = from.mutSeed;
    if (from.mode === MODE_DRUM) p.mode = MODE_DRUM;     /* a Move kit's empty pattern is still a kit */
    return keepTrack(p, from);
}

/* Slot k of track t as it is now (the live track if it's playing), or null. */
export function slotContent(tracks, pats, t, k) {
    return pats[t].cur === k ? (isEmptyPattern(tracks[t]) ? null : tracks[t]) : pats[t].slots[k];
}

/* Is slot k used on any of these tracks? */
export function slotUsed(tracks, pats, ts, k) {
    return ts.some((t) => !!slotContent(tracks, pats, t, k));
}
