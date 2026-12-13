// ui_chain.js as the Move runs it: only the drawing calls Schwung's js_display.c defines, the
// param shims, and every control on every page. An exception out of these handlers takes the
// shadow UI down (it restarts at the slot list), so the glue must never throw and must never
// log an error. Run: node --test tests/glue.test.mjs (after tests/host_sim writes the contract).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fakeMacros } from "../tools/screen/factory.mjs";

/* exactly the globals src/host/js_display.c registers; anything else is undefined on the Move */
const HOST_DRAW = ["set_pixel", "draw_rect", "fill_rect", "draw_line", "clear_screen", "print",
    "text_width", "fill_circle", "draw_circle", "draw_arc", "draw_image", "set_font", "get_font_height"];

test("the screen glue runs every control on every page without an error", async () => {
    const c = JSON.parse(readFileSync("build/contract.json", "utf8"));
    const vals = {};
    for (const p of c.chain_params) vals[p.key] = String(p.default);
    Object.assign(vals, { preset: "0", preset_count: "3", preset_name: "Init", preset_names: "Init|Bass|Lead", cpu: "1.0" });
    fakeMacros(vals);
    const calls = new Set();
    for (const name of HOST_DRAW) globalThis[name] = (...a) => { calls.add(name); return name === "text_width" ? 6 * String(a[0]).length : 0; };
    globalThis.host_module_get_param = (k) => (k in vals ? vals[k] : undefined);
    globalThis.host_module_set_param = (k, v) => { vals[k] = String(v); return 1; };
    const errors = [], log = console.log;
    console.log = (m) => { if (String(m).startsWith("moono ui:")) errors.push(m); else log(m); };
    try {
        await import("../ui_chain.js?" + Date.now());
        const ui = globalThis.chain_ui;
        ui.init();
        const cc = (n, v) => ui.onMidiMessageInternal([0xB0, n, v]);
        const touch = (k, on) => ui.onMidiMessageInternal([on ? 0x90 : 0x80, k, on ? 127 : 0]);
        for (let page = 0; page < 6; page++) {
            for (let k = 0; k < 8; k++) {
                touch(k, true); ui.tick();
                for (const d of [1, 1, 1, 127, 127, 5, 120]) { cc(71 + k, d); ui.tick(); }
                touch(k, false); ui.tick();
            }
            cc(14, 1); ui.tick();                     /* jog: next page */
        }
        cc(3, 127); ui.tick(); cc(14, 1); ui.tick(); cc(3, 127); ui.tick();   /* presets */
        touch(0, true); cc(14, 1); ui.tick(); touch(0, false); ui.tick();     /* a macro, on MACRO */
        cc(62, 127); ui.tick(); cc(63, 127); ui.tick();
        /* Shift as the Move gives it: only through the shim, never as CC 49 */
        let shiftHeld = 0;
        globalThis.shadow_get_shift_held = () => shiftHeld;
        vals.osc2_tune = "0.000"; ui.init();
        for (let k = 0; k < 10; k++) cc(62, 127);                 /* back to Play, */
        cc(63, 127); cc(63, 127);                                  /* to Osc: knob 6 is 2TUN */
        shiftHeld = 1; cc(76, 1); cc(76, 1); shiftHeld = 0;
        assert.equal(vals.osc2_tune, "0.0200", "Shift + turn: cents");
        delete globalThis.shadow_get_shift_held;
        ui.handleBack();
    } finally {
        console.log = log;
    }
    assert.deepEqual(errors, [], "the screen code threw on the Move's API");
    assert.ok(calls.has("set_pixel") && calls.has("print"), "drew nothing");
});
