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
 * on (optional): "move" = it lives in a Move track's slot (a Schwung synth such
 * as MOONO), so it's offered for MOVE tracks; otherwise it's USB gear (the default).
 * Anything that doesn't make sense is skipped, never an error.
 */

import { MOONO_DEVICE } from "./moono_device.mjs";

const p = (short, name, cc, ch) => (ch === undefined ? { short, name, cc, ch: -1 } : { short, name, cc, ch });

export const DEVICE_FILE = "devices.json";
export const DEVICE_MAX = 32;                /* devices in the file */
export const PARAM_MAX = 128;                /* parameters a device */
export const SHORT_MAX = 4, NAME_MAX = 14, DEVICE_NAME_MAX = 12;
export const DRUM_MAP_MAX = 16;              /* drums a device (a drum track's 16 pads) */

/* Generic: plain CC numbers. */
const GENERIC_PARAMS = Array.from({ length: 128 }, (_, n) => p(n < 100 ? "CC" + n : "C" + n, "CC " + n, n));
export const GENERIC = { id: "generic", name: "GENERIC", params: GENERIC_PARAMS, knobs: ["CC74", "CC71", "CC73", "CC72", "CC7", "CC10", "CC91", "CC93"], drums: [], on: "usb" };

/* Built in after GENERIC: MOONO (a devices.json entry with its id replaces it). Set below, once validDevice exists. */
let BUILTIN = [];
/* The list to choose from: GENERIC, the built-in ones, then devices.json's (setDevices). A live binding: importers see the new list. */
export let DEVICES = [GENERIC];

const clean = (s, n) => String(s).toUpperCase().replace(/[^ -~]/g, "").trim().slice(0, n);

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
        const ch = x.length > 3 && x[3] !== null && x[3] !== undefined ? Number(x[3]) : 0;
        if (!short || !pname || !Number.isInteger(cc) || cc < 0 || cc > 127) continue;
        if (!Number.isInteger(ch) || ch < 0 || ch > 16) continue;      /* 1-16; 0 / none = the track's */
        const key = cc + "/" + (ch ? ch - 1 : -1);
        if (shorts.has(short) || keys.has(key)) continue;              /* each short and CC + channel once */
        shorts.add(short); keys.add(key);
        params.push(p(short, pname, cc, ch ? ch - 1 : undefined));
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
export function slotFor(x, val = 64) { return { num: x.cc, ch: x.ch, name: x.name, short: x.short, min: 0, max: 127, val }; }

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
