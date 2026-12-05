/*
 * A track's sequences. Notes and Chords share one (your notes: two pad
 * layouts); Arp, Euclid and Gen each have their own (user, 2026-11-24: Arp's
 * chords-to-arpeggiate shouldn't mix with your notes). Switching mode never
 * overwrites another mode's steps, and switching back brings them back.
 * (Capture commits an Arp / Euclid / Gen sequence into your notes and clears it.) The live arrays on the track (steps, vel, len, ...) are
 * always the playing group's; the others wait in tr.sets[group]. Pure.
 */

import { STEP_FIELDS, STEPS, stepDefaults } from "./model.mjs";
import { MODE_ARP, MODE_EUCLID, MODE_GEN, MODE_POLY, MODE_DRUM } from "./knobview.mjs";

export const GROUPS = ["notes", "arp", "euc", "gen", "poly", "drum"];   /* drum: the selected lane (drum.mjs keeps the others) */

export function groupOf(mode) {
    return mode === MODE_ARP ? "arp" : mode === MODE_EUCLID ? "euc" : mode === MODE_GEN ? "gen" : mode === MODE_POLY ? "poly" : mode === MODE_DRUM ? "drum" : "notes";
}

/* An empty sequence: no notes, default step values. */
export function emptySet() {
    const d = stepDefaults();
    const set = { steps: Array.from({ length: STEPS }, () => []) };
    for (const f of STEP_FIELDS) set[f] = new Array(STEPS).fill(d[f]);
    return set;
}

/* The track's live sequence, taken off it (the arrays themselves). */
function takeLive(tr) {
    const set = { steps: tr.steps };
    for (const f of STEP_FIELDS) set[f] = tr[f];
    return set;
}
function putLive(tr, set) {
    tr.steps = set.steps;
    for (const f of STEP_FIELDS) tr[f] = set[f];
}

/* Switch the live sequence from one group to another. Returns true if the
 * group changed (the DSP then needs every step again). `fresh` tells whether
 * the group being brought in was empty (never made). */
export function switchGroup(tr, from, to) {
    if (from === to) return { changed: false, fresh: false };
    if (!tr.sets) tr.sets = {};
    tr.sets[from] = takeLive(tr);
    const set = tr.sets[to];
    delete tr.sets[to];
    putLive(tr, set || emptySet());
    return { changed: true, fresh: !set };
}

/* A stored (waiting) sequence's arrays, or the live ones if it's the playing
 * group: for undo across a switch. */
export function setFor(tr, group, liveGroup) {
    if (group === liveGroup) return null;
    if (!tr.sets) tr.sets = {};
    if (!tr.sets[group]) tr.sets[group] = emptySet();
    return tr.sets[group];
}
