/*
 * UI-side model: track colours, the 16-track mirror, chord capture and the
 * hold-a-step editing gesture. Pure, unit-tested with Node.
 */

import { eucDefaults } from "./euclid.mjs";
import { polyDefaults } from "./poly.mjs";
import { lfoDefaults } from "./lfo.mjs";
import { drumDefaults, ACCENT_DEFAULT } from "./drum.mjs";

export const TRACKS = 16;
export const PAGE = 16;                /* steps on one page (the 16 step buttons) */
export const PAGES = 8;                /* pages per track */
export const STEPS = PAGE * PAGES;     /* 128: steps a track can hold (8 bars of 16ths) */

/* One colour per track from Move's palette (Schwung constants.mjs), chosen
 * to be easy to tell apart. Each index 1-26 has a dim partner at 63 + 2i. */
export const TRACK_COLORS = [1, 3, 8, 9, 11, 13, 15, 16, 17, 19, 22, 23, 26, 25, 5, 14];
export function trackColor(t) { return TRACK_COLORS[t % TRACKS]; }
export function trackDim(t) { return 63 + 2 * TRACK_COLORS[t % TRACKS]; }

/* Note lengths, absolute, in 1/32 notes (8 = a quarter note), whatever the
 * track's speed. Labels are in quarter notes: "0.25" = a 1/16, "1" = a
 * quarter, "4" = a bar of 4/4. The knob steps through 0.125 (a 1/32), then
 * every 1/16 from 0.25 to 16. */
export const LENGTHS = [1, ...Array.from({ length: 64 }, (_, k) => 2 * (k + 1))];
export const LENGTH_DEFAULT = 1;
/* LEN = INF (Notes / Chords steps, one detent past the longest): a drone, held
 * until its step changes, the track mutes or Stop (the DSP's ENG_LEN_INF). */
export const LEN_INF = 255;
export const STEP_LENGTHS = [...LENGTHS, LEN_INF];
export const VELOCITY_DEFAULT = 100;
/* Short decimal form, in beats (quarter notes): "1.25". */
export function lengthLabel(len32) { return len32 === LEN_INF ? "INF" : String(len32 / 8); }
/* Readable form, in beats plus the rest as a note value: "1/16", "1 + 1/16",
 * "2 + 3/16", "4". Under a beat it is just the note value. */
export function lengthBeats(len32) {
    if (len32 === LEN_INF) return "INF";
    const beats = Math.floor(len32 / 8), rest = len32 % 8;       /* rest in 1/32 notes */
    let frac = "";
    if (rest) {
        const g = rest % 4 === 0 ? 4 : rest % 2 === 0 ? 2 : 1;
        frac = rest / g + "/" + 32 / g;
    }
    if (!beats) return frac;
    return frac ? beats + " + " + frac : String(beats);
}
/* The nearest knob value to any length in 1/32 notes. */
export function nearestLength(len32) {
    let best = LENGTHS[0];
    for (const l of LENGTHS) if (Math.abs(l - len32) < Math.abs(best - len32)) best = l;
    return best;
}
/* Next length along LENGTHS (from any value, snapping to the list); inf: INF past the longest. */
export function stepLength(len8, delta, inf = false) {
    const list = inf ? STEP_LENGTHS : LENGTHS;
    let i = list.findIndex((l) => l >= len8);
    if (i < 0) i = list.length;                  /* above the list */
    /* Between two entries, the first move lands on the neighbour in that direction. */
    const target = list[i] === len8 ? i + delta : (delta > 0 ? i + delta - 1 : i + delta);
    return list[Math.max(0, Math.min(list.length - 1, target))];
}

/* Trig conditions. Same order as the DSP (src/dsp/engine.h):
 * ALWAYS, PRE !PRE 1ST !1ST, then A:B. A step plays if its condition passes
 * AND its probability roll does. */
export const CONDITIONS = (() => {
    const list = ["ALWAYS", "FILL", "!FILL", "PRE", "!PRE", "1ST", "!1ST"];   /* Elektron's order; FILL = while Fill is held (Performance) */
    for (let b = 2; b <= 8; b++) for (let a = 1; a <= b; a++) list.push(a + ":" + b);
    return list;
})();
/* Probability, percent, the knob's stops: clockwise = more likely, up to always. */
export const PROBS = [1, 2, 4, 6, 9, 13, 19, 25, 33, 41, 50, 59, 67, 75, 81, 87, 91, 94, 96, 98, 99, 100];
/* Old saves had probability inside the condition list (format before 2026-11-24):
 * 0 always, 1-21 percentages, 22 FILL 23 !FILL 24 PRE 25 !PRE 26 NEI 27 !NEI
 * 28 1ST 29 !1ST, 30+ A:B. -> { cond, prob } in the current lists (NEI dropped). */
const OLD_PCT = [1, 2, 4, 6, 9, 13, 19, 25, 33, 41, 50, 59, 67, 75, 81, 87, 91, 94, 96, 98, 99];
export function migrateCondition(old) {
    if (old >= 1 && old <= 21) return { cond: 0, prob: OLD_PCT[old - 1] };
    if (old >= 22 && old <= 25) return { cond: old - 21, prob: 100 };   /* FILL !FILL PRE !PRE */
    if (old >= 28 && old <= 29) return { cond: old - 23, prob: 100 };
    if (old >= 30 && old <= 64) return { cond: old - 23, prob: 100 };
    return { cond: 0, prob: 100 };
}
/* Condition list 2 (2026-11-24 .. 11-25) had no FILL / !FILL: indices 1+ move up two. */
export function migrateCondition2(c) { return c >= 1 ? c + 2 : 0; }
export const RATCHET_MAX = 8;
/* Ratchet velocity curve, -100..+100 in steps of RVEL_STEP: 0 = flat, + =
 * fade in, - = fade out. Same formula as the DSP (engine.c eng_ratchet_vel). */
export const RVEL_STEP = 10;
export function ratchetVel(vel, hits, h, curve) {
    if (hits <= 1 || curve === 0) return vel;
    const c = Math.abs(curve);
    const fromLoud = curve > 0 ? hits - 1 - h : h;
    return Math.max(1, vel - Math.trunc(vel * c * fromLoud / (100 * (hits - 1))));
}

/* A step's values besides its notes, and what an empty or cleared step has. */
export const STEP_FIELDS = ["vel", "len", "nud", "cond", "prob", "rat", "rvel", "aptn", "arng", "lock", "strm", "evo"];
/* Chords mode: LEAD (voice leading, else root position: the top row's last pad), BASS (0 off, 1-2 octaves down), HOLD, SPREAD (0 close, 1 open, 2 wide). */
export function chordPerfDefaults() {
    return { lead: true, bass: 0, hold: false, spread: 0 };
}

export function stepDefaults(velocity = VELOCITY_DEFAULT, length = LENGTH_DEFAULT) {
    return { vel: velocity, len: length, nud: 0, cond: 0, prob: 100, rat: 1, rvel: 0, aptn: 0, arng: 0, lock: 0, strm: 0, evo: 100 };
}
export function resetStepValues(tr, i, velocity, length) {
    const d = stepDefaults(velocity, length);
    for (const f of STEP_FIELDS) tr[f][i] = d[f];
    /* a new step in Chords mode (knobview MODE_CHORDS = 1) takes the STRM knob's
     * strum; it's the step's own from then on (user, 2026-11-27) */
    if (tr.mode === 1 && tr.strm) tr.strm[i] = tr.strum || 0;
}

/* CC slots: per track, kept in the save file for Performance mode to take over.
 * Defaults are the common cutoff/resonance/attack/release and
 * volume/pan/reverb/chorus numbers; names start as the number. */
export const CC_SLOTS = 8;
export const CC_DEFAULT_NUMBERS = [74, 71, 73, 72, 7, 10, 91, 93];
export const CC_NAME_MAX = 8;
export function defaultCcSlot(i) {
    const num = CC_DEFAULT_NUMBERS[i];
    return { num, ch: -1, min: 0, max: 127, name: "CC" + num, val: 64 };   /* ch: -1 = the track's channel; names come from the track's device (devices.mjs) */
}

export const TRANSPOSE_MAX = 28;   /* live track transpose, scale steps either way (4 octaves of a 7-note scale) */
export function signed(n) { return n > 0 ? "+" + n : String(n); }

/* Track speed: how long a step is, in clock pulses (24 per quarter note). */
/* Rates, fastest first. 1/64T and 1/32T added 2026-11-28 (indices moved up
 * two: saves before that are shifted on load, store.mjs ratev). */
export const SPEEDS = [
    { label: "1/64T", pps: 1 }, { label: "1/32T", pps: 2 },
    { label: "1/32", pps: 3 }, { label: "1/16T", pps: 4 }, { label: "1/16", pps: 6 },
    { label: "1/8T", pps: 8 }, { label: "1/8", pps: 12 }, { label: "1/4T", pps: 16 },
    { label: "1/4", pps: 24 }, { label: "1/2", pps: 48 }, { label: "1 BAR", pps: 96 },
];
export const SPEED_DEFAULT = 4;    /* 1/16 */

/* Play direction. PING = forward then back, PONG = back then forward; the end
 * steps play once per turn. Same mapping as the DSP (engine.c eng_dir_index). */
export const DIRECTIONS = ["FWD", "REV", "PING", "PONG"];
export function dirIndex(dir, p, len) {
    if (len <= 1 || p < 0) return 0;
    const q = p % (2 * len - 2);
    switch (dir) {
    case 1: return len - 1 - (p % len);
    case 2: return q < len ? q : 2 * len - 2 - q;
    case 3: return len - 1 - (q < len ? q : 2 * len - 2 - q);
    default: return p % len;
    }
}

/* Arp: patterns (same order as the DSP, src/dsp/arp.h) and speeds. */
export const ARP_PATTERNS = ["UP", "DOWN", "UP-DOWN", "DOWN-UP", "CONVERGE", "DIVERGE", "PINKY", "THUMB", "PLAYED", "RANDOM"];
export const ARP_SPEEDS = [
    { label: "1/4", pps: 24 }, { label: "1/8", pps: 12 }, { label: "1/8T", pps: 8 },
    { label: "1/16", pps: 6 }, { label: "1/16T", pps: 4 }, { label: "1/32", pps: 3 },
    { label: "1/32T", pps: 2 }, { label: "1/64T", pps: 1 },   /* faster (2026-11-28; slow to fast, so saves are unchanged) */
];
export const ARP_DEFAULTS = { ptrn: 0, spd: 3, range: 1, dist: 0, steps: 4, gate: 50 };

/* Where a track's MIDI goes. Move's tracks 1-4 listen on channels 1-4 by
 * default, so seque tracks 1-4 reach them. bits: 1 = USB, 2 = Move. */
/* USB or Move's instruments (both at once was dropped: too confusing; such saves come back as USB). */
export const OUTPUTS = [{ label: "USB", bits: 1 }, { label: "MOVE", bits: 2 }, { label: "MOONO", bits: 4 }];
/* seque: output 2 plays the built-in Moono (the DSP's synth.c), at most MOONO_MAX tracks at once */
export const OUT_MOONO = 2, MOONO_MAX = 2;   /* = synth.h SYN_VOICES */
export const MOONO_LOCKS = 16;        /* Moono controls with automation, a track (synth.h SYN_LOCKS) */
export const MOONO_SUB = 6;           /* automation points a step (synth.h SYN_SUB, engine.h ENG_SUB) */
export const MOONO_POINTS = 128 * MOONO_SUB;

export const NUDGE_MAX = 23;       /* micro-timing, 24ths of a step, either way */
/* Nudge as a fraction of the step, reduced: "+1/8", "-1/4", "+5/24", "0". */
export function nudgeLabel(n) {
    if (n === 0) return "0";
    const a = Math.abs(n);
    let g = 24;
    while (a % g !== 0 || 24 % g !== 0) g--;
    return (n > 0 ? "+" : "-") + a / g + "/" + 24 / g;
}

export function createTracks() {
    return Array.from({ length: TRACKS }, (_, t) => Object.assign(createTrack(), { midiCh: t }));
}

/* What belongs to the track, not to its patterns (Performance pattern slots):
 * where it plays, its mute, its CC knobs, how its pads are laid out. */
export const TRACK_KEEP = ["cc", "muted", "output", "midiCh", "layout", "octave", "modWheel", "linkSw", "linkCp", "lfo", "device", "dtype", "trole", "roleOn", "noPerf", "mstate", "dfam"];   /* mstate: a MOONO track's sound is the track's, not a pattern's */

export function createTrack() {
    return ({
        steps: Array.from({ length: STEPS }, () => []),   /* notes per step */
        vel: new Array(STEPS).fill(VELOCITY_DEFAULT),     /* per step */
        len: new Array(STEPS).fill(LENGTH_DEFAULT),       /* per step, 1/32 notes (absolute) */
        nud: new Array(STEPS).fill(0),                    /* per step, 24ths of a step */
        cond: new Array(STEPS).fill(0),                   /* per step, CONDITIONS index */
        prob: new Array(STEPS).fill(100),                 /* per step, percent */
        rat: new Array(STEPS).fill(1),                    /* per step, ratchets 1..8 */
        rvel: new Array(STEPS).fill(0),                   /* per step, ratchet velocity curve -100..100 */
        aptn: new Array(STEPS).fill(0),                   /* per step, Arp pattern override: 0 = track's, else pattern + 1 */
        arng: new Array(STEPS).fill(0),                   /* per step, Arp octave override: 0 = track's, else 1..4 */
        strm: new Array(STEPS).fill(0),                   /* per step, strum in ms (Chords: from STRM when entered) */
        lock: new Array(STEPS).fill(0),                   /* per step: hand-edited on a generated track (kept) */
        evo: new Array(STEPS).fill(100),                  /* per step: EVOL's chance to change it, 100 / 50 / 0 (locked) */
        cc: Array.from({ length: CC_SLOTS }, (_, i) => defaultCcSlot(i)),   /* kept for Performance mode */
        trans: 0,                                         /* live transpose, scale degrees */
        transMomentary: 0,                                /* 1: transpose snaps back when knob 3 is let go */
        muted: false,
        speed: SPEED_DEFAULT,   /* SPEEDS index */
        mode: 0,          /* knobview MODE_*: Notes, Chords, Arp, Euclid, Gen */
        b1: 0,            /* mode button 1: the pad layout last used, Notes or Chords */
        b2: 2,            /* mode button 2: the mode last used of Arp, Euclid, Gen, GEARS */
        sets: {},         /* the sequences not playing now (seqsets.mjs): notes / euc / gen */
        euc: eucDefaults(),   /* Euclid: { op, v: [voice A, voice B] } (euclid.mjs) */
        eucNotes: [],                                     /* what Euclid's hits play (last notes played) */
        gen: { dens: 50, range: 7, move: 2, seed: 1, steps: 16, vel: 100, len: 2, rate: SPEED_DEFAULT, pool: [], mute: [], rot: 0 },   /* Gen: a live line (generate.mjs) */
        genBase: -1,
        drum: drumDefaults(),                             /* Drum mode: 16 lanes (drum.mjs) */
        motion: {},
        mlocks: {},             /* MOONO track: { key: [engine value | null per point, MOONO_SUB a step] }, Moono's automation */                                       /* recorded controls per step (motion.mjs) */
        accent: ACCENT_DEFAULT,                           /* velocity added to accented hits (Drum ACNT, Euclid ACC) */
        hum: 0,                                           /* HUM 0..16 (Performance knob 5), live feel: a Drum kit or a DRUM-type track */
        dtype: 0,                                         /* Track Type: 0 MEL (moves with the key / scale), 1 DRUM (never; HUM and ROLE on Performance). Drum mode: always DRUM */
        trole: 3,                                         /* a DRUM-type track's ROLE for HUM (drum.mjs ROLES; PERC) */
        roleOn: 1,                                        /* ROLE on (Performance pad 1); off: GROOVE and HUM leave it (a kit: every drum) */
        noPerf: 0,                                        /* NoPerf (track settings): the Session's song-wide changes leave it alone */
        poly: polyDefaults(),                             /* POLY: 4 dividers -> 2 four-step sequencers (poly.mjs) */                                      /* Gen's lowest note (last note played), -1 = unset */
        mut: null,                                        /* Mutate layer (mutate.mjs), null = none */
        spice: 0, spiceSeed: 1, spiceEnd: 0, evoSeed: 1,   /* evoSeed: EVOL's variation (fresh each time it comes up from 0; saved) */
                     /* SPICE 0..100, its pattern, FOCUS (Shift: 0 anywhere .. 100 the loop's end) */
        mutAmt: 0, mutSeed: 1,                            /* EVOL (Performance knob 5; was MUT): 0 = as written .. 100 wild (evolve.mjs) */
        evolDrift: 0,                                     /* DRIFT (Performance, Shift + knob 5): 0 = the variation holds .. 100 always moving */
        follow: 0, harm: 0, fmode: 0,                     /* fmode: 0 SHIFT, 1 VOICE */
        frange: 0, fphrase: 0,                            /* FOLLOW: RNGE (+- semitones round its notes: 0 = no limit, 1..36), PHRS (PHRASES index) */
                                       /* FOLLOW the project's chord source; + its own interval (scale steps) */
        modWheel: 0,                                      /* the jog in Performance: CC 1 */
        arp: { ptrn: 0, spd: 3, range: 1, dist: 0, steps: 4, gate: 50 },   /* ARP_DEFAULTS */
        latch: 0,
        output: 0,        /* OUTPUTS index: 0 USB, 1 Move's instruments */
        midiCh: 0,        /* MIDI channel it sends on, 0-15 (createTracks: the track's own number) */
        lfo: lfoDefaults(),     /* the track's LFO (lfo.mjs): the track's, not a pattern's */
        device: "generic",      /* the gear it plays (devices.mjs): CC knob names and favourites */
        dfam: 0,                /* a MOONO track playing the DFAM engine (moono/DFAM_PLAN.md): Output DFAM */
        mstate: "",             /* MOONO track: its sound (Moono's own state string), "" = Moono's default
         * (stored as given; the built-in synth reads it back on load) */
        mdev: 0,                /* MOVE track: 1 = it plays a device (a Schwung synth such as MOONO) by CC, not Move's own */
        linkSw: 1, linkCp: 1,   /* pattern slots: follows a linked switch / copy (Setup's Link switch / copy on) */
        dir: 0,           /* DIRECTIONS index */
        chordSize: 0, chordInv: -1, chordSpread: 0, chordBass: 0, strum: 0,   /* Chords mode (older saves; strum: STRUM's time) */
        cperf: chordPerfDefaults(),                       /* Chords mode: LEAD, BASS, HOLD, SPREAD */
        start: 0,         /* loop start step */
        length: PAGE,     /* loop length, steps (one page to start) */
        layout: 0,        /* LAYOUTS index in scales.mjs: 4ths */
        octave: 3,        /* bottom-left root is C3 (OCTAVE_DEFAULT) */
    });
}

/*
 * Chord capture: "the last notes you played". Pads pressed while at least
 * one other pad is held join the same chord; a press with nothing held
 * starts a new one. Releasing keeps the chord. `key` names what is held
 * (a pad), so a chord pad's several notes release together.
 */
export function createChordCapture(initial = [60]) {
    const held = new Set();
    let chord = initial.slice();
    return {
        press(notes, key) {
            const list = Array.isArray(notes) ? notes : [notes];
            if (held.size === 0) chord = [];
            held.add(key === undefined ? list[0] : key);
            for (const n of list) if (!chord.includes(n)) chord.push(n);
        },
        release(key) { held.delete(key); },
        set(notes) { chord = notes.slice(); },               /* (Arp, Shift + pad: the notes edited one by one) */
        get chord() { return chord.slice().sort((a, b) => a - b); },
        get heldCount() { return held.size; },
    };
}

/*
 * Hold-a-step gesture, Move-style:
 *   - tap a step (press and release, no pads) -> toggle it: empty gets the
 *     last played chord, filled is cleared
 *   - hold a step and press pads -> the first pad replaces the step's notes,
 *     later pads add (or remove, if already there)
 *   - hold a step and turn a knob -> edits it (knobEdit()); release no longer toggles
 *   - a LONG hold (LONG_HOLD_MS or more) never toggles: only a quick press does
 * Each call returns the step's new notes when they changed, else null.
 */
export const LONG_HOLD_MS = 400;

export function createStepHold() {
    let held = -1, pressAt = 0;
    let edited = false;      /* pads have set the notes */
    let knobbed = false;     /* a knob has edited the step */
    return {
        get held() { return held; },
        get pressAt() { return pressAt; },
        press(step, now = Date.now()) { held = step; pressAt = now; edited = false; knobbed = false; },
        knobEdit() { if (held >= 0) knobbed = true; },
        get used() { return edited || knobbed; },   /* the last hold edited its step(s) (still known after it's let go) */
        /* `note` may be one note or a chord (Chords mode): the first press
         * replaces the step; later ones add it, or remove it if all there. */
        pad(step, notes, note) {
            if (held !== step) return null;
            const list = Array.isArray(note) ? note : [note];
            let next;
            if (!edited) next = list.slice();
            else if (list.every((n) => notes.includes(n))) next = notes.filter((n) => !list.includes(n));
            else next = [...new Set(notes.concat(list))];
            edited = true;
            return next.sort((a, b) => a - b).slice(0, 8);
        },
        release(step, notes, lastChord, now = Date.now()) {
            if (held !== step) return null;
            held = -1;
            if (edited || knobbed) return null;            /* already edited */
            if (now - pressAt >= LONG_HOLD_MS) return null; /* held long: looking, not toggling */
            return notes.length ? [] : lastChord.slice(0, 8);
        },
    };
}

/* Session view: the bottom two pad rows are tracks 1-16, read top-down like
 * Move: tracks 1-8 on the upper row (pads 8-15), 9-16 on the lower (pads 0-7). */
export function sessionPadTrack(padIndex) {
    if (padIndex < 8) return padIndex + 8;
    if (padIndex < 16) return padIndex - 8;
    return -1;
}

export function noteName(n) {
    return ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][n % 12] + (Math.floor(n / 12) - 2);
}
