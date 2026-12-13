/*
 * The knobs: what each one does right now (its ROLE), and what it shows when
 * you touch or turn it, Move-style (name, value in large type, a bar).
 * One role table drives turning, the knob screen, the knob grid and
 * Delete-reset, so they can never disagree. Pure, unit-tested.
 *
 * knobRole(i, { held, mode }) -> role string or null   (layout v3: user, 2026-11-23)
 *   knobs 1-4, this track:  vel len trans speed   (new-step defaults, live transpose, speed)
 *   knobs 5-8, this mode:   Notes: none; Chords: size inv spread strum; Arp: later
 *   held step:              vel len tune nudge | prob cond rat rvel
 *   Shift = the same knob in bigger jumps (transpose and tune move by octaves).
 *   MIDI CCs belong to Performance mode.
 *
 * describeKnob(i, ctx) -> { scope, name, value, bar } or null
 *   ctx.entry  step entry is on (knob 3 = STEP SIZE, ctx.entryAdv an ENTRY_ADVANCES index)
 *   ctx: { step, velocity, length, trans, speed, shift, mode, chord, stepMs, euc, loopLen }
 *   ctx.euc    { op, v: [A, B] } and ctx.eucVoice 0 / 1 (Euclid)
 *   ctx.gen    { dens, range, move, seed } (Gen); ctx.arp { ptrn, spd, range, dist, steps, gate } (Arp)
 *   ctx.stepMs the track's step in ms at the current tempo (for nudge)
 *   ctx.step   the held step: { index, notes, vel, len, nud, prob, cond, rat, rvel } or null
 *              (index -1: ALL STEPS, the values shown are the first filled step's)
 *   ctx.chord  { size, inv, spread, strum } (Chords mode)
 *   bar: { kind: "uni", frac 0..1 } | { kind: "bi", frac -1..1 } | null
 */

import {
    LENGTHS, LEN_INF, lengthLabel, lengthBeats, nudgeLabel, NUDGE_MAX, CONDITIONS, PROBS, RATCHET_MAX, ratchetVel,
    TRANSPOSE_MAX, SPEEDS, signed, noteName, ARP_PATTERNS, ARP_SPEEDS,
} from "./model.mjs";
import { CHORD_SIZES, SPREADS, STRUM_MAX, BASSES, HOLDS } from "./chords.mjs";
import { BOOLS, PLAY_MODES } from "./euclid.mjs";
import { ENTRY_ADVANCES } from "./stepentry.mjs";
import { deviceOf, paramOf } from "./devices.mjs";
import { LFO_SHAPES, LFO_DESTS, LFO_SHORT, LFO_SYNC_RATES, LFO_FREE_RATES, lfoRateLabel } from "./lfo.mjs";
import { humStage, ROLES } from "./drum.mjs";

export const MODE_NOTES = 0, MODE_CHORDS = 1, MODE_ARP = 2, MODE_EUCLID = 3, MODE_GEN = 4, MODE_POLY = 5, MODE_DRUM = 6;
export const MODES_ON_BUTTON_3 = [MODE_EUCLID, MODE_GEN, MODE_POLY];
/* A drum track: Drum mode, or Track Type DRUM (user 2026-12-02): HUM and ROLE
 * on Performance, no FOLLOW or keyboard, and the key / scale never moves it. */
export function isDrumTrack(tr) { return tr.mode === MODE_DRUM || tr.dtype === 1; }
/* Where EVOL (pitches) and SPICE (rhythm / feel) work (user 2026-12-03), and
 * what the screen says elsewhere. */
const EVOL_MODES = [MODE_NOTES, MODE_CHORDS, MODE_GEN, MODE_ARP, MODE_POLY];
const SPICE_MODES = [MODE_NOTES, MODE_CHORDS, MODE_ARP, MODE_DRUM, MODE_EUCLID];
export function evolOk(tr) { return EVOL_MODES.includes(tr.mode); }
export function spiceOk(tr) { return SPICE_MODES.includes(tr.mode); }
export const EVOL_NOT = "NOT EUCLID / DRUMS", SPICE_NOT = "NOT GEN / GEARS";
/* Four-letter mode names for the screen, by mode number. GEN and EUC are
 * reserved for the generative and euclidean modes on the later list. */
export const MODE_SHORT = ["NOTE", "CHRD", "ARP", "EUC", "GEN", "GEAR", "DRUM"];

const HELD = ["vel", "len", "tune", "nudge", "prob", "cond", "rat", "rvel"];
const HELD_ARP = ["vel", "len", "tune", "nudge", "prob", "cond", "aptn", "arng"];   /* 7-8: this step's arp */
const HELD_CHORDS = ["vel", "len", "tune", "nudge", "ssize", "sinv", "sspread", "sstrum"]; /* 5-7: this step's chord (size, inversion, spread), 8: its strum */
const COMMON = ["vel", "len", "trans", "speed"];
const MODE_KNOBS = [
    [null, null, null, null],                     /* Notes */
    ["bass", "strum", "hold", "spread"],          /* Chords (LEAD: the top row's last pad) */
    ["ptrn", "aspd", "arange", "dist"],           /* Arp */
    [null, null, null, null],                     /* Euclid: see EUCLID */
    [null, null, null, null],                     /* Gen: see GEN */
];

/* Euclid: all eight knobs are the current voice's (a Shift tap toggles A / B);
 * BOOL is shared. No step editing: steps only mute hits. */
const EUCLID = ["evel", "elen", "etune", "erate", "ehits", "esteps", "ebool", "eplay"];   /* (rotate: Loop + Left / Right, every mode) */   /* the current voice's (Shift taps A <-> B) */
/* Gen: a live line, all eight knobs its own. */
const GEN = ["gvel", "glen", "gtune", "grate", "dens", "grange", "gsteps", "vary"];
/* POLY: VELO LEN TUNE RATE as in every mode (TUNE: a held step, else all 8
 * notes), knobs 5-8 = the 4 rhythm dividers (labelled with what each drives). */
const POLY = ["pvel", "plen", "ptune", "prate", "pdiv", "pdiv", "pdiv", "pdiv"];
/* Drum: the selected drum's VELO LEN PROB, the kit's RATE, its Euclid HITS
 * STPS ROT and accents; a held step: as Notes, no TUNE (a kit can't be retuned). */
/* Session view: no knobs of its own for now. */
/* Session view (user 2026-12-04): EVOL+ / SHIZ+ / HUM+ on top of each track's own, STUTTER's rate (its pad under it); 5-8 free. */
const SESSION = ["gevo", "gshz", "ghum", "gstu", null, null, null, null];
const SESSION_SHIFT = ["gevo", "gshz", "ghum", "gsts", null, null, null, null];
const DRUM = ["dvel", "dlen", "dprob", "speed", "dhits", "dsteps", "dacnt", null];
const HELD_DRUM = ["vel", "len", null, "nudge", "prob", "cond", "rat", "rvel"];

/* Performance view: CCs on 1-4 (Shift held / double-tapped: 5-8), 5-6 later, MUT, SPICE. */
/* Performance (user 2026-12-02): the track's live effects, each above its pad;
 * Shift (or double-tapped Shift: latched) = the 8 CC knobs. */
const PERFORMANCE = ["harm", "frng", "fphr", "fmode", "mut", "spice", "ldep", "lrate"];
/* A drum track's Performance (user 2026-12-04): ROLE (a DRUM-type track's), HUM, SHIZ,
 * -, -, -, LFO. A kit: no ROLE knob (each drum's own). The groove: the Groove page. */
const DRUM_PERF = ["trole", "hum", "spice", null, null, null, "ldep", "lrate"];
const DRUM_PERF_SHIFT = ["trole", "hum", "sfocus", null, null, null, "lpol", "lsync"];

export function knobRole(i, { held, mode, perf, entry, perfMove, shift, ccAll, eucHit, drumPad, session, drumType, ccOff }) {
    const kit = mode === MODE_DRUM || !!drumType;        /* a drum track: Drum mode, or Track Type DRUM */
    /* double-tapped Shift (latched), in every mode and view (user 2026-12-05): all 8
     * knobs are the selected track's CC knobs; a MOVE track: knob 1 = its Move volume */
    if (ccAll && !held) return perfMove ? (i === 0 ? "mvol" : null) : "cc";
    /* CC mode, a step held (Move): the 8 CC knobs set that step's values (its lanes) */
    if (ccAll && held && !perfMove) return "ccstep";
    if (session) return (shift ? SESSION_SHIFT : SESSION)[i] || null;   /* Session view: the song's macros and effects */
    if (mode === MODE_DRUM && eucHit && !perf) return i === 0 ? "dhvel" : null;   /* a Euclidean drum hit held: its velocity */
    if (mode === MODE_DRUM && drumPad && !held && !perf && i === 3) return "dnudge";   /* a drum pad held: knob 4 nudges its whole lane */
    if (perf && !held && kit && !ccAll) {               /* a drum track: its own (a kit: ROLE per drum, Shift + its pad) */
        const r = (shift ? DRUM_PERF_SHIFT : DRUM_PERF)[i];
        return r === "trole" && !drumType ? null : r;
    }
    if (perf && !held && shift && !ccAll) {             /* Shift: a knob's second job (EVOL: DRIFT, LFO: polarity, LRATE: sync) */
        const r = PERFORMANCE[i];
        if (r === "mut") return "drift";
        return r === "ldep" ? "lpol" : r === "lrate" ? "lsync" : r === "spice" ? "sfocus" : r;   /* HARM / RNGE: bigger jumps (in onKnob) */
    }
    if (perf && !held) return ((perfMove || ccOff) && PERFORMANCE[i] === "cc" ? null : PERFORMANCE[i]) || null;   /* MOVE / MOONO tracks: no CC knobs (their own: Sample) */
    if (entry && !held && i === 2) return "sadv";        /* step entry: knob 3 = how far each entry moves */
    if (mode === MODE_EUCLID) return shift && i === 7 ? "eoct" : EUCLID[i] || null;   /* Shift + PLAY: its octaves */
    if (mode === MODE_GEN) return GEN[i] || null;
    if (mode === MODE_POLY) return POLY[i] || null;
    if (mode === MODE_DRUM) return (held ? HELD_DRUM : DRUM)[i] || null;
    if (held) return (mode === MODE_ARP ? HELD_ARP : mode === MODE_CHORDS ? HELD_CHORDS : HELD)[i] || null;
    if (i === 2 && mode === MODE_ARP) return "atune";   /* Arp: TUNE moves its chords (live transpose: Performance) */
    if (i < 4) return COMMON[i];
    return (MODE_KNOBS[mode] || MODE_KNOBS[0])[i - 4];
}

const notesText = (notes) => notes.slice(0, 3).map(noteName).join(" ") + (notes.length > 3 ? " +" : "");
const lenFrac = (len8) => len8 === LEN_INF ? 1 : Math.max(0, LENGTHS.indexOf(len8)) / (LENGTHS.length - 1);

/* A knob's label in the 2x4 knob grid: four characters at most. */
const SHORT = {
    VELOCITY: "VELO", LENGTH: "LEN", "LENGTH (BEATS)": "LEN", TRANSPOSE: "TRNS", RATE: "RATE", TUNE: "TUNE", NUDGE: "NUDG",
    CONDITION: "COND", PROBABILITY: "PROB", RATCHETS: "RTCH", "RATCHET VELOCITY": "RVEL",
    "CHORD SIZE": "SIZE", INVERSION: "INV", VOICING: "VOIC", BASS: "BASS",  HITS: "HITS", ROTATE: "ROT", "SECOND HITS": "HIT2", COMBINE: "BOOL", STEPS: "STPS",
    MUTATE: "MUT", SHIZ: "SHIZ", EVOLVE: "EVOL", DRIFT: "DRFT", HARMONY: "HARM", PHRASE: "PHRS", "FOLLOW MODE": "FMOD", HUMANIZE: "HUM", DENSITY: "DENS", RANGE: "RNGE", MOVE: "MOVE", VARIATION: "VARY",
    PATTERN: "PTRN", "ARP SPEED": "SPD", OCTAVES: "RNGE", DISTANCE: "DIST", "STEP PATTERN": "PTRN", "STEP OCTAVES": "RNGE",
    SPREAD: "SPRD", STRUM: "STRM", ACCENTS: "ACNT", "ACCENT ROTATE": "AROT", "STEP SIZE": "STEP", "LFO DEPTH": "LFO", "LFO RATE": "LRAT", "LFO SHAPE": "SHPE", "LFO DESTINATION": "DEST",
};
export const LABEL_MAX = 4;
/* A length in a knob-grid cell: the note value if it's short ("1/16"), else beats ("1.25"). */
export function shortLength(len32) { const b = lengthBeats(len32); return b.length <= 4 ? b : String(len32 / 8).slice(0, 4); }
/* Transpose shows its amount once it's off zero ("T+9"). */
/* The knob grid while a step is held long: the step's values instead of names. */
export function knobValueLabel(d) { return d ? String(d.short || d.value).slice(0, 5) : ""; }

export function knobLabel(d) {
    if (!d) return "";
    if (d.ccShort) return d.ccShort;                      /* a CC knob: the device's short name */
    if (d.name === "TRANSPOSE" && d.value !== "0") return "T" + d.value;
    if (d.name.startsWith("RHYTHM ")) return d.short;       /* POLY: the divider itself, "/3" */
    return (SHORT[d.name] || d.name).slice(0, LABEL_MAX);
}

/* How far a TUNE has moved this touch (user 2026-12-04): scale steps, whole
 * octaves named ("+3", "-1 OCT", "+1 OCT +2"); 0: "0". `size`: the scale's notes. */
export function movedText(m, size = 7) {
    if (!m) return "0";
    const sg = m < 0 ? "-" : "+", a = Math.abs(m), o = Math.floor(a / size), r = a - o * size;
    return o ? sg + o + " OCT" + (r ? " " + sg + r : "") : sg + r;
}
/* A TUNE's view: the notes as they are now, big; how far they've moved this touch under it (user 2026-12-04). */
function tuneView(scope, notesNow, short, ctx, bar = null) {
    const m = ctx.tuneMoved || 0;
    return { scope, name: "TUNE", value: notesNow, sub: m ? "MOVED " + movedText(m, ctx.scaleSize) : "", short, bar };
}

/* a knob's job in a describeKnob context (the knob grid: with and without Shift) */
export function knobRoleOf(i, ctx) {
    return knobRole(i, { held: !!ctx.step, mode: ctx.mode, perf: ctx.perf, entry: ctx.entry, perfMove: ctx.perfMove, shift: ctx.shift, ccAll: ctx.ccAll, eucHit: !!ctx.eucHit, drumPad: !!ctx.drumPad, session: !!ctx.session, followPad: !!ctx.followPad, drumType: !!ctx.drumType, ccOff: !!ctx.ccOff });
}

export function describeKnob(i, ctx) {
    const s = ctx.step;
    const role = knobRoleOf(i, ctx);
    if (!role) return null;
    if (s) {
        const scope = s.index < 0 ? "ALL STEPS" : "STEP " + (s.index + 1);
        switch (role) {
        case "tune": return tuneView(ctx.shift ? scope + " OCTAVES" : scope, notesText(s.notes), noteName(s.notes[0]), ctx);
        case "vel": return { scope, name: "VELOCITY", value: String(s.vel), bar: { kind: "uni", frac: s.vel / 127 } };
        case "len": return { scope, name: "LENGTH (BEATS)", value: lengthBeats(s.len), short: shortLength(s.len), bar: { kind: "uni", frac: lenFrac(s.len) } };
        case "nudge": {
            /* fraction of the step, and what that is in ms at the current tempo */
            const ms = ctx.stepMs ? Math.round(s.nud / 24 * ctx.stepMs) : null;
            return {
                scope: ms === null ? scope : scope + "  " + (ms > 0 ? "+" : "") + ms + " MS",
                name: "NUDGE", value: s.nud ? nudgeLabel(s.nud) + " STEP" : "0", short: nudgeLabel(s.nud),
                bar: { kind: "bi", frac: s.nud / NUDGE_MAX },
            };
        }
        case "prob": return {
            scope, name: "PROBABILITY", value: s.prob + "%",
            bar: { kind: "uni", frac: s.prob / 100 },
        };
        case "cond": return {
            scope, name: "CONDITION", value: CONDITIONS[s.cond], short: s.cond ? CONDITIONS[s.cond] : "-",
            bar: { kind: "uni", frac: s.cond / (CONDITIONS.length - 1) },
        };
        case "aptn": return {
            scope, name: "STEP PATTERN", value: s.aptn ? ARP_PATTERNS[s.aptn - 1] : "TRACK", short: s.aptn ? undefined : "TRK",
            bar: { kind: "uni", frac: s.aptn / ARP_PATTERNS.length },
        };
        case "arng": return {
            scope, name: "STEP OCTAVES", value: s.arng ? s.arng + " OCT" : "TRACK", short: s.arng ? s.arng + "OCT" : "TRK",
            bar: { kind: "uni", frac: s.arng / 4 },
        };
        case "rvel": {
            /* drawn, not written: one bar per hit, as tall as its velocity
             * (the step's ratchet count, or a 4-hit preview if it has none) */
            const hits = s.rat > 1 ? s.rat : 4;
            const graph = Array.from({ length: hits }, (_, h) => ratchetVel(127, hits, h, s.rvel) / 127);
            const shape = s.rvel === 0 ? "FLAT" : s.rvel > 0 ? "FADE IN" : "FADE OUT";
            return { scope, name: "RATCHET VELOCITY", value: shape, short: signed(s.rvel), graph, bar: null };
        }
        case "ssize": case "sinv": case "sspread": {    /* this step's chord, rebuilt on its root */
            const c = s.shape || { size: 0, inv: 0, spread: 0 };
            if (role === "ssize") return { scope, name: "CHORD SIZE", value: CHORD_SIZES[c.size], bar: { kind: "uni", frac: c.size / (CHORD_SIZES.length - 1) } };
            if (role === "sinv") return { scope, name: "INVERSION", value: ["ROOT", "1ST", "2ND", "3RD", "4TH"][c.inv] || String(c.inv), bar: { kind: "uni", frac: c.inv / (2 + c.size) } };
            return { scope, name: "SPREAD", value: SPREADS[c.spread], bar: { kind: "uni", frac: c.spread / (SPREADS.length - 1) } };
        }
        case "sstrum": return {
            scope, name: "STRUM", value: s.strm ? s.strm + " MS" : "OFF", short: s.strm ? String(s.strm) : "-",
            bar: { kind: "uni", frac: (s.strm || 0) / STRUM_MAX },
        };
        case "ccstep": {                                  /* CC mode: this step's value for CC knob i */
            const slot = ctx.cc[i], x = paramOf(ctx.device || "generic", slot.num, slot.ch === undefined ? -1 : slot.ch);
            const lane = ctx.motion && ctx.motion["cc" + i];
            const v = s.index >= 0 && lane && lane[s.index] !== null && lane[s.index] !== undefined ? lane[s.index] : null;
            return { scope: scope + "  CC " + slot.num, name: x.name, short: v === null ? "--" : String(v), ccShort: x.short,
                value: v === null ? "--" : String(v), sub: v === null ? "TURN TO SET (NOW " + slot.val + ")" : "DELETE + TOUCH: CLEAR",
                bar: { kind: "uni", frac: ((v === null ? slot.val : v) - slot.min) / Math.max(1, slot.max - slot.min) } };
        }
        case "rat": return {
            scope, name: "RATCHETS", value: String(s.rat),
            bar: { kind: "uni", frac: (s.rat - 1) / (RATCHET_MAX - 1) },
        };
        default: return null;
        }
    }
    const c = ctx.chord || { size: 0, inv: 0, spread: 0, strum: 0 };
    switch (role) {
    case "vel": return { scope: ctx.mode === MODE_ARP && ctx.arpLatched ? "LATCHED ARP + NEW STEPS" : "NEW STEPS", name: "VELOCITY", value: String(ctx.velocity), bar: { kind: "uni", frac: ctx.velocity / 127 } };
    case "len": return { scope: "NEW STEPS", name: "LENGTH (BEATS)", value: lengthBeats(ctx.length), short: lengthLabel(ctx.length), bar: { kind: "uni", frac: lenFrac(ctx.length) } };
    case "trans": {
        const t = ctx.trans || 0;
        return {
            scope: ctx.shift ? "SEQUENCE OCTAVES" : "SEQUENCE", name: "TRANSPOSE", value: signed(t),
            bar: { kind: "bi", frac: t / TRANSPOSE_MAX },
        };
    }
    case "sadv": {
        const a = ctx.entryAdv || 0, n = ENTRY_ADVANCES[a];
        return { scope: "STEP ENTRY", name: "STEP SIZE", value: n + (n === 1 ? " STEP" : " STEPS"), short: String(n), bar: { kind: "uni", frac: a / (ENTRY_ADVANCES.length - 1) } };
    }
    case "dhvel": {                                       /* a Euclidean drum hit held: its own velocity */
        const h = ctx.eucHit;
        return { scope: "DRUM " + (h.k + 1) + " HIT " + (h.j + 1), name: "VELOCITY", value: String(h.vel), sub: h.own ? "" : "THE DRUM'S", bar: { kind: "uni", frac: h.vel / 127 } };
    }
    case "dnudge": {                                      /* a drum pad held + knob 4: its whole lane */
        const d = ctx.drum || { lane: { hits: 0, shift: 0 }, k: 0 }, l = d.lane;
        if (l.hits > 0) return { scope: "DRUM " + (d.k + 1) + " EUCLID", name: "LANE SHIFT", value: l.shift ? (l.shift > 0 ? "+" : "") + l.shift + "/24" : "0", bar: { kind: "bi", frac: l.shift / 23 } };
        const n = ctx.drumNudge || 0;
        return { scope: "DRUM " + (d.k + 1) + " ALL HITS", name: "NUDGE", value: (n > 0 ? "+" : "") + n + "/24", short: (n > 0 ? "+" : "") + n, sub: "LEFT / RIGHT: A STEP", bar: { kind: "bi", frac: Math.max(-1, Math.min(1, n / 24)) } };
    }
    case "dvel": case "dlen": case "dprob": case "dhits": case "dsteps": case "drot": case "dacnt": {
        const d = ctx.drum || { lane: { vel: 100, len: 1, prob: 100, hits: 0, steps: 16, rot: 0, acnt: 0, arot: 0 }, k: 0, nhits: 0 };
        const l = d.lane, scope = "DRUM " + (d.k + 1) + (l.hits > 0 ? " EUCLID" : "");
        switch (role) {
        case "dvel": return { scope, name: "VELOCITY", value: String(l.vel), bar: { kind: "uni", frac: l.vel / 127 } };
        case "dlen": return { scope, name: "LENGTH (BEATS)", value: lengthBeats(l.len), short: shortLength(l.len), bar: { kind: "uni", frac: lenFrac(l.len) } };
        case "dprob": return { scope, name: "PROBABILITY", value: l.prob + "%", bar: { kind: "uni", frac: l.prob / 100 } };
        case "dhits": return { scope, name: "HITS", value: l.hits ? l.hits + " / " + l.steps : "OFF", sub: l.hits ? "EUCLID: HAND HITS KEPT" : "HAND-PROGRAMMED", short: l.hits ? String(l.hits) : "OFF", bar: { kind: "uni", frac: l.hits / l.steps } };
        case "dsteps": return { scope, name: "STEPS", value: String(l.steps), sub: l.hits ? "" : "EUCLID ONLY (HITS > 0)", bar: { kind: "uni", frac: l.steps / 64 } };
        case "drot": return { scope, name: "ROTATE", value: String(l.rot), bar: { kind: "uni", frac: l.steps > 1 ? l.rot / (l.steps - 1) : 0 } };
        default:
            if (ctx.shift) return { scope, name: "ACCENT ROTATE", value: String(d.nhits ? l.arot % d.nhits : 0) + (d.nhits ? " OF " + d.nhits : ""), bar: { kind: "uni", frac: d.nhits > 1 ? (l.arot % d.nhits) / (d.nhits - 1) : 0 } };
            return { scope, name: "ACCENTS", value: l.acnt ? Math.min(l.acnt, d.nhits) + " OF " + d.nhits : "OFF", short: l.acnt ? String(l.acnt) : "OFF", sub: "SHIFT: ROTATE", bar: { kind: "uni", frac: d.nhits ? Math.min(1, l.acnt / d.nhits) : 0 } };
        }
    }
    case "speed": {
        const sp = ctx.speed === undefined ? 2 : ctx.speed;
        return { scope: ctx.mode === MODE_DRUM ? "KIT" : "TRACK", name: "RATE", value: SPEEDS[sp].label, bar: { kind: "uni", frac: sp / (SPEEDS.length - 1) } };
    }
    case "cc": {                                          /* knob i = CC slot i; named by the track's device */
        const slot = ctx.cc[i], x = paramOf(ctx.device || "generic", slot.num, slot.ch === undefined ? -1 : slot.ch);
        return { scope: deviceOf(ctx.device).name + "  CC " + slot.num + (x.ch >= 0 ? " CH" + (x.ch + 1) : ""), name: x.name, short: x.short, ccShort: x.short,
            sub: "JOG: ANOTHER PARAMETER", value: String(slot.val), bar: { kind: "uni", frac: (slot.val - slot.min) / Math.max(1, slot.max - slot.min) } };
    }
    case "ldep": {                                        /* the track's LFO: depth, bipolar (Shift: polarity) */
        const l = ctx.lfo, on = l && l.on;
        const drift = l && LFO_DESTS[l.dest] === "DRIFT";   /* no shape or polarity */
        return { scope: "LFO " + (l ? LFO_DESTS[l.dest] + (drift ? "" : " " + LFO_SHORT[l.shape] + (l.uni ? " UNI" : "")) : "") + (on ? "" : "  (OFF)"), name: "LFO DEPTH",
            value: l ? (l.depth > 0 ? "+" : "") + l.depth + "%" : "", bar: { kind: "bi", frac: l ? l.depth / 100 : 0 } };
    }
    case "mvol": {                                        /* a MOVE track, Shift + knob 1: its volume on Move (read back from Move) */
        const db = ctx.moveVolDb;
        const v = ctx.moveTrack < 0 ? "MOVE T1-T4 ONLY" : db === null || db === undefined ? "TURN" : db <= -70 ? "-INF" : (db > 0 ? "+" : "") + db.toFixed(1) + " DB";
        return { scope: "MOVE T" + ((ctx.moveTrack ?? -1) + 1) + ", ON MOVE", name: "TRACK VOLUME", value: v, short: db === null || db === undefined ? "VOL" : String(Math.round(db)),
            bar: db === null || db === undefined ? null : { kind: "uni", frac: Math.max(0, Math.min(1, (db + 60) / 66)) } };
    }
    case "lpol": { const l = ctx.lfo, drift = l && LFO_DESTS[l.dest] === "DRIFT";
        return { scope: "LFO", name: "LFO POLARITY", value: drift ? "NONE" : l && l.uni ? "UNIPOLAR" : "BIPOLAR", sub: drift ? "DRIFT HAS NONE" : "LEFT BI, RIGHT UNI", bar: { kind: "uni", frac: l && l.uni && !drift ? 1 : 0 } }; }
    case "lsync": { const l = ctx.lfo; return { scope: "LFO", name: "LFO SYNC", value: l && l.sync ? "BARS" : "TIME", sub: "LEFT BARS, RIGHT TIME", bar: { kind: "uni", frac: l && l.sync ? 0 : 1 } }; }
    case "drift": { const d = ctx.evolDrift || 0; return { scope: "EVOL", name: "DRIFT", value: d ? d + "%" : "HOLD", sub: "KEEPS MOVING EACH PASS", bar: { kind: "uni", frac: d / 100 } }; }
    case "lshape": return { scope: "LFO", name: "LFO SHAPE", value: ctx.lfo ? LFO_SHAPES[ctx.lfo.shape] : "", bar: { kind: "uni", frac: ctx.lfo ? ctx.lfo.shape / (LFO_SHAPES.length - 1) : 0 } };
    case "ldest": return { scope: "LFO", name: "LFO DESTINATION", value: ctx.lfo ? LFO_DESTS[ctx.lfo.dest] : "", bar: { kind: "uni", frac: ctx.lfo ? ctx.lfo.dest / (LFO_DESTS.length - 1) : 0 } };
    case "lrate": {                                       /* synced (bars) or free (seconds); Shift: which */
        const l = ctx.lfo;
        const n = l ? (l.sync ? LFO_SYNC_RATES.length : LFO_FREE_RATES.length) - 1 : 1, x = l ? (l.sync ? l.srate : l.frate) : 0;
        return { scope: l && l.sync ? "LFO, SYNCED" : "LFO, FREE", name: "LFO RATE", value: l ? lfoRateLabel(l) : "", bar: { kind: "uni", frac: x / n } };
    }
    case "trole": return { scope: "DRUM TRACK, PERFORM", name: "ROLE", value: ROLES[ctx.trole || 0], sub: ctx.roleOn === 0 ? "OFF: NO GROOVE / HUM" : "HOW GROOVE / HUM PLAY IT", bar: { kind: "uni", frac: (ctx.trole || 0) / (ROLES.length - 1) } };
    case "gevo": { const v = ctx.gEvol || 0; return { scope: "SONG", name: "EVOL+", value: v ? "+" + v + "%" : "OFF", sub: "ON TOP OF EACH TRACK'S", short: "EVL+", bar: { kind: "uni", frac: v / 100 } }; }
    case "gshz": { const v = ctx.gShiz || 0; return { scope: "SONG", name: "SHIZ+", value: v ? "+" + v + "%" : "OFF", sub: "ON TOP OF EACH TRACK'S", short: "SHZ+", bar: { kind: "uni", frac: v / 100 } }; }
    case "ghum": { const v = ctx.gHum || 0; return { scope: "SONG, DRUM TRACKS", name: "HUM+", value: v ? "+" + v : "OFF", sub: "ON TOP OF EACH TRACK'S", short: "HUM+", bar: { kind: "uni", frac: v / 16 } }; }
    case "gstu": return { scope: ctx.gStutDrums ? "SONG, DRUM TRACKS" : "SONG, ALL TRACKS", name: "STUTTER", value: ctx.stutter || "", sub: ctx.gStutOn ? "STUTTERING" : "HOLD THE PAD BELOW", short: "STUT", bar: null };
    case "gsts": return { scope: "SONG STUTTER", name: "TRACKS", value: ctx.gStutDrums ? "DRUMS" : "ALL", short: "STRK", bar: null };
    case "hum": return { scope: ctx.drumType ? "DRUM TRACK, PERFORM" : "KIT, PERFORM", name: "HUMANIZE", value: ctx.hum ? ctx.hum + " / 16" : "OFF", sub: humStage(ctx.hum || 0), short: "HUM", bar: { kind: "uni", frac: (ctx.hum || 0) / 16 } };
    case "mut": {                                         /* EVOL (was MUT); Shift: DRIFT */
        const scope = ctx.evolOk ? "PERFORM" : EVOL_NOT;
        const a = ctx.mutAmt || 0;
        return { scope, name: "EVOLVE", value: a ? a + "%" : "OFF", sub: a ? ["", "GENTLE", "DEVELOP", "WANDER", "WILD"][a <= 25 ? 1 : a <= 50 ? 2 : a <= 75 ? 3 : 4] : "", bar: { kind: "uni", frac: a / 100 } };
    }
    case "sfocus": { const f = ctx.spiceEnd || 0; return { scope: "SHIZ", name: "WHERE", value: f ? (f >= 100 ? "THE END" : f + "% TO END") : "ANYWHERE", short: f ? f + "%" : "ALL", sub: "SHIFT: STEERS TO THE LOOP'S END", bar: { kind: "uni", frac: f / 100 } }; }
    case "spice": return { scope: ctx.spiceOk ? "PERFORM" : SPICE_NOT, name: "SHIZ", value: ctx.spice ? ctx.spice + "%" : "OFF", bar: { kind: "uni", frac: ctx.spice / 100 } };
    case "atune": {                                       /* how far it's moved this touch, and the first chord now */
        if (ctx.arpLatched) {                             /* latched: the pads' arp, moved live */
            const v = ctx.arpShift || 0, t = movedText(v, ctx.scaleSize);
            return { scope: ctx.shift ? "LATCHED ARP, OCTAVES" : "LATCHED ARP, SCALE STEPS", name: "TUNE", value: t, sub: "LIVE: STEPS UNCHANGED", short: v ? t : "TUNE", bar: { kind: "bi", frac: Math.max(-1, Math.min(1, v / 14)) } };
        }
        const m = ctx.tuneMoved || 0, notes = ctx.atuneNotes || [];
        const moved = movedText(m, ctx.scaleSize);
        return { scope: ctx.shift ? "ARP: ITS CHORDS, OCTAVES" : "ARP: ITS CHORDS, SCALE STEPS", name: "TUNE",
            value: notes.length ? notesText(notes) : "NO CHORDS", sub: m ? "MOVED " + moved : "FIRST CHORD", short: notes.length ? noteName(notes[0]) : "TUNE", bar: null };
    }
    case "evel": case "elen": case "etune": case "erate": case "ehits": case "erot": case "esteps": case "ebool": case "eplay": case "eoct": {
        const e = ctx.euc, k = ctx.eucVoice || 0, v = e.v[k];
        const scope = "EUCLID " + (k ? "B" : "A");
        switch (role) {
        case "evel": return { scope, name: "VELOCITY", value: String(v.vel), bar: { kind: "uni", frac: v.vel / 127 } };
        case "elen": return { scope, name: "LENGTH (BEATS)", value: lengthBeats(v.len), short: lengthLabel(v.len), bar: { kind: "uni", frac: lenFrac(v.len) } };
        case "etune": return tuneView(scope, notesText(v.notes), noteName(v.notes[0]), ctx, { kind: "uni", frac: v.notes[0] / 127 });
        case "erate": return { scope, name: "RATE", value: SPEEDS[v.rate].label, bar: { kind: "uni", frac: v.rate / (SPEEDS.length - 1) } };
        case "ehits": return { scope, name: "HITS", value: v.hits + " / " + v.steps, bar: { kind: "uni", frac: v.hits / v.steps } };
        case "erot": return { scope, name: "ROTATE", value: String(v.rot), bar: { kind: "uni", frac: v.steps > 1 ? v.rot / (v.steps - 1) : 0 } };
        case "esteps": return { scope, name: "STEPS", value: String(v.steps), bar: { kind: "uni", frac: v.steps / 64 } };
        case "eoct": { const o = v.oct || 1; return { scope: scope + ", SHIFT", name: "PLAY OCTAVES", value: o + (o > 1 ? " OCTAVES" : " OCTAVE"), short: o + " OCT", sub: v.play ? "ITS NOTES, THEN AN OCTAVE UP" : "PULSE: NO OCTAVES", bar: { kind: "uni", frac: (o - 1) / 3 } }; }
        case "eplay": { const p = v.play || 0; return { scope, name: "PLAY", value: PLAY_MODES[p], short: p ? PLAY_MODES[p].slice(0, 4) : "PULS", sub: p ? "ONE NOTE A HIT, IN ORDER" : "ALL ITS NOTES EACH HIT", bar: { kind: "uni", frac: p / (PLAY_MODES.length - 1) } }; }
        default: return { scope: "EUCLID A + B", name: "COMBINE", value: BOOLS[e.op], bar: { kind: "uni", frac: e.op / (BOOLS.length - 1) } };
        }
    }
    case "ptrn": case "aspd": case "arange": case "dist": {
        const a = ctx.arp || { ptrn: 0, spd: 3, range: 1, dist: 0, steps: 4 };
        if (role === "ptrn") return { scope: "ARP", name: "PATTERN", value: ARP_PATTERNS[a.ptrn], bar: { kind: "uni", frac: a.ptrn / (ARP_PATTERNS.length - 1) } };
        if (role === "aspd") return { scope: "ARP", name: "ARP SPEED", value: ARP_SPEEDS[a.spd].label, bar: { kind: "uni", frac: a.spd / (ARP_SPEEDS.length - 1) } };
        if (role === "arange") return { scope: "ARP", name: "OCTAVES", value: a.range + " OCT", bar: { kind: "uni", frac: (a.range - 1) / 3 } };
        return {
            scope: "ARP, " + a.steps + " REPEATS", name: "DISTANCE", value: a.dist ? signed(a.dist) + " STEPS" : "OFF",
            bar: { kind: "bi", frac: a.dist / 12 },
        };
    }
    case "gvel": case "glen": case "gtune": case "grate": case "gsteps": {
        const g = ctx.gen;
        if (role === "gvel") return { scope: "GEN", name: "VELOCITY", value: String(g.vel), bar: { kind: "uni", frac: g.vel / 127 } };
        if (role === "glen") return { scope: "GEN", name: "LENGTH (BEATS)", value: lengthBeats(g.len), short: lengthLabel(g.len), bar: { kind: "uni", frac: lenFrac(g.len) } };
        if (role === "grate") return { scope: "GEN", name: "RATE", value: SPEEDS[g.rate].label, bar: { kind: "uni", frac: g.rate / (SPEEDS.length - 1) } };
        if (role === "gsteps") return { scope: "GEN", name: "STEPS", value: String(g.steps), bar: { kind: "uni", frac: g.steps / 64 } };
        const ns = g.pool.length > 1 ? g.pool : [ctx.genBase >= 0 ? ctx.genBase : 48];
        return tuneView(g.pool.length > 1 ? "GEN, FROM" : "GEN, FROM UP", notesText(ns), noteName(ns[0]), ctx, { kind: "uni", frac: ns[0] / 127 });
    }
    case "dens": case "grange": case "move": case "vary": {
        const g = ctx.gen || { dens: 50, range: 7, move: 2, seed: 1 };
        if (role === "dens") return { scope: "GEN", name: "DENSITY", value: g.dens + "%", bar: { kind: "uni", frac: g.dens / 100 } };
        if (role === "grange") return { scope: "GEN", name: "RANGE", value: (g.range + 1) + " NOTES", bar: { kind: "uni", frac: g.range / 48 } };
        if (role === "move") return { scope: "GEN", name: "MOVE", value: "UP TO " + g.move, bar: { kind: "uni", frac: (g.move - 1) / 6 } };
        return { scope: "GEN", name: "VARIATION", value: "#" + g.seed, bar: null };
    }
    case "frng": case "fphr": {                           /* Session knobs 6-7: FOLLOW's zone and shape */
        const scope = "T" + ((ctx.sel || 0) + 1) + " FOLLOW";
        if (role === "frng") { const r = ctx.frange || 0, o = Math.floor(r / 12), m = r % 12;
            return { scope, name: "RANGE", value: r ? "+-" + (o ? o + " OCT" + (m ? " +" + m : "") : m) : "OFF", short: r ? "+-" + r : "OFF", sub: r ? "EITHER WAY OF ITS NOTES" : "NO LIMIT", bar: { kind: "uni", frac: r / 36 } }; }
        return { scope, name: "PHRASE", value: ["OFF", "RISE", "FALL", "ARCH", "VALLEY", "SINE", "RANDOM"][ctx.fphrase || 0], sub: "A SHAPE ACROSS THE LOOP", bar: { kind: "uni", frac: (ctx.fphrase || 0) / 6 } };
    }
    case "fmode": return { scope: "T" + ((ctx.sel || 0) + 1) + " FOLLOW", name: "FOLLOW MODE", value: ctx.fmode ? "VOICE" : "SHIFT",
        sub: ctx.fmode ? "EACH NOTE TO THE CHORD" : "THE MELODY MOVES", bar: null };
    case "harm": {                                        /* Performance knob 1: FOLLOW's interval */
        const h = ctx.harm || 0, v = h ? (h > 0 ? "+" : "") + h : "0";
        const sub = ctx.chordSrc < 0 ? "NO CHORD SOURCE" : !ctx.canFollow ? (ctx.sel === ctx.chordSrc ? "THE CHORD SOURCE" : "DRUMS DON'T FOLLOW") : ctx.follow ? "FOLLOWS T" + (ctx.chordSrc + 1) : "FOLLOW OFF (PAD 1)";
        return { scope: "T" + ((ctx.sel || 0) + 1) + " FOLLOW", name: "HARMONY", value: v + " STEPS", short: v, sub, bar: { kind: "bi", frac: h / 7 } };
    }
    case "pvel": case "plen": case "ptune": case "prate": case "pdiv": {
        const p = ctx.poly;
        if (role === "pvel" && ctx.polyHeld >= 0) {      /* a step held: its own */
            const s = ctx.polyHeld >> 2, k = ctx.polyHeld & 3, own = p.svel && p.svel[s][k], v = own || p.vel;
            return { scope: "GEARS " + "AB"[s] + (k + 1), name: "VELOCITY", value: String(v), sub: own ? "" : "THE TRACK'S", bar: { kind: "uni", frac: v / 127 } };
        }
        if (role === "pvel" && ctx.allHeld) {           /* Sample: every step's (their range as you turn) */
            const vs = [0, 1].flatMap((sq) => [0, 1, 2, 3].map((k) => (p.svel && p.svel[sq][k]) || p.vel));
            const lo = Math.min(...vs), hi = Math.max(...vs);
            return { scope: "GEARS ALL STEPS", name: "VELOCITY", value: lo === hi ? String(lo) : lo + "-" + hi, short: String(hi), sub: "DIFFERENCES KEPT", bar: { kind: "uni", frac: hi / 127 } };
        }
        if (role === "pvel") return { scope: "GEARS", name: "VELOCITY", value: String(p.vel), sub: p.svel && p.svel.some((r) => r.some(Boolean)) ? "STEPS WITHOUT THEIR OWN" : "", bar: { kind: "uni", frac: p.vel / 127 } };
        if (role === "plen") return { scope: "GEARS", name: "LENGTH (BEATS)", value: lengthBeats(p.len), short: shortLength(p.len), bar: { kind: "uni", frac: lenFrac(p.len) } };
        if (role === "prate") return { scope: "GEARS", name: "RATE", value: SPEEDS[p.rate].label, bar: { kind: "uni", frac: p.rate / (SPEEDS.length - 1) } };
        if (role === "pdiv") {
            const k = i - 4, d = p.div[k], r = ["NOTHING", "A", "B", "A + B"][p.route[k]];
            return { scope: "GEARS, TO " + r, name: "RHYTHM " + (k + 1), value: "/ " + d, short: "/" + d + ["-", "A", "B", "AB"][p.route[k]], bar: { kind: "uni", frac: (d - 1) / 15 } };
        }
        const h = ctx.polyHeld;
        if (h >= 0) {
            const n = ctx.polyNotes[h >> 2][h & 3];
            return tuneView((h < 4 ? "A" : "B") + " STEP " + ((h & 3) + 1), noteName(n), noteName(n), ctx);
        }
        return tuneView(ctx.shift ? "GEARS, ALL NOTES, OCTAVES" : "GEARS, ALL NOTES", notesText(ctx.polyNotes[0]), noteName(ctx.polyNotes[0][0]), ctx);
    }
    case "spread": return {
        scope: "CHORDS", name: "SPREAD", value: SPREADS[c.spread || 0], sub: ["CLOSE VOICINGS", "2ND NOTE UP AN OCTAVE", "2ND AND 4TH UP AN OCTAVE"][c.spread || 0],
        bar: { kind: "uni", frac: (c.spread || 0) / (SPREADS.length - 1) },
    };
    case "hold": return {
        scope: "CHORDS", name: "HOLD", value: HOLDS[c.hold ? 1 : 0], sub: c.hold ? "SOUNDS UNTIL THE NEXT CHORD" : "",
        bar: { kind: "uni", frac: c.hold ? 1 : 0 },
    };
    case "bass": return {
        scope: "CHORDS", name: "BASS", value: BASSES[c.bass], sub: c.bass ? "THE ROOT, UNDER EACH CHORD" : "",
        bar: { kind: "uni", frac: c.bass / (BASSES.length - 1) },
    };
    case "strum": return {
        scope: "CHORDS: PADS + NEW STEPS", name: "STRUM", value: c.strum ? c.strum + " MS" : "OFF",
        bar: { kind: "uni", frac: c.strum / STRUM_MAX },
    };
    default: return null;
    }
}

/*
 * Knob ring colour (the LED under each knob, palette index on CC 71-78).
 * Off = the knob does nothing right now. Otherwise a hue (track colour for
 * knobs 1-4, the mode's colour for 5-8, white while a step is held) at one of
 * three brightnesses for the value: dark, dim, full. Never off while it works.
 * hue: a palette colour 1-26 (has dim 63+2c and dark 64+2c partners), or
 * KNOB_WHITE for the grey ramp.
 */
export const KNOB_WHITE = -1;
const WHITE_RAMP = [124, 118, 120];            /* dark grey, light grey, white */
/* knobs 5-8 ring hue per mode, none a track's colour: Chords Vivid Yellow, Arp
 * Hot Magenta, Euclid (its voices' own), Gen Dull Green, GEARS Teal Green */
export const MODE_KNOB_HUE = [0, 7, 21, 18, 10, 12, 6];

export function knobLevel(d) {
    if (!d) return -1;
    const f = !d.bar ? 0.5 : Math.abs(d.bar.frac);
    return f < 0.34 ? 0 : f < 0.67 ? 1 : 2;
}

export function knobLedColor(d, hue) {
    const lv = knobLevel(d);
    if (lv < 0 || hue === 0) return 0;
    if (hue === KNOB_WHITE) return WHITE_RAMP[lv];
    return [64 + 2 * hue, 63 + 2 * hue, hue][lv];
}
