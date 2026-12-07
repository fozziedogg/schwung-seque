/*
 * CC knob lanes: a pattern's CC knob values per step, written by pass capture
 * (Shift + Record: the knob moves heard in the last pass), played back by the
 * DSP as the steps come round (any mode), gliding from step to step; a step
 * without a value plays the knob's own value. Touching the knob plays you
 * over it; Delete + touch clears it.
 *
 * tr.motion = { "cc<k>": [value or null per step] } (k = the knob: whatever
 * CC it's on), a lane only once it has a value; the DSP's lanes 0-7
 * (engine.h ENG_MOT_CC0). Pure.
 */

import { STEPS } from "./model.mjs";

export const MOT_KEYS = ["cc0", "cc1", "cc2", "cc3", "cc4", "cc5", "cc6", "cc7"];
export const MOT_NONE = -32768;                 /* the DSP's "no value" */
const CHUNK = 16;                               /* values per mot command */

export const motLane = (key) => MOT_KEYS.indexOf(key);

/* The lane a knob role plays (cc: knob i's), or null. */
export function roleKey(role, i) { return role === "cc" ? "cc" + i : null; }

export function hasMotion(tr, key) { return !!(tr.motion && tr.motion[key] && tr.motion[key].some((v) => v !== null)); }
export function anyMotion(tr) { return !!tr.motion && MOT_KEYS.some((k) => hasMotion(tr, k)); }
export function motionAt(tr, key, s) { const l = tr.motion && tr.motion[key]; return l && l[s] !== undefined ? l[s] : null; }

/* A lane gone (key), or all of them (null). -> true if there was any. */
export function clearMotion(tr, key = null) {
    if (!tr.motion) return false;
    const had = key ? hasMotion(tr, key) : anyMotion(tr);
    if (key) delete tr.motion[key]; else tr.motion = {};
    return had;
}

/* The DSP commands for track t's lanes: cleared, then each lane in 16-step
 * pieces (only pieces with a value). [[op, args], ...] */
export function motionCommands(tr, t) {
    const out = [["mclr", [t, -1]]];
    for (const key of MOT_KEYS) {
        if (!hasMotion(tr, key)) continue;
        const l = tr.motion[key], lane = motLane(key);
        for (let f = 0; f < STEPS; f += CHUNK) {
            const part = l.slice(f, f + CHUNK);
            if (part.some((v) => v !== null)) out.push(["mot", [t, lane, f, ...part.map((v) => (v === null ? MOT_NONE : v))]]);
        }
    }
    return out;
}

/* Saving: sparse [[step, value], ...] per lane; and back, every value checked
 * (lanes of other kinds, from older saves, are dropped). */
export function saveMotion(tr) {
    if (!anyMotion(tr)) return undefined;
    const o = {};
    for (const key of MOT_KEYS) if (hasMotion(tr, key)) o[key] = tr.motion[key].map((v, s) => (v === null ? null : [s, v])).filter(Boolean);
    return o;
}
export function restoreMotion(src) {
    const out = {};
    if (!src || typeof src !== "object") return out;
    for (const key of MOT_KEYS) {
        if (!Array.isArray(src[key])) continue;
        const l = new Array(STEPS).fill(null);
        let any = false;
        for (const x of src[key]) {
            if (!Array.isArray(x) || !Number.isInteger(x[0]) || x[0] < 0 || x[0] >= STEPS || !Number.isInteger(x[1])) continue;
            l[x[0]] = Math.max(0, Math.min(127, x[1])); any = true;
        }
        if (any) out[key] = l;
    }
    return out;
}
