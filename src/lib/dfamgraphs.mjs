/*
 * The DFAM's pictures: what a knob does, drawn while it turns (user 2026-12-18: "those animations we have from moono").
 * Moono's own for the delay, the LFO and drive; the DFAM's for what it has its own way: a filter that's also a high-pass,
 * the pitch falling on a hit, two VCOs with FM and sync, the rows. In Moono's hand
 * (moono/ui/graphs.mjs): a checkered mass, a solid line, dotted for the rest. Each draws into x0 y0 w h.
 * p: the panel (dfamview st.p, 0..1 and enum indices); focus: the knob turning.
 */
import { clamp, fillMass, stroke, dottedH, lowpass, drawDelay, drawSpring, drawLfo, drawDrive } from "./moono_graphs.mjs";

const bip = (x) => 2 * x - 1;
const dotted = (g, x0, x1, yAt, bot) => { for (let x = x0; x < x1; x += 2) { const y = yAt(x); if (y < bot) g.set_pixel(x, y, 1); } };

/* ---- the filter: CUT, RES, MODE; fEG: where a hit throws it, dotted; nMDF: how far it's shaken, dotted each side */
export function drawVcf(g, p, focus, x0, y0, w, h, patched = false) {
    const bot = y0 + h - 1, x1 = x0 + w, hp = p.vcf_mode >= 0.5;
    const yOf = (c) => (x) => { const u = (x - x0) / (w - 1); return clamp(Math.round(bot - (hp ? lowpass(1 - u, 1 - c, p.res) : lowpass(u, c, p.res)) * (h - 1)), y0, bot); };
    dottedH(g, x0, x1 - 1, bot);
    if (focus === "vcf_eg") dotted(g, x0, x1, yOf(clamp(p.cutoff + 0.8 * bip(p.vcf_eg), 0, 1)), bot);   /* (+-8 of the knob's 10 octaves) */
    if (focus === "vcf_mod" && p.vcf_mod > 0.001) {
        const d = 0.6 * (patched ? p.vcf_mod : p.vcf_mod * p.vcf_mod);                                /* (= dfam.c modc, modf) */
        dotted(g, x0, x1, yOf(clamp(p.cutoff - d, 0, 1)), bot); dotted(g, x0, x1, yOf(clamp(p.cutoff + d, 0, 1)), bot);
    }
    const yAt = yOf(p.cutoff);
    fillMass(g, x0, x1, yAt, bot); stroke(g, x0, x1, yAt);
}

/* a decay as the engine's (dfam.c eg_fall): 1 to 0 over u 0..1, hanging by how far under zero it aims */
const fall = (u, below) => (u >= 1 ? 0 : Math.max(0, (1 + below) * Math.pow(below / (1 + below), u) - below));
const footOf = (v, x0, w) => x0 + 8 + Math.round(clamp(v, 0, 1) * (w - 12));        /* the knob's way along: 24 ms .. 24 s */
/* ---- a VCO's EG: its pitch thrown off and falling back on its note (the dotted line), over oDEC; the other VCO's dotted */
export function drawDrop(g, p, focus, x0, y0, w, h) {
    const mid = y0 + Math.round((h - 1) / 2), half = (h - 1) / 2, foot = footOf(p.vco_decay, x0, w), x1 = x0 + w;
    const tall = (amt) => Math.sign(bip(amt)) * Math.pow(Math.abs(bip(amt)), 0.6);   /* (small ones still seen: +2.5 is four octaves) */
    const yOf = (amt) => (x) => clamp(Math.round(mid - tall(amt) * half * fall((x - x0) / (foot - x0), 0.2)), y0, y0 + h - 1);
    dottedH(g, x0, x1 - 1, mid);
    const other = yOf(focus === "vco1_eg" ? p.vco2_eg : p.vco1_eg), yAt = yOf(p[focus]);
    for (let x = x0 + 1; x < x1; x += 3) if (other(x) !== mid) g.set_pixel(x, other(x), 1);
    fillMass(g, x0, x1, yAt, mid); stroke(g, x0, x1, yAt);
}

/* ---- the two VCOs: numbered, each its wave, two cycles, as tall as its level (off: flat); never its frequency, FM or SYNC
 * (user 2026-12-18: "confusing and messy"). FM on: an arrow 1 > 2 */
export function drawVcos(g, p, x0, y0, w, h, gap = 24) {
    const wv = (sq, u) => { const f = (2 * u) % 1; return sq ? (f < 0.5 ? 1 : -1) : 1 - 4 * Math.abs(f - 0.5); };
    const cw = Math.floor((w - gap) / 2), mid = y0 + Math.round((h - 1) / 2);
    const cells = [{ x: x0, lvl: p.vco1_lvl, at: (u) => wv(p.vco1_wave >= 0.5, u) }, { x: x0 + cw + gap, lvl: p.vco2_lvl, at: (u) => wv(p.vco2_wave >= 0.5, u) }];
    const clampY = (y) => clamp(y, y0, y0 + h - 1);
    cells.forEach((c, n) => {
        g.print(c.x - 7, y0 + Math.floor((h - 7) / 2), String(n + 1), 1);
        const amp = (h - 1) / 2 * Math.min(1, c.lvl);
        const yAt = (x) => clampY(Math.round(mid - amp * c.at((x - c.x) / cw)));
        if (c.lvl <= 0.001) { g.draw_line(c.x, mid, c.x + cw - 1, mid, 1); return; }
        fillMass(g, c.x, c.x + cw, yAt, mid); stroke(g, c.x, c.x + cw, yAt);
    });
    if (p.fm > 0.01) {                                                    /* FM: 1 -> 2 */
        const ax = x0 + cw + 2, bx = x0 + cw + gap - 10;                 /* (between the waves, before the 2) */
        g.draw_line(ax, mid, bx, mid, 1); g.draw_line(bx - 2, mid - 2, bx, mid, 1); g.draw_line(bx - 2, mid + 2, bx, mid, 1);
    }
}

/* ---- noise: as tall as its level, new each detent */
export function drawNoise(g, p, focus, x0, y0, w, h) {
    const mid = y0 + Math.round((h - 1) / 2), half = Math.floor((h - 1) / 2), seed = Math.round(p.noise * 997);
    dottedH(g, x0, x0 + w - 1, mid);
    for (let x = 0; x < w; x++) {
        const r = (k) => { const n = Math.sin((x + 1) * 12.9898 + (seed + k) * 78.233) * 43758.5453; return n - Math.floor(n); };
        const a = Math.round(p.noise * half * r(0)), b = Math.round(p.noise * half * r(1));
        if (a + b > 0) g.draw_line(x0 + x, mid - a, x0 + x, mid + b, 1);
    }
}

/* ---- the rows: RNG, the eight pitches as far apart as it puts them; PMOD, which VCO they move */
const rowOf = (pitch) => (pitch.every((v) => Math.abs(v - 0.5) < 0.005) ? [0.4, 0.8, 0.6, 1, 0.5, 0.2, 0.7, 0.3] : pitch);   /* (a flat row shows nothing: an example) */
function stairs(g, pitch, spread, x0, y0, w, h) {
    const mid = y0 + Math.round((h - 1) / 2), cw = Math.floor(w / 8);
    for (let k = 0; k < 8; k++) {
        const y = clamp(Math.round(mid - (pitch[k] - 0.5) * spread * (h - 1)), y0, y0 + h - 1), x = x0 + k * cw;
        for (let i = x; i < x + cw - 1; i++) for (let j = Math.min(y, mid); j <= Math.max(y, mid); j++) if (((i + j) & 1) === 0) g.set_pixel(i, j, 1);
        g.draw_line(x, y, x + cw - 2, y, 1);
    }
}
export function drawRange(g, st, x0, y0, w, h) {
    dottedH(g, x0, x0 + w - 1, y0 + Math.round((h - 1) / 2));
    stairs(g, rowOf(st.pitch), (1 + 9 * st.p.range) / 10, x0, y0, w, h);
}
export function drawPmod(g, st, x0, y0, w, h) {
    const m = Math.round(st.p.seq_pmod), cw = Math.floor((w - 10) / 2), row = rowOf(st.pitch);
    [m === 1, m >= 1].forEach((on, n) => {
        const x = x0 + n * (cw + 10);
        g.print(x - 7, y0 + Math.floor((h - 7) / 2), String(n + 1), 1);
        stairs(g, on ? row : row.map(() => 0.5), 1, x, y0, cw, h);
    });
}

/* ---- the free clock: its steps over two seconds, the first of each eight tall; SWNG, every second one late */
export function drawSteps(g, p, hz, x0, y0, w, h) {
    const bot = y0 + h - 1, sw = 0.5 + 0.25 * p.swing;
    dottedH(g, x0, x0 + w - 1, bot);
    for (let k = 0, last = -1; k < 2000; k++) {
        const x = x0 + Math.round((2 * Math.floor(k / 2) + (k % 2 ? 2 * sw : 0)) / hz / 2 * (w - 1));
        if (x > x0 + w - 1) break;
        if (x === last) continue;
        last = x;
        const t = Math.round((h - 1) * (k % 8 === 0 ? 1 : k % 2 ? 0.4 : 0.65));
        g.draw_line(x, bot - t, x, bot, 1);
    }
}

/* the picture of a knob: drawn (true), or none (its value large, its bar). st: dfamview's state; stepHz: the free clock's */
export function drawKnob(g, st, key, stepHz, x0, y0, w, h) {
    const p = st.p;
    switch (key) {
    case "cutoff": case "res": case "vcf_mode": case "vcf_eg": case "vcf_mod": drawVcf(g, p, key, x0, y0, w, h, st.dest.includes(8)); return true;
    case "vco1_eg": case "vco2_eg": drawDrop(g, p, key, x0, y0, w, h); return true;
    case "vco1_lvl": case "vco1_freq": case "vco1_wave": case "vco2_lvl": case "vco2_freq": case "vco2_wave": case "fm": case "sync":
        drawVcos(g, p, 12, y0, 104, h); return true;
    case "noise": drawNoise(g, p, key, x0, y0, w, h); return true;
    case "range": drawRange(g, st, x0, y0, w, h); return true;
    case "seq_pmod": drawPmod(g, st, x0, y0, w, h); return true;
    case "tempo": case "swing": drawSteps(g, p, stepHz, x0, y0, w, h); return true;
    case "drive": drawDrive(g, () => p.drive * 0.753, key, x0, y0, w, h); return true;          /* (8x at full: 18 of Moono's 24 dB) */
    case "lfo_wave": case "lfo_rate": case "lfo_sync": case "lfo_amt":
        drawLfo(g, (k) => ({ lfo_trig: 0, lfo_fade: 0.5, lfo_pol: 0, lfo_filt: p.lfo_amt })[k] ?? p[k], key === "lfo_amt" ? "lfo_filt" : key, x0, y0, w, h); return true;
    case "fx:spr_mix": case "fx:spr_type": drawSpring(g, (k) => st.fx["fx:" + k] / (k === "spr_mix" ? 10 : 1), key, x0, y0, w, h); return true;
    case "fx:dly_time": case "fx:dly_fdbk": case "fx:dly_tone": case "fx:dly_space": case "fx:dly_mix": case "fx:dly_sync": case "fx:dly_ping": case "fx:dly_mode": case "fx:dly_type":
        drawDelay(g, (k) => { const v = st.fx["fx:" + k]; return /sync|ping|mode|type/.test(k) ? v : /tone|space/.test(k) ? (v + 5) / 10 : v / 10; }, key, x0, y0, w, h,
            (t) => 3.2 * Math.sqrt(t)); return true;          /* (longer: the echoes further apart; Moono's fits them in, so TIME looked still) */
    }
    return false;
}
