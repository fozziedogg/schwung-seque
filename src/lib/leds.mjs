/*
 * LED surface: the colour every LED SHOULD show, and the colour we last got
 * onto the hardware. flush() sends only the differences, capped per tick so
 * a full repaint never overflows Schwung's MIDI-out buffer.
 *
 * Pure: the send functions are injected, so Node tests can drive it.
 *   sendNote(note, color) -> bool   pads 68-99, steps 16-31
 *   sendCC(cc, color)     -> bool   buttons (track/mode buttons 40-43, Play...)
 * A send that returns false is retried on a later flush.
 */

export const PAD_FIRST = 68;
export const STEP_FIRST = 16;
export const MODE_BUTTON_CCS = [43, 42, 41, 40];   /* top to bottom */

export function createLedSurface({ sendNote, sendCC, perFlush = 16 }) {
    const want = { note: new Int16Array(128).fill(0), cc: new Int16Array(128).fill(-1) };
    const shown = { note: new Int16Array(128).fill(-1), cc: new Int16Array(128).fill(-1) };
    const used = { note: new Uint8Array(128), cc: new Uint8Array(128) };
    let cursor = 0;   /* round-robin so no LED starves */
    let padsPaused = false;   /* someone else (Move) is drawing the pads */
    const blanked = new Set();   /* button CCs someone else draws: off once, then theirs */
    const frozen = new Map();    /* paused pads: the colour to show once, then theirs */

    function set(kind, n, color) {
        want[kind][n] = color;
        used[kind][n] = 1;
    }

    return {
        pad(i, color) { set("note", PAD_FIRST + i, color); },
        step(i, color) { set("note", STEP_FIRST + i, color); },
        button(cc, color) { set("cc", cc, color); },
        /* Forget what the hardware shows (after suspend/resume, or a host clear). */
        invalidate() {
            for (let n = 0; n < 128; n++) {
                if (!(padsPaused && n >= PAD_FIRST && n < PAD_FIRST + 32)) shown.note[n] = -1;   /* someone else's: left alone */
                if (!blanked.has(n)) shown.cc[n] = -1;
            }
        },
        /* Re-send these buttons on the next flush (Move may have painted over them). */
        refreshButtons(ccs) { for (const cc of ccs) shown.cc[cc] = -1; },
        /* Leave the pads alone (Move draws them, but only as they're
         * pressed): `last` = the 32 colours to show once first, else as they
         * are now; unpaused, they're all redrawn. */
        pausePads(on, last = null) {
            padsPaused = !!on;
            frozen.clear();
            if (on) for (let i = 0; i < 32; i++) frozen.set(PAD_FIRST + i, last ? last[i] : used.note[PAD_FIRST + i] ? want.note[PAD_FIRST + i] : -1);
            else for (let n = PAD_FIRST; n < PAD_FIRST + 32; n++) shown.note[n] = -1;
        },
        /* Buttons someone else draws (Move's knob rings): turned off once,
         * then left alone; unpaused, redrawn as they should be. */
        pauseButtons(ccs, on) {
            for (const cc of ccs) { if (on) blanked.add(cc); else { blanked.delete(cc); shown.cc[cc] = -1; } }
        },
        /* Number of LEDs still differing from what they should show. */
        dirtyCount() {
            let n = 0;
            for (let i = 0; i < 128; i++) {
                const pad = padsPaused && i >= PAD_FIRST && i < PAD_FIRST + 32;
                if (pad ? frozen.get(i) >= 0 && shown.note[i] !== frozen.get(i) : used.note[i] && shown.note[i] !== want.note[i]) n++;
                if (used.cc[i] && shown.cc[i] !== (blanked.has(i) ? 0 : want.cc[i])) n++;
            }
            return n;
        },
        flush() {
            let sent = 0;
            const start = cursor;
            for (let k = 0; k < 256 && sent < perFlush; k++) {
                const idx = (start + k) % 256;
                const kind = idx < 128 ? "note" : "cc";
                const n = idx & 127;
                const isPad = kind === "note" && n >= PAD_FIRST && n < PAD_FIRST + 32;
                if (!used[kind][n] && !(padsPaused && isPad)) continue;
                const color = padsPaused && isPad ? frozen.get(n) : kind === "cc" && blanked.has(n) ? 0 : want[kind][n];
                if (color === undefined || color < 0) continue;
                if (shown[kind][n] === color) continue;
                const ok = kind === "note" ? sendNote(n, color) : sendCC(n, color);
                if (!ok) { cursor = idx; return sent; }   /* buffer full: stop, retry here */
                shown[kind][n] = color;
                sent++;
                cursor = (idx + 1) % 256;
            }
            return sent;
        },
    };
}
