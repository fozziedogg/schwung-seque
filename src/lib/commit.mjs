/*
 * Capture in Arp / Euclid / Gen: what the mode plays, as ordinary steps (they
 * replace the Notes sequence), over the length the mode was using: Arp its
 * loop, Euclid the voices' full cycle, Gen its line (the loop takes that). Pure, unit-tested. Events are worked out the way the
 * DSP plays them (arp.c, euclid.c, gen_tick), then placed on the track's grid.
 */

import { ARP_PATTERNS, ARP_SPEEDS, SPEEDS, STEPS, RATCHET_MAX, LEN_INF, nearestLength } from "./model.mjs";
import { transposeInScale, SCALES } from "./scales.mjs";
import { BOOLS, voicePattern } from "./euclid.mjs";
import { createRng } from "./generate.mjs";

const PULSES_32ND = 3;

/* ---- Arp: a JS twin of src/dsp/arp.c ---- */

export function arpCycleLen(p, m) {
    if (m <= 1) return 1;
    const name = ARP_PATTERNS[p];
    if (name === "UP-DOWN" || name === "DOWN-UP") return 2 * m - 2;
    if (name === "PINKY" || name === "THUMB") return 2 * (m - 1);
    return m;
}
function place(p, m, k, rnd) {
    if (m <= 1) return 0;
    switch (ARP_PATTERNS[p]) {
    case "DOWN": return m - 1 - (k % m);
    case "UP-DOWN": { const q = k % (2 * m - 2); return q < m ? q : 2 * m - 2 - q; }
    case "DOWN-UP": { const q = k % (2 * m - 2); return m - 1 - (q < m ? q : 2 * m - 2 - q); }
    case "CONVERGE": { const q = k % m; return q % 2 === 0 ? q / 2 : m - 1 - (q - 1) / 2; }
    case "DIVERGE": { const q = m - 1 - (k % m); return q % 2 === 0 ? q / 2 : m - 1 - (q - 1) / 2; }
    case "PINKY": { const q = k % (2 * (m - 1)); return q % 2 ? m - 1 : q / 2; }
    case "THUMB": { const q = k % (2 * (m - 1)); return q % 2 ? 1 + (q - 1) / 2 : 0; }
    case "RANDOM": return rnd() % m;
    default: return k % m;                         /* UP, PLAYED */
    }
}
/* The arp's note j of a run over `notes` (played order), as arp_note_dist. */
export function arpNote(notes, p, range, dist, steps, root, scale, j, rnd) {
    if (!notes.length) return -1;
    const base = ARP_PATTERNS[p] === "PLAYED" ? notes.slice(0, 8) : notes.slice(0, 8).sort((a, b) => a - b);
    const n = base.length, m = n * Math.max(1, Math.min(4, range));
    const idx = place(p, m, j, rnd);
    let note = base[idx % n] + 12 * Math.floor(idx / n);
    if (dist && steps > 1) {
        const cycle = Math.floor(j / arpCycleLen(p, m));
        const moved = transposeInScale([note], root, scale, (cycle % steps) * dist);
        if (moved) note = moved[0];
    }
    return note >= 0 && note <= 127 ? note : -1;
}

/* scale_step (arp.c): `note` moved `deg` steps through the scale; -1 off the keyboard. */
function scaleStep(note, deg, root, scale) {
    const pcs = new Set((SCALES[scale] || SCALES[0]).steps);
    const inScale = (x) => pcs.has((((x - root) % 12) + 12) % 12);
    const dir = deg >= 0 ? 1 : -1;
    let x = note;
    for (let k = 0; k < Math.abs(deg); k++) { do { x += dir; } while (x >= 0 && x <= 127 && !inScale(x)); }
    return x >= 0 && x <= 127 ? x : -1;
}
/* arp_evolve (arp.c), exactly: EVOL on the notes inside an arp's run. */
export function arpEvolve(note, notes, k, amount, seed, root, scale) {
    const n = Math.min(notes.length, 8);
    if (amount <= 0 || note < 0 || n <= 0 || k < 0) return note;
    const stage = amount <= 25 ? 0 : amount <= 50 ? 1 : amount <= 75 ? 2 : 3;
    if (k === 0 && stage < 2) return note;
    if (hash3(seed >>> 0, k, 1) % 100 >= 10 + Math.trunc(amount * 6 / 10)) return note;
    const h = hash3(seed >>> 0, k, 2), dir = h & 1 ? 1 : -1;
    let out = note;
    if (stage === 0) {
        let best = -1;
        for (let i = 0; i < n; i++) for (let o = -10; o <= 10; o++) {
            const c = notes[i] + 12 * o;
            if (c < 0 || c > 127 || (dir > 0 ? c <= note : c >= note) || (c - note) * dir > 7) continue;
            if (best < 0 || (c - note) * dir < (best - note) * dir) best = c;
        }
        if (best >= 0) out = best;
    } else if (stage === 1) out = scaleStep(note, dir * (1 + ((h >>> 1) % 2)), root, scale);
    else if (stage === 2) out = (h >>> 3) % 3 === 0 ? note + 12 * dir : scaleStep(note, dir * (1 + ((h >>> 1) % 4)), root, scale);
    else {
        out = scaleStep(note, dir * (1 + ((h >>> 1) % 7)), root, scale);
        if (out >= 0 && (h >>> 4) % 3 === 0) out += h & 2 ? 12 : -12;
    }
    return out >= 0 && out <= 127 ? out : note;
}

/* arp_drift_seed (arp.c), exactly: DRIFT's dice for place k in round `round`. */
export function arpDriftSeed(seed, k, round, drift) {
    if (drift <= 0 || k < 0 || round < 0) return seed >>> 0;
    const span = 1 + Math.trunc((100 - Math.min(100, drift)) * 16 / 100);
    const phase = hash3(seed >>> 0, k, 9) % span;
    const epoch = Math.trunc((round + phase) / span);
    return ((seed >>> 0) + Math.imul(epoch, 0x9E3779B1)) >>> 0;
}

/* arp_shiz (arp.c), exactly: SHIZ on place k of a round of `per`, round `round`: { vel, skip, hits, oct }. */
const evRoll = (seed, k, round, salt) => hash3(((seed >>> 0) ^ Math.imul(round, 0x85EBCA6B)) >>> 0, k, salt) % 1000;
const evStage = (amount, lo) => Math.max(0, Math.min(1, f32(f32(amount - lo) / 25)));
export function arpShiz(amount, seed, k, per, round, vel) {
    const o = { vel, skip: 0, hits: 1, oct: 0 };
    if (amount <= 0 || k < 0) return o;
    per = Math.max(1, per);
    const feel = evStage(amount, 0), ghost = evStage(amount, 25), rat = evStage(amount, 50), fill = evStage(amount, 75);
    let v = vel;
    if (k === 0) v += Math.trunc(f32(22 * feel));
    else if (per >= 4 && k === Math.trunc(per / 2)) v += Math.trunc(f32(8 * feel));
    else v -= Math.trunc(f32((10 + (evRoll(seed, k, round, 3) % 12)) * feel));
    const last4 = (round & 3) === 3;
    if (k !== 0) {
        const r = evRoll(seed, k, round, 4);
        if (r < Math.trunc(f32(300 * ghost))) v = Math.trunc((v * 35) / 100);
        else if (r < Math.trunc(f32(420 * ghost))) o.skip = 1;
    }
    if (!o.skip) {
        const r = evRoll(seed, k, round, 5);
        const p = Math.trunc(f32(250 * rat)) + (last4 ? Math.trunc(f32(450 * fill)) : 0);
        if (r < p) o.hits = last4 && fill > 0 && evRoll(seed, k, round, 6) < 400 ? 3 : 2;
        if (last4 && evRoll(seed, k, round, 7) < Math.trunc(f32(300 * fill))) o.oct = evRoll(seed, k, round, 8) & 1 ? 1 : -1;
    }
    o.vel = Math.max(1, Math.min(127, v));
    return o;
}

/* Every note the Arp sequence plays in one pass of the loop: { p, notes, vel, len32 }, as the
 * engine plays it (arp_emit). evol { amount, seed, drift }: EVOL inside the runs (DRIFT: new
 * dice each round); shiz { amount, seed }: SHIZ inside them (accents, ghosts, rests, ratchets, fills).
 * step(s): the step as played ({ notes, vel }). Rounds count from this pass's start. */
export function arpEvents(tr, root, scale, step = (s) => ({ notes: tr.steps[s], vel: tr.vel[s] }), evol = null, shiz = null) {
    const pps = SPEEDS[tr.speed].pps, a = tr.arp, spd = ARP_SPEEDS[a.spd].pps;
    const gate32 = Math.max(1, Math.round(spd * a.gate / 100 / PULSES_32ND));
    const out = [];
    for (let k = 0; k < tr.length; k++) {
        const s = tr.start + k;
        if (!tr.steps[s].length) continue;
        const st = step(s), at = k * pps;
        if (!st.notes.length) continue;
        const ptrn = tr.aptn[s] ? tr.aptn[s] - 1 : a.ptrn, range = tr.arng[s] || a.range;
        const rnd = createRng(s + 1);
        const runLen = tr.len[s] * PULSES_32ND;
        const m = Math.min(st.notes.length, 8) * Math.max(1, range);
        const period = arpCycleLen(ptrn, m) * (a.dist && a.steps > 1 ? a.steps : 1);
        for (let j = 0; j * spd < runLen; j++) {
            let note = arpNote(st.notes, ptrn, range, a.dist, a.steps, root, scale, j, rnd);
            const place = j % period, round = Math.trunc((Math.trunc(at / spd) + j) / period);
            if (evol && evol.amount) note = arpEvolve(note, st.notes, place, evol.amount, arpDriftSeed(evol.seed, place, round, evol.drift || 0), root, scale);
            if (note < 0) continue;
            const sh = arpShiz(shiz ? shiz.amount : 0, shiz ? shiz.seed >>> 0 : 0, place, period, round, st.vel);
            if (sh.skip) continue;
            if (sh.oct && note + 12 * sh.oct >= 0 && note + 12 * sh.oct <= 127) note += 12 * sh.oct;
            const len32 = Math.max(1, Math.round(gate32 / sh.hits));
            for (let h = 0; h < sh.hits; h++)
                out.push({ p: at + j * spd + Math.round((spd * h) / sh.hits), notes: [note], vel: h ? Math.max(1, Math.trunc((sh.vel * (100 - 12 * h)) / 100)) : sh.vel, len32 });
        }
    }
    return { events: out, pulses: tr.length * pps };
}

/* A latched arp (the pads' notes, playing on their own) over `pulses` from
 * the loop's start, as the engine plays it: the track's pattern / range /
 * Steps, TUNE (shift, scale steps), EVOL / SHIZ inside its rounds. */
export function arpLatchEvents(tr, notes, vel, shift, root, scale, pulses, evol = null, shiz = null) {
    const a = tr.arp, spd = ARP_SPEEDS[a.spd].pps;
    const gate32 = Math.max(1, Math.round(spd * a.gate / 100 / PULSES_32ND));
    const out = [];
    if (!notes.length) return { events: out, pulses };
    const ns = notes.slice(0, 16), rnd = createRng(1);
    const m = Math.min(ns.length, 8) * Math.max(1, a.range);
    const period = arpCycleLen(a.ptrn, m) * (a.dist && a.steps > 1 ? a.steps : 1);
    for (let j = 0; j * spd < pulses; j++) {
        let note = arpNote(ns, a.ptrn, a.range, a.dist, a.steps, root, scale, j, rnd);
        const place = j % period, round = Math.trunc(j / period);
        if (evol && evol.amount && note >= 0) note = arpEvolve(note, ns, place, evol.amount, arpDriftSeed(evol.seed, place, round, evol.drift || 0), root, scale);
        if (note >= 0 && shift) { const t = transposeInScale([note], root, scale, shift); note = t ? t[0] : note; }
        if (note < 0) continue;
        const sh = arpShiz(shiz ? shiz.amount : 0, shiz ? shiz.seed >>> 0 : 0, place, period, round, vel);
        if (sh.skip) continue;
        if (sh.oct && note + 12 * sh.oct >= 0 && note + 12 * sh.oct <= 127) note += 12 * sh.oct;
        const len32 = Math.max(1, Math.round(gate32 / sh.hits));
        for (let h = 0; h < sh.hits; h++)
            out.push({ p: j * spd + Math.round((spd * h) / sh.hits), notes: [note], vel: h ? Math.max(1, Math.trunc((sh.vel * (100 - 12 * h)) / 100)) : sh.vel, len32 });
    }
    return { events: out, pulses };
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const lcm = (a, b) => (a / gcd(a, b)) * b;

/* ---- Euclid: both voices over `pulses` ---- */

/* Pulses until both voices (the ones with hits) are back in line. */
export function euclidCycle(euc) {
    const live = euc.v.filter((v) => v.hits > 0);
    const vs = live.length ? live : euc.v.slice(0, 1);
    return vs.map((v) => SPEEDS[v.rate].pps * v.steps).reduce(lcm);
}

function combine(op, a, b) {
    switch (BOOLS[op]) {
    case "XOR": return a !== b ? (a ? 1 : 2) : 0;
    case "AND": return a && b ? 3 : 0;
    case "SUB": return a && !b ? 1 : 0;
    case "A FIRST": return a ? 1 : b ? 2 : 0;
    case "B FIRST": return b ? 2 : a ? 1 : 0;
    case "ACC": return a ? 1 : 0;
    default: return (a ? 1 : 0) | (b ? 2 : 0);
    }
}
/* Accents (as the DSP's accent_vel): accented hits `amount` louder than the
 * rest, always; with no room above, the rest drop instead. */
export function accentVel(vel, accented, amount) {
    const over = vel + amount - 127;
    return Math.max(1, Math.min(127, accented ? vel + amount : over > 0 ? vel - over : vel));
}

export function euclidEvents(euc, voiceNotes, pulses, accent = 0, spice = null) {
    const vs = euc.v.map((v) => ({ v, pps: SPEEDS[v.rate].pps, pat: voicePattern(v), pos: 0, rnd: createRng(7), last: 0 }));
    const out = [];
    for (let p = 0; p < pulses; p++) {
        const hit = vs.map(({ v, pps, pat }) => {
            if (p % pps) return false;
            const i = Math.floor(p / pps) % v.steps;
            return pat[i] && !v.mute.includes(i);
        });
        const c = combine(euc.op, hit[0], hit[1]);
        const isAcc = BOOLS[euc.op] === "ACC";
        for (let k = 0; k < 2; k++) {
            const spiced = spice && spice.amount && !(isAcc && k === 1);
            if (!(c & (1 << k))) {                       /* SPICE in a gap (the engine's euc_spice) */
                const ns = voiceNotes(vs[k].v);
                if (!spiced || p % vs[k].pps || !ns.length) continue;
                const g = { notes: [vs[k].last || ns[0]], vel: vs[k].v.vel, len32: 1, rat: 1, rvel: 0 };
                if (eucSpice(spice, k, vs[k], p, false, g)) out.push({ p, ...g });
                continue;
            }
            const vel = isAcc && k === 0 ? accentVel(vs[0].v.vel, hit[0] && hit[1], accent) : vs[k].v.vel;   /* ACC: B's hits accent A's */
            const ns = voiceNotes(vs[k].v), play = vs[k].v.play || 0;
            let e = { notes: ns, vel, len32: vs[k].v.len, rat: 1, rvel: 0 };
            if (play && ns.length) {                     /* PLAY: one note a hit, in order (from the start) */
                const note = arpNote(ns, play - 1, vs[k].v.oct || 1, 0, 1, 0, 0, vs[k].pos++, vs[k].rnd);
                if (note < 0) continue;
                e.notes = [note];
            }
            if (!e.notes.length) continue;
            vs[k].last = e.notes[e.notes.length - 1];
            if (spiced && !eucSpice(spice, k, vs[k], p, true, e)) continue;   /* SPICE: a weak hit dropped */
            out.push({ p, ...e });
        }
    }
    return { events: out, pulses };
}

/* ---- Gen: its line over `pulses` ---- */

export function genCycle(gen) { return SPEEDS[gen.rate].pps * gen.steps; }

export function genEvents(gen, line, pulses) {
    const pps = SPEEDS[gen.rate].pps, out = [];
    for (let p = 0, i = 0; p < pulses; p += pps, i++) {
        const k = i % gen.steps, n = line[k];
        if (n >= 0 && !gen.mute.includes(k)) out.push({ p, notes: [n], vel: gen.vel, len32: gen.len });
    }
    return { events: out, pulses };
}

/* ---- onto the track's grid ---- */

/* Events -> steps at `pps` pulses per step (the nearest step, the rest as
 * nudge; notes on one step become a chord), and the loop length in steps. */
export function eventsToSteps({ events, pulses }, pps, maxSteps = STEPS) {
    const steps = new Map();
    for (const e of events) {
        const x = e.p / pps, k = Math.round(x);
        if (k >= maxSteps) continue;
        const nud = Math.max(-12, Math.min(12, Math.round((x - k) * 24)));
        const s = steps.get(k);
        if (s) { for (const n of e.notes) if (!s.notes.includes(n) && s.notes.length < 8) s.notes.push(n); s.notes.sort((a, b) => a - b); if ((e.rat || 1) > s.rat) { s.rat = e.rat; s.rvel = e.rvel || 0; } }
        else steps.set(k, { notes: e.notes.slice(0, 8).sort((a, b) => a - b), vel: e.vel, len: nearestLength(e.len32), nud, rat: e.rat || 1, rvel: e.rvel || 0 });
    }
    return { steps, length: Math.max(1, Math.min(maxSteps, Math.ceil(pulses / pps))) };
}

/* ---- Euclid SPICE, as the engine plays it (engine.c euc_spice: the same
 * dice), so Capture writes what you heard ---- */
const f32 = Math.fround;
function hash3(a, b, c) {
    let h = (Math.imul(a >>> 0, 0x9E3779B1) ^ Math.imul((b + 0x7F4A7C15) >>> 0, 0x85EBCA6B) ^ Math.imul((c + 0x165667B1) >>> 0, 0xC2B2AE35)) >>> 0;
    h = (h ^ (h >>> 15)) >>> 0; h = Math.imul(h, 0x2C1B3C6D) >>> 0;
    h = (h ^ (h >>> 12)) >>> 0; h = Math.imul(h, 0x297A2D39) >>> 0;
    h = (h ^ (h >>> 15)) >>> 0;
    return h;
}
const metricP = (p) => (p % 96 === 0 ? 1 : p % 24 === 0 ? 0.75 : p % 12 === 0 ? 0.45 : 0.2);
const stage01 = (a, lo) => Math.max(0, Math.min(1, f32(f32(a - lo) / 0.25)));
const clampI = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
/* spice = { amount, seed, focus, t }; voice = { v, pps, pat }; e: the hit / gap (changed). */
export function eucSpice(spice, k, voice, p, hit, e) {
    const amt = f32(spice.amount / 100), pps = voice.pps, n = voice.v.steps || 16;
    const i = Math.floor(p / pps) % n;
    const on = (j) => voice.pat[j] && !voice.v.mute.includes(j);
    const prev = on((i + n - 1) % n);
    const strong = metricP(p), next = metricP(p + pps);
    const focus = f32(spice.focus / 100), tt = f32((i + 1) / n);
    const where = f32(f32(1 - focus) + f32(f32(focus * tt) * tt) * tt);
    const r = [0, 1, 2, 3, 4, 5].map((j) => f32((hash3(spice.seed >>> 0, ((Math.imul((spice.t * 2 + k) >>> 0, 131) >>> 0) + i) >>> 0, j + 11) % 1000) / 1000));
    const feel = stage01(amt, 0), orn = stage01(amt, 0.25), syn = stage01(amt, 0.5), fill = stage01(amt, 0.75);
    const zone = Math.floor(n / 4) > 2 ? Math.floor(n / 4) : 2;
    const z = i >= n - zone ? f32((i - (n - zone) + 1) / zone) : 0;
    if (!hit) {
        if (!prev) return false;
        if (fill > 0 && z > 0 && r[4] < f32(f32(fill * 0.6) * z)) {
            e.vel = clampI(Math.trunc(f32(45 + f32(z * 50))), 1, 127); e.rat = clampI(2 + Math.round(f32(fill * 2)), 2, RATCHET_MAX); e.rvel = 80;
            return true;
        }
        if (syn > 0 && r[2] < f32(f32(syn * 0.35) * where)) { e.vel = clampI(Math.trunc(f32(28 + f32(r[3] * 16))), 1, 127); return true; }
        return false;
    }
    const dv = strong >= 0.75 ? 18 : strong >= 0.45 ? 0 : -22;
    e.vel = clampI(Math.round(f32(e.vel + f32(feel * dv))), 1, 127);
    if (strong < 0.5 && next >= 0.75 && r[0] < f32(f32(orn * 0.7) * where)) { e.rat = r[1] < f32(orn * 0.5) ? 3 : 2; e.rvel = 60; }
    if (fill > 0 && z > 0 && r[4] < f32(fill * f32(0.4 + f32(0.5 * z)))) {
        e.rat = clampI(2 + Math.trunc(f32(r[5] * 3)), 2, RATCHET_MAX); e.rvel = 80;
        e.vel = clampI(e.vel + Math.round(f32(z * 20)), 1, 127);
    }
    if (fill > 0 && strong <= 0.2 && e.rat <= 1 && r[5] < f32(f32(fill * 0.2) * where)) return false;
    return true;
}

/* ---- Pass capture (Shift + Record): what the engine logged for a track's
 * last whole pass (engine.c pass_note / eng_pass_cc), back into steps ----
 * notes: [{ u, len, note, vel }]: u = place from the pass's start in 1/24
 * pulses (swing / GROOVE left out), len in 1/24 pulses (-1 = INF). Each
 * note goes on its nearest step, the rest a nudge (24ths of a step); a note
 * heard again on its step = a ratchet (the engine logs every hit at the first's place). -> Map(step -> { notes, vel, len, nud, rat }) */
export const PASS_U = 24;
export function passToSteps(notes, pps, maxSteps = STEPS) {
    const su = pps * PASS_U, steps = new Map(), hits = new Map();
    for (const e of notes.slice().sort((a, b) => a.u - b.u)) {
        let k = Math.round(e.u / su);
        if (k < 0) k = 0;                                /* an early note of the first step */
        if (k >= maxSteps) continue;
        const nud = Math.max(-12, Math.min(12, Math.round((e.u - k * su) / pps)));
        const len32 = e.len < 0 ? LEN_INF : Math.max(1, Math.round(e.len / (3 * PASS_U)));
        const s = steps.get(k);
        if (!s) { steps.set(k, { notes: [e.note], vel: e.vel, len: len32, nud, rat: 1 }); hits.set(k, new Map([[e.note, 1]])); continue; }
        const h = hits.get(k);
        if (h.has(e.note)) {                             /* again on its step: a ratchet */
            const n = h.get(e.note) + 1;
            h.set(e.note, n);
            s.rat = Math.min(RATCHET_MAX, Math.max(s.rat, n));
        } else if (s.notes.length < 8) { s.notes.push(e.note); s.notes.sort((a, b) => a - b); h.set(e.note, 1); }
    }
    for (const s of steps.values()) s.len = s.len === LEN_INF ? LEN_INF : nearestLength(s.len * s.rat);   /* (a ratchet's hits share its length) */
    return steps;
}
/* CC values logged (one a step: the last) onto the knobs that send them:
 * ccs [{ u, num, ch }], knobs [{ num, ch }] -> { "cc<k>": [value or null per step] } */
export function passToCcLanes(ccs, knobs, pps, maxSteps = STEPS) {
    const su = pps * PASS_U, out = {};
    for (const c of ccs.slice().sort((a, b) => a.u - b.u)) {
        const k = knobs.findIndex((s) => s.num === c.num && ((s.ch === undefined || s.ch < 0) ? -1 : s.ch) === c.ch);
        if (k < 0) continue;                             /* not one of the track's knobs */
        let i = Math.round(c.u / su);
        if (i < 0) i = 0;
        if (i >= maxSteps) continue;
        const key = "cc" + k;
        if (!out[key]) out[key] = new Array(STEPS).fill(null);
        out[key][i] = c.val;
    }
    return out;
}
