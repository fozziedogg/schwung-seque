/*
 * Mutate and Spice, as LIVE LAYERS: the steps you wrote are never edited;
 * these change what is played. Pure, unit-tested.
 *
 * Mutate (MUT 0..16, user 2026-11-27): PITCH ONLY (rhythm is Spice's) and
 * CUMULATIVE, like Qu-Bit Bloom's branches: a seeded list of 16 melodic
 * operations, MUT n = the first n applied in order, so turning up drifts
 * further and turning back undoes it in the same order. Ops draw on the
 * melody's own notes first; the loop's first note (the anchor) and the
 * downbeats stay put until the wild end.
 *   1-5   ornaments: a neighbour note, an octave flip, on weak steps
 *   6-11  development (Live 12-ish): recombine two steps' pitches, sequence
 *         a beat up / down, widen the intervals, mirror a beat, reverse a beat
 *   12-16 wild: octave leaps, chord stacks, a full pitch reshuffle, the
 *         anchor moves, half the loop sequenced
 * The layer per step: src (play that step's notes instead, -1 = its own),
 * deg (scale steps), oct (octaves), add (a scale-step interval stacked on
 * top, 0 = none). Empty steps stay empty.
 *
 * Spice: a fixed random pattern of length and ratchet changes per step,
 * scaled by an amount 0..100.
 */

import { createRng } from "./generate.mjs";
import { transposeInScale, SCALES } from "./scales.mjs";
import { STEPS } from "./model.mjs";
import { spiceAt } from "./spice.mjs";
import { MODE_ARP } from "./knobview.mjs";

export const MUT_LEVELS = 16;

export function emptyMutation() {
    return { src: new Array(STEPS).fill(-1), deg: new Array(STEPS).fill(0), oct: new Array(STEPS).fill(0), add: new Array(STEPS).fill(0) };
}
export function hasMutation(m) {
    return !!m && (m.src.some((x) => x >= 0) || m.deg.some((x) => x) || m.oct.some((x) => x) || m.add.some((x) => x));
}

/* A note's scale degree, counted from the root's C-1 octave (off-scale: the one below). */
function degreeOf(note, root, scale) {
    const st = SCALES[scale].steps, rel = note - root, oct = Math.floor(rel / 12), pc = rel - oct * 12;
    let k = 0;
    for (let x = 0; x < st.length; x++) if (st[x] <= pc) k = x;
    return oct * st.length + k;
}

/* The ordered operations for a loop: 16 of them, each a function that edits
 * the layer. Seeded; depends only on the steps' notes, the key and the seed. */
export function mutationOps(tr, start, len, seed, root, scale) {
    let cur = createRng(seed);                           /* while choosing ops; then each op its own */
    const rnd = () => cur();
    const pick = (a) => a[rnd() % a.length];
    const sign = () => (rnd() % 2 ? 1 : -1);
    const filled = [];
    for (let i = start; i < start + len; i++) if (tr.steps[i].length) filled.push(i);
    if (!filled.length) return [];
    const anchor = filled[0];
    const weak = filled.filter((i) => i !== anchor && (i - start) % 4 !== 0);
    const free = filled.filter((i) => i !== anchor);
    const somewhere = weak.length ? weak : free.length ? free : filled;
    const beats = [];                                    /* groups of 4 steps that have notes */
    for (let b = start; b < start + len; b += 4) {
        const g = filled.filter((i) => i >= b && i < b + 4);
        if (g.length) beats.push(g);
    }
    const nonAnchorBeats = beats.filter((g) => !g.includes(anchor));
    const someBeat = () => pick(nonAnchorBeats.length ? nonAnchorBeats : beats);
    /* the step's current lowest note's degree, through what's applied so far */
    const lowDeg = (m, i) => degreeOf(Math.min(...tr.steps[m.src[i] >= 0 ? m.src[i] : i]), root, scale) + m.deg[i] + m.oct[i] * SCALES[scale].steps.length;

    const ornament = [
        (m) => { const i = pick(somewhere); m.deg[i] += sign(); },                         /* neighbour note */
        (m) => { const i = pick(somewhere); m.oct[i] += sign(); },                         /* octave flip */
        (m) => { const i = pick(somewhere); m.deg[i] += 2 * sign(); },                     /* a third away */
    ];
    const development = [
        (m) => {                                                                            /* recombine two */
            if (free.length < 2) return;
            const a = pick(free); let b = pick(free); if (b === a) b = free[(free.indexOf(a) + 1) % free.length];
            const sa = m.src[a] >= 0 ? m.src[a] : a, sb = m.src[b] >= 0 ? m.src[b] : b;
            m.src[a] = sb; m.src[b] = sa;
        },
        (m) => { const d = sign() * (1 + (rnd() % 2)); for (const i of someBeat()) m.deg[i] += d; },   /* sequence a beat */
        (m) => {                                                                            /* widen the intervals */
            const a = lowDeg(m, anchor);
            for (const i of free) m.deg[i] += Math.round((lowDeg(m, i) - a) * 0.5);
        },
        (m) => {                                                                            /* mirror a beat */
            const g = someBeat(), axis = lowDeg(m, g[0]);
            for (const i of g.slice(1)) m.deg[i] += 2 * (axis - lowDeg(m, i));
        },
        (m) => {                                                                            /* reverse a beat's pitches */
            const g = someBeat(), srcs = g.map((i) => (m.src[i] >= 0 ? m.src[i] : i)), degs = g.map((i) => m.deg[i]);
            g.forEach((i, k) => { m.src[i] = srcs[g.length - 1 - k]; m.deg[i] = degs[g.length - 1 - k]; });
        },
    ];
    const wild = [
        (m) => { for (let k = 0; k < 2; k++) { const i = pick(free.length ? free : filled); m.oct[i] += sign() * (1 + (rnd() % 2)); } },   /* leaps */
        (m) => { const i = pick(filled); m.add[i] = pick([2, 4, 7]); },                   /* stack a 3rd / 5th / octave */
        (m) => {                                                                            /* reshuffle every pitch */
            const srcs = free.map((i) => (m.src[i] >= 0 ? m.src[i] : i));
            for (let k = srcs.length - 1; k > 0; k--) { const r = rnd() % (k + 1); [srcs[k], srcs[r]] = [srcs[r], srcs[k]]; }
            free.forEach((i, k) => { m.src[i] = srcs[k]; });
        },
        (m) => { m.deg[anchor] += sign() * (2 + (rnd() % 3)); },                           /* the anchor moves */
        (m) => {                                                                            /* half the loop, sequenced */
            const half = start + Math.floor(len / 2), d = sign() * (2 + (rnd() % 3));
            for (const i of filled) if (i >= half) m.deg[i] += d;
        },
    ];
    const ops = [];
    for (let k = 0; k < MUT_LEVELS; k++) {
        const op = pick(k < 5 ? ornament : k < 11 ? development : wild);
        const opSeed = seed * 7919 + k * 104729 + 1;
        /* its own generator, fresh each run: MUT n is always exactly the same */
        ops.push((m) => { const was = cur; cur = createRng(opSeed); try { op(m); } finally { cur = was; } });
    }
    return ops;
}

/* MUT `level` (0..16): the first `level` operations, applied in order. */
export function makeMutation(tr, start, len, seed, level, root = 0, scale = 0) {
    const m = emptyMutation();
    const ops = mutationOps(tr, start, len, seed, root, scale);
    for (let k = 0; k < Math.min(level, ops.length); k++) ops[k](m);
    for (let i = 0; i < STEPS; i++) {                    /* keep it playable */
        m.deg[i] = Math.max(-14, Math.min(14, m.deg[i]));
        m.oct[i] = Math.max(-3, Math.min(3, m.oct[i]));
    }
    return m;
}

/* Mutate a Gen line (MIDI notes, -1 = rest) by MUT `level`: the same ladder
 * as a Notes loop, one note per step (a stacked note, op "stack", is left
 * out: Gen plays one note at a time). Rests stay rests. */
export function mutateLine(line, seed, level, root = 0, scale = 0) {
    if (!level || !line.length) return line.slice();
    const tr = { steps: line.map((n) => (n < 0 ? [] : [n])) };
    const m = makeMutation(tr, 0, Math.min(line.length, STEPS), seed, level, root, scale);
    return line.map((n, i) => {
        if (n < 0 || i >= STEPS) return n;
        let note = m.src[i] >= 0 && line[m.src[i]] >= 0 ? line[m.src[i]] : n;
        if (m.deg[i]) note = (transposeInScale([note], root, scale, m.deg[i]) || [note])[0];
        if (m.oct[i] && note + 12 * m.oct[i] >= 0 && note + 12 * m.oct[i] <= 127) note += 12 * m.oct[i];
        return note;
    });
}

/* What step i plays: its notes and values after Mutate and Spice (not transpose). */
export function playedStep(tr, i, root, scale, mut = tr.mut) {
    const m = mut;
    const src = i;                                       /* the step's own values: Mutate is pitch only */
    let notes = tr.steps[i];
    if (m && notes.length) {
        if (m.src[i] >= 0 && tr.steps[m.src[i]].length) notes = tr.steps[m.src[i]];
        if (m.deg[i]) notes = transposeInScale(notes, root, scale, m.deg[i]) || notes;
        if (m.oct[i]) { const o = notes.map((n) => n + 12 * m.oct[i]); if (o.every((n) => n >= 0 && n <= 127)) notes = o; }
        if (m.add[i]) {
            const top = transposeInScale([notes[notes.length - 1]], root, scale, m.add[i]);
            if (top && notes.length < 8) notes = [...new Set([...notes, top[0]])].sort((a, b) => a - b);
        }
    }
    const base = { vel: tr.vel[src], len: tr.len[src], nud: tr.nud[src], cond: tr.cond[src], prob: tr.prob[src], rat: tr.rat[src], rvel: tr.rvel[src] };
    /* Arp tracks: SHIZ plays inside the arp's runs (the engine, arp_shiz), not on its steps. */
    const sp = tr.mode === MODE_ARP ? { ...base, notes } : spiceAt(tr, i, notes, base);
    return { ...sp, aptn: tr.aptn[src], arng: tr.arng[src], strm: tr.strm ? tr.strm[src] : 0 };
}

/* Strength from how long Capture was held: a tap is subtle, 2 s is the most. */
export function strengthFromHold(ms) { return Math.max(0.15, Math.min(1, (ms - 150) / 1850 + 0.15)); }
