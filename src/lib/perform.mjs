/*
 * Performance view pieces: beat repeat rates, the chromatic keyboard, and
 * reading Move's MIDI clock setting. Pure, unit-tested.
 *
 * Pads (Performance, no step held), from the top (user, 2026-12-02): each
 * column reads down from its knob. The top row (24-31) = the switches for the
 * knobs above: FOLLOW (24, knobs 1-4), EVOL (28), SPICE (29), LFO (30, knobs
 * 7-8) and its destination (31): tap = on / off, hold = their settings on the
 * knobs; row 2 (16-23) =
 * rhythm: beat repeat 1-4 (16-19), Fill (23); row 3 (8-15) = a keyboard in
 * the key: scale degrees 1-8 from the root; the bottom row (0-7) = the 8
 * pattern slots.
 */

/* Beat repeat rates: pulses (24 per quarter). */
export const REPEAT_RATES = [
    { label: "1/2", pulses: 48 }, { label: "1/4", pulses: 24 }, { label: "1/4T", pulses: 16 },
    { label: "1/8", pulses: 12 }, { label: "1/8T", pulses: 8 }, { label: "1/16", pulses: 6 },
    { label: "1/16T", pulses: 4 }, { label: "1/32", pulses: 3 },
];
export const REPEAT_DEFAULTS = [3, 5, 6, 7];          /* 1/8 1/16 1/16T 1/32 (user, 2026-11-29) */
export const REPEAT_OLD_DEFAULTS = [1, 3, 5, 7];      /* before: 1/4 1/8 1/16 1/32 (saved untouched = the new defaults) */
export const REPEAT_PADS = [16, 17, 18, 19];
export const LFO_ON_PAD = 30, LFO_DEST_PAD = 31;
export const FOLLOW_PAD = 24, EVOL_PAD = 28, SPICE_PAD = 29;
export const FILL_PAD = 23;
export const SLOT_PADS_FIRST = 0;                     /* pattern slots 1-8: pads 0-7 */
export const KEY_PADS_FIRST = 8;

/* Scale steps above the root for a keyboard pad (8-15), or null (no key there). */
export function keyOf(pad) { return pad >= KEY_PADS_FIRST && pad < KEY_PADS_FIRST + 8 ? pad - KEY_PADS_FIRST : null; }
/* The transpose a key gives, in scale steps: the first key = no change; the
 * keyboard's octave moves it a whole scale (`scaleLen` notes: 7 in major,
 * 5 in a pentatonic). */
export function keyTranspose(key, octave, scaleLen = 7) { return key + scaleLen * octave; }
export const KB_LOCK_MAX = 48;
export const KB_OCT_MIN = -3, KB_OCT_MAX = 3;

/* Held keys: the latest one pressed counts; letting it go falls back to the
 * one held before it (or none). */
export function createKeyHold() {
    const held = [];
    return {
        press(k) { const i = held.indexOf(k); if (i >= 0) held.splice(i, 1); held.push(k); },
        release(k) { const i = held.indexOf(k); if (i >= 0) held.splice(i, 1); },
        clear() { held.length = 0; },
        get current() { return held.length ? held[held.length - 1] : null; },
        has(k) { return held.includes(k); },
    };
}

/* Move's Settings.json: is Move sending MIDI clock out itself? true / false,
 * or null when it can't be told (no file, no setting). */
export function moveSendsClock(text) {
    if (typeof text !== "string") return null;
    const m = text.match(/"midiClockMode"\s*:\s*"([^"]*)"/);
    return m ? m[1] === "output" : null;
}
export const MOVE_SETTINGS = "/data/UserData/settings/Settings.json";

/* ---- Session view (user 2026-12-04): its top two pad rows ---- */

/* Row 3 (second from the top): the song's keyboard, as the Performance one (scale steps,
 * the first key = no change; held = while held, Shift = locked); every MEL track moves. */
export const SESSION_KEYS_FIRST = 16;
export function sessionKeyOf(pad) { return pad >= SESSION_KEYS_FIRST && pad < SESSION_KEYS_FIRST + 8 ? pad - SESSION_KEYS_FIRST : null; }
/* Row 4 (the top), under knob 4: STUTTER while held, at knob 4's rate. */
export const STUTTER_PAD = 27;
export const STUTTER_RATES = [
    { label: "1/4", pulses: 24 }, { label: "1/8", pulses: 12 }, { label: "1/16", pulses: 6 },
    { label: "1/32", pulses: 3 }, { label: "1/32T", pulses: 2 },
];
export const STUTTER_DEFAULT = 2;                     /* 1/16 */
