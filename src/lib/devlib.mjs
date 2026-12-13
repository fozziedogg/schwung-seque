/*
 * Your devices (devices.json, at most DEVICE_MAX), as the browser page edits them: add or replace
 * one, delete, reorder. Works on devices.json's entries (deviceEntry's form), each checked with
 * validDevice on the way in. A device's id never changes once it exists (tracks remember it).
 * Pure, unit-tested; ui.js reads and writes the file.
 */
import { validDevice, deviceEntry, DEVICE_MAX } from "./devices.mjs";

/* devices.json's text -> its usable entries (checked, in order, one per id, DEVICE_MAX at most). */
export function libRead(text) {
    let got = [];
    try { const j = JSON.parse(text); got = (Array.isArray(j) ? j : j && j.devices) || []; } catch (_e) { got = []; }
    const out = [], ids = new Set();
    for (const d of got) {
        const v = validDevice(d);
        if (v && !ids.has(v.id) && out.length < DEVICE_MAX) { ids.add(v.id); out.push(deviceEntry(v)); }
    }
    return out;
}
export function libText(list) { return JSON.stringify({ devices: list }, null, 1) + "\n"; }

/* Add or change one -> { list, id } or { err }. `id`: the one being edited (its id stays); none: a
 * new one (refused if its id is taken, unless replace). */
export function libPut(list, entry, { id = "", replace = false } = {}) {
    const v = validDevice(id ? { ...entry, id } : entry);
    if (!v) return { err: "NOT A USABLE DEVICE: IT NEEDS A NAME AND A PARAMETER" };
    const e = deviceEntry(v), at = list.findIndex((x) => x.id === v.id);
    if (id && at < 0) return { err: "NO SUCH DEVICE" };
    if (!id && at >= 0 && !replace) return { err: "YOU HAVE IT ALREADY", exists: v.id };
    if (at >= 0) return { list: list.map((x, i) => (i === at ? e : x)), id: v.id };
    if (list.length >= DEVICE_MAX) return { err: DEVICE_MAX + " DEVICES: DELETE ONE FIRST" };
    return { list: [...list, e], id: v.id };
}
export function libRemove(list, id) {
    return list.some((x) => x.id === id) ? { list: list.filter((x) => x.id !== id) } : { err: "NO SUCH DEVICE" };
}
export function libMove(list, id, to) {
    const d = list.find((x) => x.id === id);
    if (!d || !Number.isInteger(to)) return { err: "NO SUCH DEVICE" };
    const rest = list.filter((x) => x !== d);
    rest.splice(Math.max(0, Math.min(rest.length, to)), 0, d);
    return { list: rest };
}
