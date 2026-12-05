/*
 * Recorded / captured note events, DSP -> UI. Mirror of src/dsp/recev.h (the
 * layout is documented there); change both together.
 */

export function decodeRecEvent(a, b) {
    return {
        track: (a >>> 24) & 15, step: (a >>> 16) & 255, nudge: ((a >>> 8) & 31) - 12, len32: a & 255,
        chord: (b >>> 16) & 255, grow: (b & 0x8000) !== 0, note: (b >>> 8) & 127, joins: (b & 0x80) !== 0, vel: b & 127,
    };
}

export function encodeRecEvent({ track, step, nudge, len32, chord = 0, grow = false, note, joins = false, vel }) {
    const a = ((track & 15) << 24) | ((step & 255) << 16) | (((nudge + 12) & 31) << 8) | (len32 & 255);
    const b = ((chord & 255) << 16) | (grow ? 0x8000 : 0) | ((note & 127) << 8) | (joins ? 0x80 : 0) | (vel & 127);
    return [a >>> 0, b >>> 0];
}
