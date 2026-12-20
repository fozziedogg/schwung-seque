/*
 * Saving one project (projects.mjs keeps several): kept as two alternating copies so a write
 * cut short (crash, power loss) never loses everything. Each copy carries a
 * counter; loading picks the newest copy that parses and validates.
 *
 * Pure apart from the injected file functions, so Node tests can drive it:
 *   io.read(path) -> string | null, io.write(path, text) -> bool, io.ensureDir(path)
 */

import { polyDefaults, POLY_DIV_MAX, POLY_OLD_DEFAULTS } from "./poly.mjs";
import { GROOVE_RENAMED } from "./groove.mjs";
import { rangeFromOld } from "./follow.mjs";
import { TRACKS, STEPS, LENGTHS, LEN_INF, nearestLength, NUDGE_MAX, CONDITIONS, RATCHET_MAX, migrateCondition, migrateCondition2, CC_SLOTS, CC_NAME_MAX, TRANSPOSE_MAX, SPEEDS, OUTPUTS, DIRECTIONS, SPEED_DEFAULT, createTracks, createTrack, STEP_FIELDS, chordPerfDefaults, MOONO_SUB, MOONO_POINTS } from "./model.mjs";
import { SCALES, LAYOUTS, OCTAVE_MIN, OCTAVE_MAX } from "./scales.mjs";
import { GROUPS, groupOf, emptySet } from "./seqsets.mjs";
import { BOOLS, PLAY_MODES, EUC_MAX_STEPS, eucDefaults } from "./euclid.mjs";
import { REPEAT_RATES, REPEAT_DEFAULTS, REPEAT_OLD_DEFAULTS, STUTTER_RATES, STUTTER_DEFAULT } from "./perform.mjs";
import { restoreLfo, LFO_FREE_RATES, LFO_SYNC_RATES } from "./lfo.mjs";
import { DRUM_LANES, drumDefaults, laneSet, saveLane, loadLane, ACCENT_MAX, ACCENT_DEFAULT, kitLive, ROLES, HUM_MAX, toDrumTrack, layoutEmpty, laneNote, laneHasHits } from "./drum.mjs";
import { deviceOf } from "./devices.mjs";
import { MODE_DRUM } from "./knobview.mjs";
import { saveMotion, restoreMotion } from "./motion.mjs";
/* A MOONO track's automation: sparse { key: { sub: MOONO_SUB, p: [[point, value], ...] } }; and back,
 * checked. Older saves (2026-12-11, one value a step: { key: [[step, value], ...] }) fill their steps. */
function saveLocks(m) {
    if (!m || !Object.keys(m).length) return undefined;
    const o = {};
    for (const [k, l] of Object.entries(m)) o[k] = { sub: MOONO_SUB, p: l.map((v, i) => (v === null ? null : [i, v])).filter(Boolean) };
    return o;
}
function restoreLocks(src) {
    const out = {};
    if (!src || typeof src !== "object") return out;
    for (const [k, l] of Object.entries(src).slice(0, 16)) {
        if (!/^[a-z0-9_]{1,24}$/.test(k)) continue;
        const old = Array.isArray(l), pts = old ? l : l && Array.isArray(l.p) && l.sub === MOONO_SUB ? l.p : null;
        if (!pts) continue;
        const lane = new Array(MOONO_POINTS).fill(null), span = old ? MOONO_SUB : 1, max = old ? STEPS : MOONO_POINTS;
        let any = false;
        for (const x of pts) {
            if (!Array.isArray(x) || !Number.isInteger(x[0]) || x[0] < 0 || x[0] >= max || !Number.isFinite(x[1])) continue;
            for (let q = 0; q < span; q++) lane[x[0] * span + q] = x[1];
            any = true;
        }
        if (any) out[k] = lane;
    }
    return out;
}

export const FORMAT = 1;
export const SLOTS = 8;                /* pattern slots per track (Performance) */
export const SAVE_DIR = "/data/UserData/schwung/seque";
const COPIES = ["state-a.json", "state-b.json"];

const int = (v, lo, hi, dflt) => (Number.isInteger(v) && v >= lo && v <= hi ? v : dflt);

/* Chords' VOIC / BASS / HOLD: as saved; the short-lived switches layout
 * (bassOn / strumOn): bass only if it was on, strum 0 if it was off; an
 * older save: from its INV (-1 = LEAD) and BASS. */
function restoreChordPerf(c, tr) {
    const d = chordPerfDefaults();
    const b = (v, def) => (typeof v === "boolean" ? v : def);
    if (c && typeof c === "object") {
        if (c.strumOn === false) tr.strum = 0;
        return {
            lead: b(c.lead, d.lead),
            bass: typeof c.bassOn === "boolean" ? (c.bassOn ? int(c.bass, 1, 2, 1) : 0) : int(c.bass, 0, 2, 0),
            hold: b(c.hold, d.hold),
            spread: typeof c.spreadOn === "boolean" ? (c.spreadOn ? int(c.spread, 1, 2, 1) : 0) : int(c.spread, 0, 2, 0),
        };
    }
    return { ...d, lead: tr.chordInv < 0, bass: tr.chordBass, spread: tr.chordSpread };
}

function saveSet(st) {
    const o = { steps: st.steps.map((n) => n.slice()) };
    for (const f of STEP_FIELDS) if (st[f]) o[f] = st[f].slice();   /* (an older set may not have a newer field yet) */
    return o;
}

/* Drum mode's kit: the lanes' settings and their hits (sparse), every lane
 * (the selected one's live, or waiting in sets.drum). */
function saveDrum(t) {
    if (!t.drum) return undefined;
    const d = t.drum, live = kitLive(t);
    return { sel: d.sel, lanes: d.lanes.map((l) => ({ ...l })),
        hits: d.lanes.map((_, k) => (d.seq[k] || k === d.sel ? saveLane(laneSet(t, k, live)) : [])) };
}
function restoreDrum(tr, src) {
    const d = drumDefaults();
    const sd = src && typeof src === "object" ? src : {};
    d.sel = int(sd.sel, 0, DRUM_LANES - 1, 0);
    d.lanes = d.lanes.map((l, k) => {
        const x = Array.isArray(sd.lanes) && sd.lanes[k] && typeof sd.lanes[k] === "object" ? sd.lanes[k] : {};
        const steps = int(x.steps, 1, EUC_MAX_STEPS, l.steps);
        return {
            vel: int(x.vel, 1, 127, l.vel), len: LENGTHS.includes(x.len) ? x.len : l.len, prob: int(x.prob, 1, 100, l.prob), mute: int(x.mute, 0, 1, 0),
            hits: int(x.hits, 0, steps, 0), steps, rot: int(x.rot, 0, steps - 1, 0), acnt: int(x.acnt, 0, EUC_MAX_STEPS, 0), arot: int(x.arot, 0, EUC_MAX_STEPS - 1, 0),
            shift: int(x.shift, -NUDGE_MAX, NUDGE_MAX, 0), role: int(x.role, 0, ROLES.length - 1, l.role),
            choke: int(x.choke, 0, 2, 0), note: int(x.note, 0, 127, l.note),
            evel: Array.isArray(x.evel) ? x.evel.slice(0, EUC_MAX_STEPS).map((v) => int(v, 0, 127, 0)) : [],
        };
    });
    const check = {
        vel: (v) => int(v, 1, 127, 100), len: (v) => int(v, 1, 128, 1), nud: (v) => int(v, -NUDGE_MAX, NUDGE_MAX, 0), cond: (v) => int(v, 0, CONDITIONS.length - 1, 0),
        prob: (v) => int(v, 1, 100, 100), rat: (v) => int(v, 1, RATCHET_MAX, 1), rvel: (v) => int(v, -100, 100, 0),
    };
    const sets = d.lanes.map((l, k) => loadLane(Array.isArray(sd.hits) ? sd.hits[k] : null, k, l, check));
    tr.drum = d;
    sets.forEach((set, k) => {
        if (k !== d.sel) d.seq[k] = set;
        else if (kitLive(tr)) { tr.steps = set.steps; for (const f of STEP_FIELDS) tr[f] = set[f]; }
        else tr.sets.drum = set;
    });
}

/* One track (or a pattern of it) -> plain object (only what the user made). */
export function trackToPlain(t) {
    return {
            steps: t.steps.map((n) => n.slice()),
            vel: t.vel.slice(), len: t.len.slice(), nud: t.nud.slice(),
            cond: t.cond.slice(), prob: t.prob.slice(), rat: t.rat.slice(), rvel: t.rvel.slice(), lock: t.lock.slice(),
            b1: t.b1, b2: t.b2, euc: { op: t.euc.op, v: t.euc.v.map((v) => ({ ...v, notes: v.notes.slice(), mute: v.mute.slice() })) },
            sets: Object.fromEntries(Object.entries(t.sets || {}).filter(([g]) => g !== "drum").map(([g, st]) => [g, saveSet(st)])),
            drum: saveDrum(t), motion: saveMotion(t), accent: t.accent, hum: t.hum, dtype: t.dtype, trole: t.trole, roleOn: t.roleOn, noPerf: t.noPerf, eucNotes: t.eucNotes.slice(), gen: { ...t.gen, pool: t.gen.pool.slice(), mute: t.gen.mute.slice() }, genBase: t.genBase, poly: { ...t.poly, div: t.poly.div.slice(), route: t.poly.route.slice(), notes: t.poly.notes.map((n) => n.slice()), mute: t.poly.mute.map((x) => x.slice()), svel: (t.poly.svel || [[0, 0, 0, 0], [0, 0, 0, 0]]).map((x) => x.slice()) },
            spice: t.spice, spiceSeed: t.spiceSeed, spiceEnd: t.spiceEnd, evoSeed: t.evoSeed, mutAmt: t.mutAmt, evolv: 1, evolDrift: t.evolDrift, follow: t.follow, harm: t.harm, fmode: t.fmode, frange: t.frange, frangev: 2, fphrase: t.fphrase, driftv: 1, mutSeed: t.mutSeed, modWheel: t.modWheel, arp: { ...t.arp }, latch: t.latch,
            aptn: t.aptn.slice(), arng: t.arng.slice(), strm: t.strm.slice(),
            condv: 3,                         /* condition list 3: probability separate, FILL / !FILL back */
            lenv: 2,                          /* lengths in 1/32 notes, absolute */
            ratev: 2,                         /* rate indices with 1/64T and 1/32T first */
            cc: t.cc.map((c) => ({ ...c })),
            muted: t.muted, speed: t.speed, mode: t.mode, output: t.output, midiCh: t.midiCh, dir: t.dir, linkSw: t.linkSw, linkCp: t.linkCp, lfo: { ...t.lfo, fms: LFO_FREE_RATES[t.lfo.frate].ms, sps: LFO_SYNC_RATES[t.lfo.srate].pulses }, device: t.device, mdev: t.mdev, mstate: t.mstate || "", dfam: t.dfam ? 1 : 0, mlocks: saveLocks(t.mlocks),
            chordSize: t.chordSize, chordInv: t.chordInv, chordSpread: t.chordSpread, chordBass: t.chordBass, strum: t.strum, cperf: { ...t.cperf }, start: t.start, length: t.length, layout: t.layout, octave: t.octave, trans: t.trans, transMomentary: t.transMomentary,
    };
}

/* Settings + tracks (+ their pattern slots) -> plain object. pats[t] =
 * { cur, slots: [8 tracks or null] }: the playing pattern is the track itself. */
export function snapshot(settings, tracks, pats) {
    return {
        format: FORMAT,
        settings: { ...settings },
        tracks: tracks.map((t, i) => {
            const o = trackToPlain(t);
            const p = pats && pats[i];
            if (p) { o.pat = p.cur; o.slots = p.slots.map((x, k) => (x && k !== p.cur ? trackToPlain(x) : null)); }
            return o;
        }),
    };
}

const cleanNotes = (a) => (Array.isArray(a) ? [...new Set(a.filter((n) => Number.isInteger(n) && n >= 0 && n <= 127))].sort((x, y) => x - y).slice(0, 8) : []);

/* Muted steps: a list of step numbers (older saves: a 16-bit mask). */
const cleanMuted = (m, steps) => (Number.isInteger(m) ? [...Array(16).keys()].filter((i) => (m >> i) & 1)
    : Array.isArray(m) ? [...new Set(m.filter((i) => Number.isInteger(i) && i >= 0 && i < 64))].sort((a, b) => a - b) : [])
    .filter((i) => i < steps);

/* Euclid's two voices, checked. Older saves had one pattern + HIT2 over the
 * loop, playing the last notes: they become voice A (+ B from HIT2). */
function restoreEuc(e, eucNotes, rs = 0) {
    const out = eucDefaults();
    if (!e || typeof e !== "object") return out;
    out.op = int(e.op, 0, BOOLS.length - 1, 0);
    if (!Array.isArray(e.v)) {
        out.v[0].hits = int(e.hits, 0, EUC_MAX_STEPS, 4);
        out.v[0].rot = int(e.rot, 0, EUC_MAX_STEPS - 1, 0);
        out.v[1].hits = int(e.hits2, 0, EUC_MAX_STEPS, 0);
        const ns = cleanNotes(eucNotes);
        if (ns.length) out.v[0].notes = ns;
        return out;
    }
    e.v.slice(0, 2).forEach((src, k) => {
        if (!src) return;
        const v = out.v[k];
        v.steps = int(src.steps, 1, EUC_MAX_STEPS, v.steps);
        v.hits = int(src.hits, 0, v.steps, v.hits);
        v.rot = int(src.rot, 0, v.steps - 1, 0);
        const ns = cleanNotes(Array.isArray(src.notes) ? src.notes : [src.note]);   /* older: one note */
        if (ns.length) v.notes = ns;
        v.tune = int(src.tune, -TRANSPOSE_MAX, TRANSPOSE_MAX, 0);
        v.vel = int(src.vel, 1, 127, v.vel);
        v.len = LENGTHS.includes(src.len) ? src.len : v.len;
        v.rate = int(src.rate === undefined ? undefined : src.rate + rs, 0, SPEEDS.length - 1, v.rate);
        v.mute = cleanMuted(src.mute, v.steps);
        v.play = int(src.play, 0, PLAY_MODES.length - 1, 0);   /* PLAY */
        v.oct = int(src.oct, 1, 4, 1);      /* its octaves (Shift + PLAY) */
    });
    return out;
}

/* POLY's settings, checked (defaults for anything missing). */
function restorePoly(p, rs = 0) {
    const d = polyDefaults();
    if (!p || typeof p !== "object") return d;
    const same = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, k) => x === b[k]);
    if (same(p.div, POLY_OLD_DEFAULTS.div) && same(p.route, POLY_OLD_DEFAULTS.route)) p = { ...p, div: d.div, route: d.route };   /* untouched: today's defaults */
    return {
        div: d.div.map((x, k) => int(Array.isArray(p.div) ? p.div[k] : undefined, 1, POLY_DIV_MAX, x)),
        route: d.route.map((x, k) => int(Array.isArray(p.route) ? p.route[k] : undefined, 0, 3, x)),
        notes: d.notes.map((ns, s) => ns.map((x, k) => int(Array.isArray(p.notes) && Array.isArray(p.notes[s]) ? p.notes[s][k] : undefined, 0, 127, x))),
        mute: [0, 1].map((s) => (Array.isArray(p.mute) && Array.isArray(p.mute[s]) ? [...new Set(p.mute[s].filter((k) => Number.isInteger(k) && k >= 0 && k < 4))] : [])),
        svel: [0, 1].map((s) => [0, 1, 2, 3].map((k) => int(Array.isArray(p.svel) && Array.isArray(p.svel[s]) ? p.svel[s][k] : undefined, 0, 127, 0))),
        vel: int(p.vel, 1, 127, d.vel), len: LENGTHS.includes(p.len) ? p.len : d.len, rate: int(Number.isInteger(p.rate) ? p.rate + rs : p.rate, 0, SPEEDS.length - 1, d.rate),
    };
}

/* One sequence's steps (the playing one, or one waiting in tr.sets), checked. */
function restoreSteps(dst, src, pps) {
    for (let i = 0; i < STEPS; i++) {
        const notes = Array.isArray(src.steps) && Array.isArray(src.steps[i]) ? src.steps[i] : [];
        dst.steps[i] = [...new Set(notes.filter((n) => Number.isInteger(n) && n >= 0 && n <= 127))]
            .sort((a, b) => a - b).slice(0, 8);
        dst.vel[i] = int(src.vel && src.vel[i], 1, 127, dst.vel[i]);
        if (src.lenv === 2) dst.len[i] = src.len && src.len[i] === LEN_INF ? LEN_INF : int(src.len && src.len[i], 1, 128, dst.len[i]);
        else {
            /* older saves: eighths of a step at the track's speed -> 1/32 notes (3 pulses) */
            const old = int(src.len && src.len[i], 1, 128, 4);
            dst.len[i] = nearestLength(Math.max(1, (pps * old / 8) / 3));
        }
        dst.nud[i] = int(src.nud && src.nud[i], -NUDGE_MAX, NUDGE_MAX, 0);
        if (src.condv === 3 || src.condv === 2) {
            const c = int(src.cond && src.cond[i], 0, CONDITIONS.length - 1, 0);
            dst.cond[i] = src.condv === 2 ? Math.min(CONDITIONS.length - 1, migrateCondition2(c)) : c;
            dst.prob[i] = int(src.prob && src.prob[i], 1, 100, 100);
        } else {
            const m = migrateCondition(int(src.cond && src.cond[i], 0, 64, 0));
            dst.cond[i] = m.cond; dst.prob[i] = m.prob;
        }
        dst.rat[i] = int(src.rat && src.rat[i], 1, RATCHET_MAX, 1);
        dst.rvel[i] = int(src.rvel && src.rvel[i], -100, 100, 0);   /* (old ratchet speed: dropped) */
        dst.lock[i] = int(src.lock && src.lock[i], 0, 1, 0);
        dst.evo[i] = [100, 50, 0].includes(src.evo && src.evo[i]) ? src.evo[i] : 100;
        dst.aptn[i] = int(src.aptn && src.aptn[i], 0, 10, 0);
        dst.arng[i] = int(src.arng && src.arng[i], 0, 4, 0);
        /* strum per step (2026-11-27); older saves: the track's strum on its
         * chords, so they still sound the same */
        dst.strm[i] = Array.isArray(src.strm) ? int(src.strm[i], 0, 120, 0) : (dst.steps[i].length ? src.legacyStrum || 0 : 0);
    }
}

/* Saved settings, every value checked (defaults for anything missing). */
export function restoreSettings(s, defaults, oldLengths = false) {
    return {
        root: int(s.root, 0, 11, defaults.root),
        scale: int(s.scale, 0, SCALES.length - 1, defaults.scale),
        src: int(s.src, 0, 1, defaults.src),
        bpm10: int(s.bpm10, 300, 3000, defaults.bpm10),
        clockOut: int(s.clockOut, 0, 1, defaults.clockOut),
        swing: int(s.swing, 50, 75, 62) > 50 ? int(s.swing, 50, 75, 62) : 62,   /* SWING's 50..75% (50, an older save's "off": 62 when picked) */
        /* GROOVE: by name (the list is yours). An older save's Swing with no groove: SWING */
        groove: typeof s.groove === "string" && s.groove ? (GROOVE_RENAMED[s.groove] || s.groove).slice(0, 32) : int(s.swing, 50, 75, 50) > 50 ? "SWING" : "",   /* (a renamed groove: its name now) */
        grooveAmt: int(s.grooveAmt, 0, 100, 100),
        grooveMel: int(s.grooveMel, 0, 1, 1),
        /* Session macros (song-wide, on top of each track's) */
        gTrans: int(s.gTrans, -TRANSPOSE_MAX, TRANSPOSE_MAX, 0), gEvol: int(s.gEvol, 0, 100, 0), gShiz: int(s.gShiz, 0, 100, 0), gHum: int(s.gHum, 0, HUM_MAX, 0),
        /* Session STUTTER: its rate and which tracks (the pad itself is held, never kept) */
        gStut: int(s.gStut, 0, STUTTER_RATES.length - 1, STUTTER_DEFAULT), gStutDrums: int(s.gStutDrums, 0, 1, 0),   /* GROOVE on MEL tracks too (1) or drums only (0) */
        velocity: int(s.velocity, 1, 127, defaults.velocity),
        /* older saves: the new-step length was in eighths of a 1/16 step */
        length: oldLengths ? nearestLength(Math.max(1, (s.length | 0) / 4)) : (LENGTHS.includes(s.length) ? s.length : defaults.length),
        sel: int(s.sel, 0, TRACKS - 1, defaults.sel),
        fullVel: int(s.fullVel, 0, 1, 0),
        quant: int(s.quant, 0, 100, 100),
        metro: int(s.metro, 0, 1, 0),
        metroLevel: int(s.metroLevel, 0, 100, 50),
        countIn: int(s.countIn, 0, 1, 1),
        recMode: int(s.recMode, 0, 1, 0),
        patQuant: int(s.patQuant, 0, 2, 0),
        linkSwitch: int(s.linkSwitch, 0, 1, 1),
        linkCopy: int(s.linkCopy, 0, 1, 1),
        mutMode: int(s.mutMode, 0, 2, 0),
        chordSrc: int(s.chordSrc, -1, TRACKS - 1, -1),
        kbLock: Array.from({ length: TRACKS }, (_, t) => int(Array.isArray(s.kbLock) ? s.kbLock[t] : 0, -28, 28, 0)),   /* Performance keyboard locks */
        repRates: Array.isArray(s.repRates) && s.repRates.join() === REPEAT_OLD_DEFAULTS.join() ? REPEAT_DEFAULTS.slice()   /* never changed: the new defaults */
            : [0, 1, 2, 3].map((k) => int(Array.isArray(s.repRates) ? s.repRates[k] : undefined, 0, REPEAT_RATES.length - 1, REPEAT_DEFAULTS[k])),
    };
}

/* Plain object -> { settings, tracks }, every value checked; bad values get defaults. */
export function restore(obj, defaults) {
    if (!obj || obj.format !== FORMAT || !Array.isArray(obj.tracks)) return null;
    const oldLengths = !obj.tracks.some((t) => t && t.lenv === 2);
    const settings = restoreSettings(obj.settings || {}, defaults, oldLengths);
    const tracks = createTracks();
    const pats = tracks.map(() => ({ cur: 0, slots: new Array(SLOTS).fill(null) }));
    obj.tracks.slice(0, TRACKS).forEach((src, t) => {
        if (!src) return;
        restoreTrackInto(tracks[t], src, t);
        const p = pats[t];
        p.cur = int(src.pat, 0, SLOTS - 1, 0);
        if (Array.isArray(src.slots)) src.slots.slice(0, SLOTS).forEach((x, k) => {
            if (!x || typeof x !== "object" || k === p.cur) return;
            const pt = createTrack();
            restoreTrackInto(pt, x, t);
            p.slots[k] = pt;
        });
        /* Track Type DRUM on USB was a Notes track that ignored the key; now
         * it's a drum track (user 2026-12-05): its notes become the kit, in
         * every pattern slot (Type is the track's, not a pattern's). */
        const tr = tracks[t];
        if (tr.output !== 1 && tr.dtype === 1) {
            const drums = deviceOf(tr.device).drums;
            /* (converted on 2026-12-05 before DRUM / KIT: its unused pads still 36 up: chromatic now) */
            const stale = (x) => x.mode === MODE_DRUM && x.drum.lanes.every((l, k) => l.hits > 0 || laneHasHits(x, k) || l.note === laneNote(k));
            const fix = (x) => { if (!toDrumTrack(x, drums) && stale(x)) layoutEmpty(x, drums); };
            fix(tr);
            p.slots.forEach((pt) => { if (pt) { pt.output = tr.output; pt.dtype = 1; fix(pt); } });
        }
    });
    return { settings, tracks, pats };
}

/* One saved track (or pattern) into tr, every value checked. */
export function restoreTrackInto(tr, src, t) {
    {
        const rs = src.ratev === 2 ? 0 : 2;              /* older saves: rate indices before 1/64T, 1/32T */
        const sh = (v) => (Number.isInteger(v) ? v + rs : v);
        const pps = SPEEDS[int(sh(src.speed), 0, SPEEDS.length - 1, SPEED_DEFAULT)].pps;
        /* before per-step strum, a Chords track strummed its playing sequence */
        restoreSteps(tr, { ...src, legacyStrum: int(src.mode, 0, 4, 0) === 1 ? int(src.strum, 0, 120, 0) : 0 }, pps);
        for (let k = 0; k < CC_SLOTS; k++) {
            const c = Array.isArray(src.cc) && src.cc[k] ? src.cc[k] : {};
            const d = tr.cc[k];
            d.num = int(c.num, 0, 127, d.num);
            d.min = int(c.min, 0, 127, d.min);
            d.max = int(c.max, 0, 127, d.max);
            d.val = int(c.val, 0, 127, d.val);
            d.ch = int(c.ch, -1, 15, -1);
            if (typeof c.name === "string" && c.name.trim()) d.name = c.name.slice(0, CC_NAME_MAX);
        }
        tr.trans = int(src.trans, -TRANSPOSE_MAX, TRANSPOSE_MAX, 0);
        tr.transMomentary = int(src.transMomentary, 0, 1, 0);
        /* Older saves kept octaves apart; the UI folds them into trans once it
         * knows the scale (an octave = the scale's length in steps). */
        const oct = int(src.transOct, -4, 4, 0);
        if (oct) tr.transOct = oct;
        tr.muted = src.muted === true;
        tr.speed = int(sh(src.speed), 0, SPEEDS.length - 1, SPEED_DEFAULT);
        tr.mode = int(src.mode, 0, 6, 0);
        /* the sequences not playing (Notes / Euclid / Gen each have their own) */
        for (const g of GROUPS) {
            const st = src.sets && src.sets[g];
            if (!st || g === groupOf(tr.mode)) continue;
            const set = emptySet();
            restoreSteps(set, { ...st, lenv: src.lenv, condv: src.condv }, pps);
            tr.sets[g] = set;
        }
        restoreDrum(tr, src.drum);                        /* after the mode: the selected lane may be the live steps */
        tr.motion = restoreMotion(src.motion);
        tr.accent = src.accent === 20 ? ACCENT_DEFAULT : int(src.accent, 0, ACCENT_MAX, ACCENT_DEFAULT);   /* 20: the old default, untouched: the new one */
        tr.hum = int(src.hum, 0, HUM_MAX, 0);
        tr.dtype = int(src.dtype, 0, 2, 0);              /* MEL / DRUM (one sound) / KIT (USB) */
        tr.trole = int(src.trole, 0, ROLES.length - 1, createTrack().trole);
        tr.roleOn = int(src.roleOn, 0, 1, 1);
        tr.noPerf = int(src.noPerf, 0, 1, 0);
        /* older saves (Arp had button 2, the generators 3: b3): the mode it's in, or the generator last used if not the first */
        tr.b2 = int(src.b2, 2, 5, tr.mode >= 2 && tr.mode <= 5 ? tr.mode : src.b3 === 4 || src.b3 === 5 ? src.b3 : 2);
        tr.poly = restorePoly(src.poly, rs);
        tr.b1 = int(src.b1, 0, 1, 0);
        const e = src.euc || {};
        tr.euc = restoreEuc(e, src.eucNotes, rs);
        const g = src.gen || {};
        tr.gen = {
            dens: int(g.dens, 0, 100, 50), range: int(g.range, 1, 48, 7), move: int(g.move, 1, 7, 2), seed: int(g.seed, 1, 999, 1),
            steps: int(g.steps, 1, 64, 16), vel: int(g.vel, 1, 127, 100), len: LENGTHS.includes(g.len) ? g.len : 2,
            rate: int(sh(g.rate), 0, SPEEDS.length - 1, SPEED_DEFAULT), pool: cleanNotes(g.pool), mute: cleanMuted(g.mute, int(g.steps, 1, 64, 16)), rot: int(g.rot, 0, 63, 0),
        };
        tr.genBase = int(src.genBase, -1, 127, -1);
        tr.spice = int(src.spice, 0, 100, 0);
        /* EVOL 0..100 (in 5s); saves from before it (MUT 0..16) scale over */
        tr.mutAmt = src.evolv === 1 ? int(src.mutAmt, 0, 100, 0) : Math.round(int(src.mutAmt, 0, 16, 0) * 100 / 16 / 5) * 5;
        /* DRIFT: default 0 now; a save still on the old default (25) starts at 0 */
        tr.evolDrift = src.driftv === 1 ? int(src.evolDrift, 0, 100, 0) : (src.evolDrift === 25 ? 0 : int(src.evolDrift, 0, 100, 0));
        tr.follow = int(src.follow, 0, 1, 0);
        tr.harm = int(src.harm, -7, 7, 0);
        tr.fmode = int(src.fmode, 0, 1, 0);
        tr.frange = src.frangev === 2 ? int(src.frange, 0, 36, 0) : src.frangev === 1 ? Math.round(int(src.frange, 0, 36, 0) / 2) : rangeFromOld(int(src.frange, 0, 5, 0));
        tr.fphrase = int(src.fphrase, 0, 6, 0);
        tr.mutSeed = int(src.mutSeed, 1, 1 << 30, t * 97 + 1);
        tr.modWheel = int(src.modWheel, 0, 127, 0);
        const ap = src.arp || {};
        tr.arp = {
            ptrn: int(ap.ptrn, 0, 9, 0), spd: int(ap.spd, 0, 5, 3), range: int(ap.range, 1, 4, 1),
            dist: int(ap.dist, -12, 12, 0), steps: int(ap.steps, 1, 8, 4), gate: int(ap.gate, 10, 100, 50),
        };
        tr.latch = int(src.latch, 0, 1, 0);
        tr.spiceSeed = int(src.spiceSeed, 1, 1e9, 1);
        tr.spiceEnd = int(src.spiceEnd, 0, 100, 0);
        tr.evoSeed = int(src.evoSeed, 1, 4294967295, 1);
        /* the Mutate layer is worked out again from MUT (older saves' layer: dropped) */
        tr.eucNotes = Array.isArray(src.eucNotes) ? src.eucNotes.filter((n) => Number.isInteger(n) && n >= 0 && n <= 127).slice(0, 8) : [];
        tr.output = int(src.output, 0, OUTPUTS.length - 1, 0);
        tr.midiCh = int(src.midiCh, 0, 15, Number.isInteger(t) ? t : tr.midiCh);   /* older saves: the track's own */
        tr.linkSw = int(src.linkSw, 0, 1, 1);
        tr.linkCp = int(src.linkCp, 0, 1, 1);
        tr.lfo = restoreLfo(src.lfo);
        tr.device = typeof src.device === "string" && /^[a-z0-9]{1,24}$/.test(src.device) ? src.device : "generic";   /* kept even if not installed now (shown as GENERIC; back when devices.json has it) */
        tr.mdev = int(src.mdev, 0, 1, 0);
        tr.mstate = typeof src.mstate === "string" && src.mstate.length < 16384 ? src.mstate : "";   /* MOONO: its sound */
        tr.dfam = tr.output === 2 ? int(src.dfam, 0, 1, 0) : 0;   /* DFAM: a MOONO track's engine */
        tr.mlocks = restoreLocks(src.mlocks);              /* MOONO: its per-step values */                  /* older saves: Move's own instrument */
        tr.dir = int(src.dir, 0, DIRECTIONS.length - 1, 0);
        tr.chordSize = int(src.chordSize, 0, 2, 0);
        tr.chordInv = int(src.chordInv, -1, 2 + tr.chordSize, 0);   /* -1: voice leading (older saves: their inversion) */
        tr.chordBass = int(src.chordBass, 0, 2, 0);
        tr.chordSpread = int(src.chordSpread, 0, 2, 0);
        tr.strum = int(src.strum, 0, 120, 0);
        tr.cperf = restoreChordPerf(src.cperf, tr);
        tr.start = int(src.start, 0, STEPS - 1, 0);
        tr.length = int(src.length, 1, STEPS - tr.start, Math.min(16, STEPS - tr.start));
        tr.layout = int(src.layout, 0, LAYOUTS.length - 1, tr.layout);
        tr.octave = int(src.octave, OCTAVE_MIN, OCTAVE_MAX, tr.octave);
    }
    return tr;
}

export function createStore(io, dir = SAVE_DIR) {
    let counter = 0;
    let next = 0;                         /* which copy the next save overwrites */
    return {
        /* -> { settings, tracks } or null if there is no usable save. */
        load(defaults) {
            let best = null;
            COPIES.forEach((name, i) => {
                let obj = null;
                try { obj = JSON.parse(io.read(dir + "/" + name) || "null"); } catch (_e) { obj = null; }
                const got = obj && restore(obj, defaults);
                if (got && Number.isInteger(obj.counter) && (!best || obj.counter > best.counter)) {
                    best = { counter: obj.counter, index: i, got };
                }
            });
            if (!best) return null;
            counter = best.counter;
            next = 1 - best.index;          /* never overwrite the newest good copy */
            return best.got;
        },
        save(settings, tracks, pats) {
            const obj = snapshot(settings, tracks, pats);
            obj.counter = ++counter;
            io.ensureDir(dir);
            const ok = io.write(dir + "/" + COPIES[next], JSON.stringify(obj));
            if (ok) next = 1 - next;
            return ok;
        },
    };
}
