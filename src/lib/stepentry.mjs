/*
 * Step entry (hold Record + Play, Notes / Chords / Arp): play a note or chord,
 * it goes on the cursor step and the cursor moves on. Pure cursor maths
 * here; ui.js does the buttons. Unit-tested.
 *
 *   advance(cursor, by, start, len) -> the next cursor, wrapping inside the
 *       loop [start, start + len). A cursor outside the loop comes in at the
 *       loop start first.
 *   entryLength(steps, pps) -> a step length (track units, as nearestLength
 *       takes) for a note held over `steps` steps at the track's rate.
 */
import { nearestLength } from "./model.mjs";

export const ENTRY_ADVANCES = [1, 2, 3, 4, 6, 8, 12, 16];

export function inLoop(cursor, start, len) { return cursor >= start && cursor < start + len; }

export function advance(cursor, by, start, len) {
    if (len <= 0) return start;
    const rel = inLoop(cursor, start, len) ? cursor - start : 0;
    return start + ((((rel + by) % len) + len) % len);
}

export function entryLength(steps, pps) {
    return nearestLength(Math.min(128, Math.max(1, steps) * pps / 3));
}
