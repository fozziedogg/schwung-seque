/*
 * The knob rings: each knob lit in the colour of what its control acts on (pages.mjs COLORS:
 * Osc 1 blue, Osc 2 magenta, filter orange, amp green, LFO yellow, the rest white), brightness
 * following the value in three steps (dark, dim, full) like Schwung's own grid. A blank knob is
 * off; a macro takes its target's colour. Pure: ui_chain.js sends what changes.
 */
import { PAGES, PARAMS, COLORS, LFO_DIVS, frac, lfoDiv, lfoHz, isOff } from "./pages.mjs";

/* the LFO is slow enough for a ring to follow it: under 6 Hz (Tempo: at 120 BPM) */
function lfoSlow(st) {
    const r = (st.values.lfo_rate ?? 0) / 10;
    const hz = st.values.lfo_sync >= 0.5 ? 2 / LFO_DIVS[lfoDiv(r)] : lfoHz(r);
    return hz < 6;
}

export function knobColors(ctl) {
    const st = ctl.state, out = new Array(8).fill(0);
    for (let k = 0; k < 8; k++) {
        const key = ctl.target(k), prm = key && PARAMS[key];
        if (!prm) continue;
        const ramp = COLORS[prm.color] || COLORS.play, v = st.values[key];
        if (v === null || v === undefined || !isFinite(v)) { out[k] = ramp[0]; continue; }
        /* RATE breathes with the LFO itself (while it can be seen to: under ~6 Hz) */
        if (key === "lfo_rate" && st.lfoValue !== null && st.lfoValue !== undefined && lfoSlow(st)) {
            out[k] = ramp[Math.min(ramp.length - 1, Math.floor((st.lfoValue + 1) / 2 * ramp.length))];
            continue;
        }
        /* FX, as the DFAM's (user): each knob its group's colour, full; dim when that effect is off */
        if (PAGES[st.page] && PAGES[st.page].id === "fx") { out[k] = isOff(prm, v) ? ramp[1] : ramp[ramp.length - 1]; continue; }
        out[k] = ramp[Math.min(ramp.length - 1, Math.floor(frac(prm, v) * ramp.length))];
    }
    return out;
}
