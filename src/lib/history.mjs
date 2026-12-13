/*
 * Undo / redo of step edits, per track. Pure, unit-tested.
 *
 * Before an edit changes a track, the caller takes a checkpoint: a copy of
 * that track's step data, tagged with a gesture id. Further edits in the same
 * gesture (one held step, one clear) add nothing, so a gesture undoes as one.
 * A new checkpoint clears the redo list.
 *
 * Step data only: notes and per-step values. Mutes, transpose and settings
 * are live controls, not undone; except a checkpoint taken with live = true
 * (Capture into Notes, which turns EVOL / SPICE off) also keeps those two.
 */

import { STEP_FIELDS as FIELDS } from "./model.mjs";
import { groupOf, setFor } from "./seqsets.mjs";
import { snapKit, applyKit } from "./drum.mjs";

export const HISTORY_MAX = 32;

/* A copy of one of the track's sequences (the playing one by default; Notes,
 * Euclid and Gen each have their own, see seqsets.mjs). */
export function snapTrack(tr, group = groupOf(tr.mode), live = false) {
    if (group === "drum") {                               /* Drum mode: the whole kit, every lane */
        const s = { group, kit: snapKit(tr), loop: [tr.start, tr.length] };
        if (live) s.live = { mutAmt: tr.mutAmt || 0, spice: tr.spice || 0, trans: tr.trans || 0 };
        return s;
    }
    const src = setFor(tr, group, groupOf(tr.mode)) || tr;
    const s = { group, steps: src.steps.map((n) => n.slice()), loop: [tr.start, tr.length] };
    for (const f of FIELDS) s[f] = src[f].slice();
    if (live) s.live = { mutAmt: tr.mutAmt || 0, spice: tr.spice || 0, trans: tr.trans || 0 };
    return s;
}

/* Put a copy back into the sequence it came from, playing or not. */
export function applySnap(tr, s) {
    if (s.kit) applyKit(tr, s.kit);
    else {
        const dst = (s.group && setFor(tr, s.group, groupOf(tr.mode))) || tr;
        dst.steps = s.steps.map((n) => n.slice());
        for (const f of FIELDS) dst[f] = s[f].slice();
    }
    if (s.loop) { tr.start = s.loop[0]; tr.length = s.loop[1]; }
    if (s.live) { tr.mutAmt = s.live.mutAmt; tr.spice = s.live.spice; if (s.live.trans !== undefined) tr.trans = s.live.trans; }
}

export function createHistory(max = HISTORY_MAX) {
    const undos = [];                     /* { t, gid, snap } */
    const redos = [];                     /* { t, snap } */
    return {
        clear() { undos.length = 0; redos.length = 0; },   /* a new project: nothing to undo */
        get canUndo() { return undos.length > 0; },
        get canRedo() { return redos.length > 0; },
        /* Call BEFORE changing track t. */
        checkpoint(t, gid, tr, live = false) {
            const last = undos[undos.length - 1];
            if (last && last.t === t && last.gid === gid) return;
            undos.push({ t, gid, snap: snapTrack(tr, undefined, live) });
            if (undos.length > max) undos.shift();
            redos.length = 0;
        },
        /* A gesture that isn't a track's steps (pattern slot paste / clear):
         * its own undo and redo functions. */
        custom(undo, redo) {
            undos.push({ t: -1, custom: { undo, redo } });
            if (undos.length > max) undos.shift();
            redos.length = 0;
        },
        /* Pattern slots: a track's history leaves with its pattern (and comes
         * back with it). */
        takeTrack(t) {
            const out = { undos: undos.filter((e) => e.t === t), redos: redos.filter((e) => e.t === t) };
            for (const list of [undos, redos]) for (let i = list.length - 1; i >= 0; i--) if (list[i].t === t) list.splice(i, 1);
            return out;
        },
        putTrack(saved) {
            if (!saved) return;
            undos.push(...saved.undos);
            redos.push(...saved.redos);
            while (undos.length > max) undos.shift();
        },
        /* Restore the last checkpoint into tracks; returns the track index,
         * -2 for a custom gesture, or -1 (nothing to undo). */
        undo(tracks) {
            const e = undos.pop();
            if (!e) return -1;
            if (e.custom) { e.custom.undo(); redos.push(e); return -2; }
            redos.push({ t: e.t, snap: snapTrack(tracks[e.t], e.snap.group, !!e.snap.live) });
            applySnap(tracks[e.t], e.snap);
            return e.t;
        },
        redo(tracks) {
            const e = redos.pop();
            if (!e) return -1;
            if (e.custom) { e.custom.redo(); undos.push(e); return -2; }
            undos.push({ t: e.t, gid: -1, snap: snapTrack(tracks[e.t], e.snap.group, !!e.snap.live) });
            applySnap(tracks[e.t], e.snap);
            return e.t;
        },
    };
}
