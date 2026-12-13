/*
 * Device profiles: the CC parameters of a piece of gear by name, so the CC
 * knobs and the LFO's CC destination show names and the 8 knobs start on
 * that device's favourites. Per track (Track settings: Device). Pure,
 * unit-tested.
 *
 * seque ships GENERIC (plain CC numbers) and MOONO (its built-in synth, made
 * from moono/ by scripts/sync_moono.sh). Your own come from
 * devices.json beside the projects on the Move (/data/UserData/schwung/seque),
 * written by hand or checked with scripts/devices.mjs:
 *
 *   { "devices": [ { "name": "MY SYNTH", "id": "mysynth",
 *       "params": [ ["CUT", "CUTOFF", 74], ["MAC1", "MACRO 1", 46, 15], ... ],
 *       "knobs": ["CUT", "RES", ...],
 *       "drums": [ ["BD", "KICK", 36], ["SD", "SNARE", 38], ... ] } ] }
 *
 * A parameter: [short (4 characters, the knob grid), name (the knob screen),
 * CC 0-127, channel 1-16 (optional: always that channel, e.g. a device's
 * global macros; otherwise the track's own)]. knobs: up to 8 shorts, the
 * knobs a track starts on (missing ones: the next parameters). id: what a
 * project remembers (default: the name, lower case, letters and digits).
 * drums (optional): a drum machine's pads, up to 16 of [short, name, note
 * 0-127]: a USB drum track on this device lays its 16 drums out in this
 * order, named (no params: the CC knobs are GENERIC's).
 * A parameter may end with its values (optional, user 2026-12-13): an object after the CC (or
 * the channel) saying what the CC means on the device, for the knob screen and Delete + touch:
 *   {"bi": true}                          centred: 64 = 0, shown -64..+63 on a centred bar
 *   {"min": -24, "max": 24, "unit": "ST"} 0..127 spread over the device's own range (centred
 *                                         bar if it runs through 0)
 *   {"opts": ["SAW", "SQR", "TRI"]}       choices: 0..127 split evenly; a knob steps through
 *                                         them, sending the middle of each one's range
 *   {"opts": [...], "at": [0, 1, 2]}      choices at those CC values (the chart's): sent as
 *                                         they are; a value between counts as the one below
 *   {"def": 0}                            the value Delete + touch goes back to (else 64;
 *                                         choices: the first)
 *   {"sec": "FILTER"}                     (with any of these, or alone) its section on the
 *                                         device's chart: the browser page groups by it
 * e.g. ["DET", "DETUNE", 94, {"bi": true}], ["WAV", "WAVE", 70, 2, {"opts": ["SAW", "SQR"]}].
 * on (optional): "move" = it lives in a Move track's slot (a Schwung synth such
 * as MOONO), so it's offered for MOVE tracks; otherwise it's USB gear (the default).
 * Anything that doesn't make sense is skipped, never an error.
 */

import { MOONO_DEVICE } from "./moono_device.mjs";

const p = (short, name, cc, ch, v = null, sec = "") => {
    const x = { short, name, cc, ch: ch === undefined ? -1 : ch, v };
    if (sec) x.sec = sec;                       /* its section on the device's chart ("FILTER", "MIX"), for the browser page */
    return x;
};

export const DEVICE_FILE = "devices.json";
export const DEVICE_MAX = 16;                /* devices in the file (user 2026-12-13: 16 slots) */
export const PARAM_MAX = 128;                /* parameters a device */
export const SHORT_MAX = 4, NAME_MAX = 14, DEVICE_NAME_MAX = 12;
export const DRUM_MAP_MAX = 16;              /* drums a device (a drum track's 16 pads) */
export const OPTS_MAX = 32, OPT_MAX = 8, UNIT_MAX = 4, SEC_MAX = 24;   /* choices a parameter, characters a choice / unit */

/* Generic: plain CC numbers. */
const GENERIC_PARAMS = Array.from({ length: 128 }, (_, n) => p(n < 100 ? "CC" + n : "C" + n, "CC " + n, n));
export const GENERIC = { id: "generic", name: "GENERIC", params: GENERIC_PARAMS, knobs: ["CC74", "CC71", "CC73", "CC72", "CC7", "CC10", "CC91", "CC93"], drums: [], on: "usb" };

/* Built in after GENERIC: MOONO (a devices.json entry with its id replaces it). Set below, once validDevice exists. */
let BUILTIN = [];
/* The list to choose from: GENERIC, the built-in ones, then devices.json's (setDevices). A live binding: importers see the new list. */
export let DEVICES = [GENERIC];

const clean = (s, n) => String(s).toUpperCase().replace(/[^ -~]/g, "").trim().slice(0, n);

const isObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const isCc = (n) => Number.isInteger(n) && n >= 0 && n <= 127;

/* A parameter's values (see above), checked; null = plain 0..127. Anything odd is left out. */
export function validValues(spec) {
    if (!isObj(spec)) return null;
    const def = isCc(spec.def) ? spec.def : null;
    if (Array.isArray(spec.opts)) {
        const opts = spec.opts.slice(0, OPTS_MAX).map((o) => clean(o, OPT_MAX));
        if (opts.length >= 2 && opts.every(Boolean)) {
            const at = Array.isArray(spec.at) && spec.at.length === opts.length && spec.at.every(isCc) && spec.at.every((a, i) => !i || a > spec.at[i - 1]) ? spec.at.slice() : null;
            return { kind: "opts", opts, at, def };
        }
    }
    const min = Number(spec.min), max = Number(spec.max);
    if (spec.min !== undefined && spec.max !== undefined && Number.isFinite(min) && Number.isFinite(max) && min < max)
        return { kind: "range", min, max, unit: typeof spec.unit === "string" ? clean(spec.unit, UNIT_MAX) : "", def };
    if (spec.bi === true) return { kind: "bi", def };
    return def !== null ? { kind: "plain", def } : null;
}

/* What a CC value means on the parameter: its choice (0-based), else -1. */
export function optOf(x, val) {
    const v = x && x.v;
    if (!v || v.kind !== "opts") return -1;
    if (v.at) { let i = 0; while (i + 1 < v.at.length && val >= v.at[i + 1]) i++; return i; }
    return Math.min(v.opts.length - 1, Math.floor(val * v.opts.length / 128));
}
/* The CC value that picks choice i: its "at" value (what the chart lists), else the middle of its even share. */
export function optValue(x, i) {
    const v = x.v, n = v.opts.length;
    if (v.at) return v.at[i];
    return Math.floor((Math.ceil(i * 128 / n) + Math.ceil((i + 1) * 128 / n) - 1) / 2);
}
/* The value as the device shows it ("SAW", "+12", "-3.5 ST", "64"). */
export function ccText(x, val) {
    const v = x && x.v;
    if (!v || v.kind === "plain") return String(val);
    if (v.kind === "opts") return v.opts[optOf(x, val)];
    if (v.kind === "bi") { const d = val - 64; return d > 0 ? "+" + d : String(d); }
    const n = v.min + (val / 127) * (v.max - v.min), whole = Number.isInteger(v.min) && Number.isInteger(v.max) && v.max - v.min >= 10;
    const t = whole ? String(Math.round(n)) : n.toFixed(1);
    return (v.min < 0 && Number(t) > 0 ? "+" : "") + (t === "-0" || t === "-0.0" ? t.slice(1) : t) + (v.unit ? " " + v.unit : "");
}
/* The knob screen's bar: centred for bi and a range through 0, else from the left. */
export function ccBar(x, val) {
    const v = x && x.v;
    if (v && v.kind === "bi") return { kind: "bi", frac: (val - 64) / 64 };
    if (v && v.kind === "range" && v.min < 0 && v.max > 0) {
        const n = v.min + (val / 127) * (v.max - v.min);
        return { kind: "bi", frac: n >= 0 ? n / v.max : -n / v.min };
    }
    if (v && v.kind === "opts") return { kind: "uni", frac: optOf(x, val) / (v.opts.length - 1) };
    return { kind: "uni", frac: val / 127 };
}
/* A turn of delta: choices step one at a time, anything else a CC value a detent. */
export function ccTurn(x, val, delta) {
    if (x && x.v && x.v.kind === "opts") {
        const i = Math.max(0, Math.min(x.v.opts.length - 1, optOf(x, val) + Math.sign(delta)));
        return i === optOf(x, val) ? val : optValue(x, i);
    }
    return Math.max(0, Math.min(127, val + delta));
}
/* Where Delete + touch puts it. */
export function ccDefault(x) {
    const v = x && x.v;
    if (v && v.def !== null && v.def !== undefined) return v.def;
    return v && v.kind === "opts" ? optValue(x, 0) : 64;
}
export function ccIsChoice(x) { return !!(x && x.v && x.v.kind === "opts"); }

/* One device from devices.json, checked; null if it can't be used. */
export function validDevice(d) {
    if (!d || typeof d !== "object" || typeof d.name !== "string" || !(Array.isArray(d.params) || Array.isArray(d.drums))) return null;
    const name = clean(d.name, DEVICE_NAME_MAX);
    const id = String(typeof d.id === "string" && d.id ? d.id : d.name).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 24);
    if (!name || !id || id === "generic") return null;
    const params = [], shorts = new Set(), keys = new Set();
    for (const x of Array.isArray(d.params) ? d.params : []) {
        if (params.length >= PARAM_MAX) break;
        if (!Array.isArray(x) || x.length < 3) continue;
        const short = clean(x[0], SHORT_MAX), pname = clean(x[1], NAME_MAX), cc = Number(x[2]);
        const spec = isObj(x[3]) ? x[3] : isObj(x[4]) ? x[4] : null;   /* its values: after the CC or the channel */
        const ch = x.length > 3 && x[3] !== null && x[3] !== undefined && !isObj(x[3]) ? Number(x[3]) : 0;
        if (!short || !pname || !Number.isInteger(cc) || cc < 0 || cc > 127) continue;
        if (!Number.isInteger(ch) || ch < 0 || ch > 16) continue;      /* 1-16; 0 / none = the track's */
        const key = cc + "/" + (ch ? ch - 1 : -1);
        if (shorts.has(short) || keys.has(key)) continue;              /* each short and CC + channel once */
        shorts.add(short); keys.add(key);
        params.push(p(short, pname, cc, ch ? ch - 1 : undefined, validValues(spec), spec && typeof spec.sec === "string" ? clean(spec.sec, SEC_MAX) : ""));
    }
    const drums = [], notes = new Set();
    for (const x of Array.isArray(d.drums) ? d.drums : []) {
        if (drums.length >= DRUM_MAP_MAX) break;
        if (!Array.isArray(x) || x.length < 3) continue;
        const short = clean(x[0], SHORT_MAX), dname = clean(x[1], NAME_MAX), note = Number(x[2]);
        if (!short || !dname || !Number.isInteger(note) || note < 0 || note > 127 || notes.has(note)) continue;   /* each note once */
        notes.add(note);
        drums.push({ short, name: dname, note });
    }
    const on = d.on === "move" ? "move" : "usb";
    if (!params.length) return drums.length ? { id, name, params: GENERIC.params, knobs: GENERIC.knobs.slice(), drums, on } : null;
    const want = (Array.isArray(d.knobs) ? d.knobs : []).map((s) => clean(s, SHORT_MAX)).filter((s) => shorts.has(s));
    const knobs = [...new Set(want)].slice(0, 8);
    for (const x of params) { if (knobs.length >= 8) break; if (!knobs.includes(x.short)) knobs.push(x.short); }
    while (knobs.length < 8) knobs.push(knobs[knobs.length - 1]);  /* fewer than 8 parameters: the last again */
    return { id, name, params, knobs, drums, on };
}

/* A checked device back in devices.json's form (what the browser page edits and seque writes). */
export function deviceEntry(d) {
    const vals = (v, sec) => {
        const o = {};
        if (sec) o.sec = sec;
        if (!v) return sec ? o : null;
        if (v.kind === "opts") { o.opts = v.opts.slice(); if (v.at) o.at = v.at.slice(); }
        else if (v.kind === "range") { o.min = v.min; o.max = v.max; if (v.unit) o.unit = v.unit; }
        else if (v.kind === "bi") o.bi = true;
        if (v.def !== null && v.def !== undefined) o.def = v.def;
        return o;
    };
    const params = d.params === GENERIC.params ? [] : d.params.map((x) => {
        const row = [x.short, x.name, x.cc];
        if (x.ch >= 0) row.push(x.ch + 1);
        const v = vals(x.v, x.sec);
        if (v) row.push(v);
        return row;
    });
    const e = { name: d.name, id: d.id };
    if (d.on === "move") e.on = "move";
    if (params.length) { e.params = params; e.knobs = d.knobs.slice(); }
    if (d.drums.length) e.drums = d.drums.map((x) => [x.short, x.name, x.note]);
    return e;
}

/* A drum machine's name for a note (its drums list), or "". */
export function drumName(id, note) { const x = deviceOf(id).drums.find((dr) => dr.note === note); return x ? x.name : ""; }

/* devices.json's text -> the devices in it (checked, DEVICE_MAX at most, one per id). */
export function deviceList(text) {
    let got = [];
    try { const j = JSON.parse(text); got = (Array.isArray(j) ? j : j && j.devices) || []; } catch (_e) { got = []; }
    const out = [], ids = new Set();
    for (const d of got) {
        const v = validDevice(d);
        if (v && !ids.has(v.id) && out.length < DEVICE_MAX) { ids.add(v.id); out.push(v); }
    }
    return out;
}

/* The list to choose from: GENERIC and these. */
export function setDevices(list) {
    const mine = list || [];
    DEVICES = [GENERIC, ...BUILTIN.filter((b) => !mine.some((d) => d.id === b.id)), ...mine];
}
BUILTIN = [validDevice(MOONO_DEVICE)].filter(Boolean);
setDevices([]);

export function deviceOf(id) { return DEVICES.find((d) => d.id === id) || GENERIC; }

/* The device's parameter at (cc, ch), or a plain one. */
export function paramOf(id, cc, ch = -1) {
    return deviceOf(id).params.find((x) => x.cc === cc && x.ch === ch) || p(cc < 100 ? "CC" + cc : "C" + cc, "CC " + cc, cc, ch < 0 ? undefined : ch);
}

/* A CC knob slot on parameter x (value kept if given). */
export function slotFor(x, val = ccDefault(x)) { return { num: x.cc, ch: x.ch, name: x.name, short: x.short, min: 0, max: 127, val }; }

/* The 8 knobs a device starts on. */
export function deviceSlots(id) {
    const d = deviceOf(id);
    return d.knobs.map((s) => slotFor(d.params.find((x) => x.short === s)));
}

/* The next / previous parameter in the device's list from (cc, ch): for
 * reassigning a knob, or the LFO's CC. */
export function stepParam(id, cc, ch, delta) {
    const list = deviceOf(id).params;
    const i = list.findIndex((x) => x.cc === cc && x.ch === ch);
    const j = Math.max(0, Math.min(list.length - 1, (i < 0 ? 0 : i) + delta));
    return list[j];
}
