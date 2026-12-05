/*
 * A Key (root) change moves every MEL track by the interval between the old
 * root and the new one (user 2026-12-03: snapping alone only nudged a few
 * notes). The shortest way round: C -> D up 2, C -> A down 3; a tritone goes
 * up when the root's number goes up, so switching back lands where you were.
 * A DRUM track (Drum mode or Track Type DRUM) never moves. Pure.
 */
import { isDrumTrack } from "./knobview.mjs";

export function rootShift(from, to) {
    let d = (((to - from) % 12) + 12) % 12;
    if (d > 6 || (d === 6 && to < from)) d -= 12;
    return d;
}

const mv = (n, d) => Math.max(0, Math.min(127, n + d));
const mvList = (a, d) => (Array.isArray(a) ? a.map((n) => mv(n, d)) : a);
const mvSteps = (steps, d) => (Array.isArray(steps) ? steps.map((s) => mvList(s, d)) : steps);

/* Every note a track (or a pattern slot of it) holds, moved d semitones, in place. */
export function shiftTrackNotes(tr, d) {
    if (!tr || !d || isDrumTrack(tr)) return tr;
    tr.steps = mvSteps(tr.steps, d);
    for (const g of Object.keys(tr.sets || {})) if (g !== "drum" && tr.sets[g]) tr.sets[g].steps = mvSteps(tr.sets[g].steps, d);
    if (tr.euc) tr.euc.v.forEach((v) => { v.notes = mvList(v.notes, d); });
    tr.eucNotes = mvList(tr.eucNotes, d);
    if (tr.gen) tr.gen.pool = mvList(tr.gen.pool, d);
    if (tr.genBase >= 0) tr.genBase = mv(tr.genBase, d);
    if (tr.poly) tr.poly.notes = tr.poly.notes.map((s) => mvList(s, d));
    return tr;
}
