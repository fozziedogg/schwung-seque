/*
 * Shift + step, Move's meanings (Move manual), plus 13 = go to Move.
 * 1 Projects (Move: Set overview; Session view is the Note/Session button), 2 Setup, 3 Workflow, 5 Tempo, 6 Metronome, 7 Groove, 9 Keys &
 * Scales, 10 Full Velocity, 13 Move, 15 Double loop, 16 Quantize. Pure.
 */

import { STEPS } from "./model.mjs";

export const SHIFT_STEPS = [0, 1, 2, 4, 5, 6, 8, 9, 12, 14, 15];
/* The step whose icon stays lit while its page is open. */
export const PAGE_STEP = { projects: 0, project: 0, global: 1, workflow: 2, tempo: 4, groove: 6, keys: 8 };
/* Move's icons under the step buttons are their own LEDs: internal CC 16-31. */
export const ICON_FIRST = 16;

/* Does Shift + step b do something on this track now? (15 = double: only if
 * the doubled loop still fits in 4 pages.) */
export function shiftStepAvailable(b, tr) {
    if (!SHIFT_STEPS.includes(b)) return false;
    if (b === 14) return tr.start + 2 * tr.length <= STEPS;
    return true;
}
