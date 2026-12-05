/*
 * Recording: how a recorded or captured note changes a step, and what the
 * eraser takes off. Pure, unit-tested; ui.js does undo, sending and saving.
 */

import { transposeInScale } from "./scales.mjs";
import { nearestLength, resetStepValues } from "./model.mjs";

/* The note to store so it plays back as heard: the track's live transpose
 * taken back off. */
export function storedNote(tr, note, root, scale) {
    if (!tr.trans) return note;
    const back = transposeInScale([note], root, scale, -tr.trans);
    return back ? back[0] : note;
}

/*
 * Write one recorded note (already stored-form) to step s.
 *   ev: { note, vel, len32, nudge, chord }
 *   replace: Replace mode (else Overdub)
 *   lastChord: the chord last written to this step in this take / capture
 *     (undefined if none): Replace swaps the step only for a different chord
 * A fresh step takes the note's velocity, length and nudge; otherwise the
 * note is added (up to 8). Returns true if the step changed.
 */
export function writeRecordedNote(tr, s, ev, replace, lastChord) {
    const fresh = !tr.steps[s].length || (replace && lastChord !== ev.chord);
    if (fresh) {
        resetStepValues(tr, s, ev.vel, nearestLength(ev.len32));
        tr.steps[s] = [ev.note];
        tr.nud[s] = ev.nudge;
        return true;
    }
    if (tr.steps[s].includes(ev.note) || tr.steps[s].length >= 8) return false;
    tr.steps[s] = [...tr.steps[s], ev.note].sort((x, y) => x - y);
    return true;
}

/* The eraser: take these (stored-form) notes off step s. A step left empty
 * gets default values. Returns true if it changed. */
export function eraseNotes(tr, s, notes) {
    const left = tr.steps[s].filter((n) => !notes.has(n));
    if (left.length === tr.steps[s].length) return false;
    tr.steps[s] = left;
    if (!left.length) resetStepValues(tr, s);
    return true;
}
