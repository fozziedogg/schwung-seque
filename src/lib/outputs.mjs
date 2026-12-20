/*
 * Where a track goes (Track settings: Output / Type / Device; user 2026-12-12), as plain rules on a
 * track: which Move track it plays, which list entries it shows. No state of its own.
 */
import { DEVICES } from "./devices.mjs";
import { OUT_MOONO } from "./model.mjs";
import { MODE_DRUM } from "./knobview.mjs";
import { TYPE_MEL, TYPE_DRUM, TYPE_KIT } from "./drum.mjs";

/* Move's track 0-3 this one plays (Output MOVE T1-T4), or -1. */
export function moveTrackOf(tr) { return tr.output === 1 && tr.midiCh <= 3 ? tr.midiCh : -1; }
/* A MOVE track on Move's own instrument (its knobs: Move's, Sample), not a device's CCs. */
export function moveOwn(tr) { return tr.output === 1 && !tr.mdev; }

/* Output, one list with the channel: Move's tracks 1-4, USB channels 1-16, MOONO. */
export const OUT_CHOICES = [
    ...[0, 1, 2, 3].map((ch) => ({ out: 1, ch, label: "MOVE T" + (ch + 1) })),
    ...Array.from({ length: 16 }, (_, ch) => ({ out: 0, ch, label: "USB " + (ch + 1) })),
    { out: OUT_MOONO, ch: -1, label: "MOONO" },
    { out: OUT_MOONO, ch: -1, label: "DROMO", dfam: 1 },   /* (its name, user 2026-12-18; inside, and in saved projects, still dfam) */   /* a MOONO track on the DFAM engine */
];
export function outChoice(tr) { return tr.output === OUT_MOONO ? OUT_CHOICES.length - (tr.dfam ? 1 : 2) : tr.output === 1 ? Math.min(3, tr.midiCh) : 4 + tr.midiCh; }

/* Type, the same three on every output: MEL; DRUM = one sound (no key, no follow); KIT = the
 * 16-pad kit (USB / MOONO: Drum mode's lanes; MOVE: Move's drum rack, Drum mode). MOONO: no KIT. */
export function trackType(tr) {
    if (tr.output === 1) return tr.mode === MODE_DRUM ? TYPE_KIT : Math.min(TYPE_DRUM, tr.dtype);
    return tr.mode !== MODE_DRUM ? TYPE_MEL : tr.dtype === TYPE_KIT ? TYPE_KIT : TYPE_DRUM;
}
export function typeChoices(tr) { return tr.output === OUT_MOONO ? ["MEL", "DRUM"] : ["MEL", "DRUM", "KIT"]; }

/* Device: GENERIC (on MOVE: Move's own instrument) and the devices that live on that output
 * (devices.json "on": "move" for a Move slot, otherwise USB gear); the track's current one too,
 * so an old project still shows what it has. Not shown on MOONO (itself) or a Move kit (Move's own). */
export function deviceChoices(tr) {
    const on = tr.output === 1 ? "move" : "usb";
    return DEVICES.filter((d) => d.id === "generic" || d.on === on || d.id === tr.device);
}
export function deviceLabels(tr) { return deviceChoices(tr).map((d) => (d.id === "generic" && tr.output === 1 ? "MOVE" : d.name)); }
export function deviceShown(tr) { return tr.output !== OUT_MOONO && !(tr.output === 1 && tr.mode === MODE_DRUM); }
export function deviceChoice(tr) {
    const id = tr.output === 1 && !tr.mdev ? "generic" : tr.device;
    return Math.max(0, deviceChoices(tr).findIndex((d) => d.id === id));
}
