/*
 * Moono's own screen in Schwung's slot editor (loaded because the plugin serves no ui_hierarchy).
 * The logic is ui/controller.mjs and the drawing ui/screen.mjs; this file only turns the Move's
 * controls into their calls. host_module_get_param / host_module_set_param reach this slot's synth.
 */
import { createController } from "./ui/controller.mjs";
import { draw } from "./ui/screen.mjs";
import { knobColors } from "./ui/leds.mjs";

const CC = 0xB0, NOTE_ON = 0x90, NOTE_OFF = 0x80;
const KNOB1 = 71, JOG = 14, JOG_CLICK = 3, LEFT = 62, RIGHT = 63, DELETE = 119, SHIFT = 49;
const REDRAW_MS = 250;

const io = {
    get: (k) => { const v = host_module_get_param(k); return v === undefined ? null : v; },
    set: (k, v) => host_module_set_param(k, v),
};
const g = {
    clear_screen: (...a) => clear_screen(...a), print: (...a) => print(...a),
    fill_rect: (...a) => fill_rect(...a), draw_rect: (...a) => draw_rect(...a),
    draw_line: (...a) => draw_line(...a), text_width: (...a) => text_width(...a),
    set_pixel: (...a) => set_pixel(...a),
    set_font: (p) => { if (typeof set_font === "function") set_font(p); },
};

let ctl = null, drawnAt = 0;

/* Knob rings: CC 71-78 out on the internal port (cable 0). Only what changed, and everything
 * again once a second in case Move or Schwung painted over them. */
const LED_REFRESH_MS = 1000;
let ledShown = new Array(8).fill(-1), ledAllAt = 0;
function sendLed(k, c) {
    if (typeof move_midi_internal_send === "function") move_midi_internal_send([0x0b, 0xB0, KNOB1 + k, c]);
}
function paintLeds(now) {
    const want = knobColors(ctl), all = now - ledAllAt >= LED_REFRESH_MS;
    if (all) ledAllAt = now;
    for (let k = 0; k < 8; k++) if (all || want[k] !== ledShown[k]) { sendLed(k, want[k]); ledShown[k] = want[k]; }
}
/* leaving: Move's own ring colours back (the shim replays them), else dark */
function releaseLeds() {
    if (typeof shadow_restore_knob_leds === "function") shadow_restore_knob_leds();
    else for (let k = 0; k < 8; k++) sendLed(k, 0);
    ledShown.fill(-1);
}
const delta = (v) => (v >= 1 && v <= 63 ? v : v >= 65 && v <= 127 ? v - 128 : 0);

/*
 * Nothing thrown here may reach Schwung: an exception out of these handlers takes the whole
 * shadow UI down and it restarts at the slot list. So each handler is guarded, and a failure
 * is logged once and the screen keeps going.
 */
let lastError = "";
function guard(fn) {
    return (...a) => {
        try { return fn(...a); } catch (e) {
            const msg = String(e && e.stack || e);
            if (msg !== lastError) { lastError = msg; if (typeof console !== "undefined") console.log("moono ui: " + msg); }
            return undefined;
        }
    };
}

function init() {
    ctl = createController(io);
    ctl.open();
    draw(g, ctl);
    drawnAt = Date.now();
}

function tick() {
    if (!ctl) return;
    const now = Date.now();
    /* Shift: the shim keeps it from us, so ask; the labels show the Shift layers while it's held */
    if (typeof shadow_get_shift_held === "function") ctl.setShift(shadow_get_shift_held() !== 0);
    ctl.poll(now);
    if (ctl.state.dirty || now - drawnAt >= REDRAW_MS) { draw(g, ctl); drawnAt = now; }
    paintLeds(now);
}

function onMidiMessageInternal(data) {
    if (!ctl || !data || data.length < 3) return;
    const st = data[0] & 0xF0, d1 = data[1], d2 = data[2], now = Date.now();
    if (st === CC) {
        if (d1 >= KNOB1 && d1 < KNOB1 + 8) {
            /* Shift never reaches a module's screen as CC 49 (the shim keeps it): ask the shim */
            if (typeof shadow_get_shift_held === "function") ctl.setShift(shadow_get_shift_held() !== 0);
            ctl.knobTurn(d1 - KNOB1, delta(d2), now);
        }
        else if (d1 === JOG) ctl.jog(delta(d2), now);
        else if (d1 === JOG_CLICK && d2 >= 64) ctl.jogClick();
        else if (d1 === LEFT && d2 >= 64) ctl.arrow(-1);
        else if (d1 === RIGHT && d2 >= 64) ctl.arrow(1);
        else if (d1 === DELETE) ctl.setDelete(d2 >= 64);
        else if (d1 === SHIFT) ctl.setShift(d2 >= 64);
        return;
    }
    /* knob touches: notes 0-7 (on = 127, off = note off or a low velocity) */
    if ((st === NOTE_ON || st === NOTE_OFF) && d1 < 8) ctl.knobTouch(d1, st === NOTE_ON && d2 >= 64, now);
}

/* Back closes the preset list or an assignment first; otherwise the host leaves the screen */
function handleBack() {
    if (ctl && ctl.back()) return true;
    releaseLeds();                         /* Back leaves the screen: the rings go back to Move */
    return false;
}

globalThis.chain_ui = {
    init: guard(init), tick: guard(tick), onMidiMessageInternal: guard(onMidiMessageInternal),
    handleBack: guard(handleBack),
};
