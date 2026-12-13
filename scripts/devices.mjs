#!/usr/bin/env node
/* Check a devices.json (your own gear's CC parameters) before copying it to
 * the Move:
 *
 *   node scripts/devices.mjs path/to/devices.json
 *
 * Prints each device as seque will see it, and every entry it skips and why.
 * Then copy the file beside seque's projects on the Move:
 *   scp devices.json ableton@move.local:/data/UserData/schwung/seque/devices.json
 * (scripts/deploy.sh copies devices/devices.json for you), and reopen seque.
 * The format: see src/lib/devices.mjs. */
import { readFileSync } from "node:fs";
import { validDevice, deviceList, DEVICE_MAX } from "../src/lib/devices.mjs";

const f = process.argv[2];
if (!f) { console.error("usage: node scripts/devices.mjs <devices.json>"); process.exit(1); }
let j;
try { j = JSON.parse(readFileSync(f, "utf8")); } catch (e) { console.error("not JSON: " + e.message); process.exit(1); }
const raw = (Array.isArray(j) ? j : j && j.devices) || [];
if (!raw.length) { console.error('no devices: expected { "devices": [ ... ] }'); process.exit(1); }
for (const d of raw) {
    const v = validDevice(d);
    const label = d && d.name ? String(d.name) : "(no name)";
    if (!v) { console.log("skip  " + label + ": needs a name and at least one usable parameter or drum (not GENERIC)"); continue; }
    const given = Array.isArray(d.params) ? d.params.length : 0;
    console.log("ok    " + v.name + " (id " + v.id + "): " + v.params.length + " parameters" + (given > v.params.length ? ", " + (given - v.params.length) + " skipped (bad CC / channel, or a short name or CC + channel used twice)" : ""));
    console.log("      on: " + (v.on === "move" ? "MOVE tracks (a Schwung synth in a Move slot)" : "USB tracks"));
    console.log("      knobs: " + v.knobs.join(" "));
    if (v.drums.length) console.log("      drums: " + v.drums.map((x) => x.short + " " + x.note).join(", "));
}
const n = deviceList(JSON.stringify(j)).length;
console.log(n + " device(s) usable" + (raw.length > DEVICE_MAX ? " (" + DEVICE_MAX + " at most)" : ""));
