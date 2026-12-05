/*
 * Arp step lengths: a new Arp step is as long as one pass through its notes.
 * Pure, unit-tested.
 */

import { ARP_PATTERNS, ARP_SPEEDS, STEPS, nearestLength } from "./model.mjs";
import { MODE_ARP } from "./knobview.mjs";

/* Notes in one pass of an arp pattern over m notes (same as arp.c arp_cycle_len). */
export function arpCycle(ptrn, m) {
    if (m <= 1) return 1;
    const name = ARP_PATTERNS[ptrn];
    if (name === "UP-DOWN" || name === "DOWN-UP" || name === "PINKY" || name === "THUMB") return 2 * m - 2;
    return m;
}

/* A step length (1/32 notes) that plays step i's n notes once through, at the
 * arp speed, over its octaves, with its pattern (the step's own or the track's). */
export function arpAutoLen(tr, i, n) {
    const ptrn = tr.aptn[i] ? tr.aptn[i] - 1 : tr.arp.ptrn;
    const range = tr.arng[i] || tr.arp.range;
    return nearestLength(Math.min(128, arpCycle(ptrn, Math.min(8, n) * range) * ARP_SPEEDS[tr.arp.spd].pps / 3));
}

/* Steps whose length is still the automatic one (not set by hand). */
export function arpAutoSteps(tr) {
    if (tr.mode !== MODE_ARP) return [];
    const out = [];
    for (let i = 0; i < STEPS; i++) if (tr.steps[i].length && tr.len[i] === arpAutoLen(tr, i, tr.steps[i].length)) out.push(i);
    return out;
}
