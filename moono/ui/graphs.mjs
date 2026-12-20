/*
 * The pictures: the filter, the envelopes, the oscillator wave, the LFO and the drive curve.
 * Drawn the way Schwung's own parameter pages draw theirs (shared/param_pages/viz_draw.mjs), so
 * Moono sits next to them without looking like a different instrument: the area under a curve is
 * a 50% checker, the curve itself a solid 1 px line drawn over it, the zero line dotted, the
 * envelope's corners marked with 2x2 dots, and the filter a clean idealised lowpass rather than
 * a measured response.
 *
 * Every function draws into the box x0..x0+w-1, y0..y0+h-1 with the host's calls on g.
 * ev(key) is a control's engine value (0..1, or an enum's index); focus is the key being turned.
 */
import { lfoHz, LFO_DIVS, lfoDiv, dlyTimes } from "./pages.mjs";

/* (the drawing hand, shared with seque's DFAM pictures: src/lib/dfamgraphs.mjs) */
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const CHECKER = (x, y) => ((x + y) & 1) === 0;

/* the mass between a column curve and its zero line (signed: a trough fills upward to it) */
export function fillMass(g, x0, x1, yAt, baseY) {
    for (let x = x0; x < x1; x++) {
        const a = yAt(x), lo = Math.min(a, baseY), hi = Math.max(a, baseY);
        for (let y = lo; y <= hi; y++) if (CHECKER(x, y)) g.set_pixel(x, y, 1);
    }
}
/* the curve at full resolution: each column draws only the rows it newly reaches */
export function stroke(g, x0, x1, yAt) {
    let py = yAt(x0);
    g.set_pixel(x0, py, 1);
    for (let x = x0 + 1; x < x1; x++) {
        const y = yAt(x);
        if (y === py) g.set_pixel(x, y, 1);
        else g.fill_rect(x, Math.min(y, py + Math.sign(y - py)), 1, Math.abs(y - py), 1);
        py = y;
    }
}
export function dottedH(g, x0, x1, y) { for (let x = x0; x <= x1; x += 2) g.set_pixel(x, y, 1); }
export function dottedV(g, x, y0, y1) { for (let y = y0; y <= y1; y += 2) g.set_pixel(x, y, 1); }
function dot(g, x, y) { g.fill_rect(x, y, 2, 2, 1); }
function line(g, ax, ay, bx, by) { g.draw_line(Math.round(ax), Math.round(ay), Math.round(bx), Math.round(by), 1); }

/* ---- filter: Schwung's idealised lowpass (filterGainAt "lp"), cutoff and resonance in 0..1 -- */
const PASS = 0.62, EDGE = 0.10;
const bump = (u, c, w) => Math.exp(-(((u - c) * w) ** 2));
export function lowpass(u, c, r) {
    const cx = EDGE + c * (1 - 2 * EDGE), dropW = 0.09;   /* 24 dB: steeper than Schwung's 12 */
    const pk = r * (1 - PASS), top = PASS + pk;
    if (u <= cx) return PASS + pk * bump(cx - u, 0, 8);
    const t = (u - cx) / dropW;
    return t >= 1 ? 0 : top * Math.sqrt(1 - t * t);
}
export function drawFilter(g, ev, focus, x0, y0, w, h) {
    const bot = y0 + h - 1, x1 = x0 + w;
    const yOf = (c) => (x) => clamp(Math.round(bot - lowpass((x - x0) / w, c, ev("emphasis")) * (h - 1)), y0, bot);
    const c = ev("cutoff");
    dottedH(g, x0, x1 - 1, bot);
    if (focus === "contour") {                            /* where the envelope opens it to, dotted */
        const sign = ev("f_invert") >= 0.5 ? -1 : 1;     /* inverted: it closes it */
        const to = clamp(c + sign * ev("contour") ** 2 * 9 / 10, 0, 1), yAt = yOf(to);
        for (let x = x0; x < x1; x += 2) { const y = yAt(x); if (y < bot) g.set_pixel(x, y, 1); }
    }
    const yAt = yOf(c);
    fillMass(g, x0, x1, yAt, bot);
    stroke(g, x0, x1, (x) => yAt(x));
}

/* ---- envelopes: Schwung's ADSR geometry (drawFullAdsr), the turned stage drawn bold ------- */
export function drawEnvelope(g, ev, focus, which, x0, y0, w, h) {
    /* the filter contour inverted: drawn upside down, hanging from the top */
    if (which === "f" && ev("f_invert") >= 0.5) g = flipped(g, y0, y0 + h - 1);
    const k = (s) => clamp(ev(`${which}_${s}`), 0, 1);
    const bot = y0 + h - 1, top = y0, x1 = x0 + w, W = w;
    const gateX = x0 + Math.round(W * 88 / 128);
    const peakX = x0 + Math.round(k("attack") * W * 26 / 128);
    let susX = peakX + Math.round(W * 4 / 128) + Math.round(k("decay") * W * 24 / 128);
    if (susX > gateX - 2) susX = gateX - 2;
    const susY = bot - Math.round(k("sustain") * (h - 1));
    const relX = Math.min(x1 - 1, gateX + Math.round(W * 4 / 128) + Math.round(k("release") * W * 33 / 128));
    const pts = [[x0, bot], [peakX, top], [susX, susY], [gateX, susY], [relX, bot]];
    /* the decay bows: gently by itself, a fast drop then a tail when percussive */
    const sh = ev(`${which}_dshape`);
    const bow = 1.4 + (1 - clamp(sh === null || sh === undefined ? 1 : sh, 0, 1)) * 4.6;   /* turned down: percussive */
    /* Loop: while held, attack (from the sustain level) and decay again, and again */
    const looping = ev(`${which}_loop`) >= 0.5 && k("sustain") < 0.98;
    const cyc = Math.max(4, susX - x0), riseW = Math.max(1, peakX - x0);
    const yAt = (x) => {
        if (looping && x > susX && x < gateX) {
            const t = (x - susX) % cyc;
            if (t < riseW) return Math.round(susY + (top - susY) * (t / riseW));
            const u = (t - riseW) / Math.max(1, cyc - riseW);
            return Math.round(susY + (top - susY) * Math.pow(1 - u, bow));
        }
        for (let i = 0; i < pts.length - 1; i++) {
            const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
            if (x < ax || x > bx) continue;
            if (bx === ax) return by;
            const t = (x - ax) / (bx - ax);
            if (i === 1) return Math.round(by + (ay - by) * Math.pow(1 - t, bow));
            return Math.round(ay + (by - ay) * t);
        }
        return bot;
    };
    fillMass(g, x0, x1, yAt, bot);
    dottedH(g, relX, x1 - 1, bot);
    const stage = { attack: 0, decay: 1, dshape: 1, sustain: 2, release: 3 }[focus.slice(2)];
    for (let i = 0; i < 4; i++) {
        const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
        const bold = i === stage && focus.startsWith(which);   /* the stage being turned: bold */
        if ((i === 1 || (i === 2 && looping)) && bx > ax) {     /* the decay's curve (and Loop's cycles) */
            stroke(g, ax, bx + 1, yAt);
            if (bold) { stroke(g, ax + 1, bx + 1, (x) => yAt(x - 1)); stroke(g, ax, bx + 1, (x) => Math.max(top, yAt(x) - 1)); }
            continue;
        }
        line(g, ax, ay, bx, by);
        if (bold) {
            line(g, ax, ay - 1, bx, by - 1);
            line(g, ax + 1, ay, bx + 1, by);
        }
    }
    g.fill_rect(susX, susY + 1, 1, Math.max(0, bot - susY - 1), 0);   /* stage boundaries: gaps */
    g.fill_rect(gateX, susY + 1, 1, Math.max(0, bot - susY - 1), 0);
    dot(g, Math.max(x0, peakX - 1), top);
    dot(g, susX - 1, Math.max(top, susY - 1));
    dot(g, gateX - 1, Math.max(top, susY - 1));
    dot(g, Math.min(x1 - 2, relX - 1), bot - 1);
}

/* g with its rows mirrored inside y0..y1 */
function flipped(g, y0, y1) {
    const f = (y) => y0 + y1 - y;
    return Object.assign(Object.create(g), {
        set_pixel: (x, y, c) => g.set_pixel(x, f(y), c),
        fill_rect: (x, y, w, h, c) => g.fill_rect(x, f(y + h - 1), w, h, c),
        draw_line: (ax, ay, bx, by, c) => g.draw_line(ax, f(ay), bx, f(by), c),
    });
}

/* ---- waves ------------------------------------------------------------------------------ */
function shape(wave, ph, pw = 0.5, cycle = 0) {
    switch (wave) {
    case 0: return 1 - 4 * Math.abs(ph - 0.5);              /* triangle */
    case 1: return 1 - 2 * ph;                              /* saw (down, as the oscillator) */
    case 2: return ph < 0.5 ? 1 : -1;                       /* square */
    case 3: return ph < pw ? 1 : -1;                        /* pulse */
    case 4: return ph < 0.75 ? -1 + 2 * ph / 0.75 : 1 - 2 * (ph - 0.75) / 0.25;   /* shark (dsp SHARK_RISE) */
    case 5: return ph < 0.1 ? 1 : -1;                       /* narrow (dsp NARROW_W) */
    default: {                                              /* S&H: a fixed walk, one step a cycle */
        const n = Math.sin((cycle + 1) * 12.9898) * 43758.5453;
        return (n - Math.floor(n)) * 2 - 1;
    }
    }
}
function waveCell(g, x0, y0, w, h, sample) {
    const mid = y0 + Math.round((h - 1) / 2), amp = (h - 1) / 2;
    const yAt = (x) => clamp(Math.round(mid - sample((x - x0) / w) * amp), y0, y0 + h - 1);
    fillMass(g, x0, x0 + w, yAt, mid);
    stroke(g, x0, x0 + w, yAt);
}
/* Both oscillators side by side, each its wave, two cycles, as tall as its level; never its pitch or SYNC (user 2026-12-18:
 * "confusing and messy"). Osc 2 as Lo: a modulator, dotted. The one being turned is drawn bold. */
export function drawOsc(g, ev, focus, x0, y0, w, h) {
    const gap = 10, cw = Math.floor((w - gap) / 2);
    const cells = [
        { x: x0, wave: Math.round(ev("osc1_wave")), lvl: ev("osc1_lvl"), pw: 0.5 - 0.45 * ev("pw"), on: /^(osc1_|pw$|pitch$)/.test(focus) },
        { x: x0 + cw + gap, wave: Math.round(ev("osc2_wave")), lvl: ev("osc2_lvl"), pw: 0.5 - 0.45 * ev("pw2"), on: /^(osc2_|osc_sync|pw2$)/.test(focus) },
    ];
    const lo = ev("osc2_lo") >= 0.5;
    cells.forEach((c, n) => {
        g.print(c.x - 7, y0 + Math.floor((h - 7) / 2), String(n + 1), 1);
        if (n && lo) {                                           /* Lo: out of the mix, so drawn dotted */
            const mid = y0 + Math.round((h - 1) / 2), amp = (h - 1) / 2 * clamp(c.lvl, 0.2, 1);
            for (let x = c.x; x < c.x + cw; x += 2) g.set_pixel(x, clamp(Math.round(mid - amp * shape(c.wave, (2 * (x - c.x) / cw) % 1, c.pw)), y0, y0 + h - 1), 1);
            return;
        }
        const mid = y0 + Math.round((h - 1) / 2), amp = (h - 1) / 2 * clamp(c.lvl, 0, 1);
        const u = (x) => (x - c.x) / cw;
        const yAt = (x) => clamp(Math.round(mid - amp * shape(c.wave, (2 * u(x)) % 1, c.pw)), y0, y0 + h - 1);
        if (c.lvl <= 0.001) { g.draw_line(c.x, mid, c.x + cw - 1, mid, 1); return; }
        fillMass(g, c.x, c.x + cw, yAt, mid);
        stroke(g, c.x, c.x + cw, yAt);
        if (c.on) stroke(g, c.x, c.x + cw, (x) => Math.min(y0 + h - 1, yAt(x) + 1));
    });
}
/* the LFO over about four cycles, inside its fade (in from nothing, or out to nothing) */
export function drawLfo(g, ev, focus, x0, y0, w, h) {
    const wave = Math.round(ev("lfo_wave"));
    const tempo = ev("lfo_sync") >= 0.5, trig = Math.round(ev("lfo_trig"));
    const hz = tempo ? 2 / LFO_DIVS[lfoDiv(ev("lfo_rate"))] : lfoHz(ev("lfo_rate"));   /* Tempo: as at 120 BPM */
    const fd = (ev("lfo_fade") - 0.5) * 2, ft = 0.05 + fd * fd * 3, fading = Math.abs(fd) > 0.02;
    const span = clamp(Math.max(4 / hz, fading ? ft * 1.4 : 0), 1, 8);   /* seconds shown */
    const cycles = hz * span;
    const depth = focus === "lfo_pitch" ? ev("lfo_pitch") : focus === "lfo_filt" ? ev("lfo_filt") : 1;
    const a = Math.max(0.15, depth);
    /* One / Half: a cycle (or half) from the note, then it rests; Hold: the value it froze at */
    const stopAt = trig === 3 ? 1 : trig === 4 ? 0.5 : Infinity;
    const uni = ev("lfo_pol") >= 0.5;                    /* unipolar: above the line only */
    waveCell(g, x0, y0, w, h, (u) => {
        const t = u * span;
        let c = u * cycles;
        if (trig === 2) c = 0.3;
        else if (c >= stopAt) c = stopAt >= 1 ? 0 : stopAt;
        const env = !fading ? 1 : fd < 0 ? Math.min(1, t / ft) : Math.max(0, 1 - t / ft);
        const v = shape(wave === 3 ? -1 : wave, c % 1, 0.5, Math.floor(c));   /* (LFO 3 is S&H, not the oscillators' pulse) */
        return a * env * (uni ? (v + 1) / 2 : v);
    });
}
/* Key tracking: the cutoff across five octaves of keys, against none (the dotted line) */
export function drawKeys(g, ev, focus, x0, y0, w, h) {
    /* (the pivot C1, the left edge: as set there, higher keys brighter, as a Minimoog's) */
    const k0 = ev("keytrack"), kt = (k0 + k0 * k0 * k0) / 2, mid = y0 + h - 3;
    dottedH(g, x0, x0 + w - 1, mid);
    for (let o = 0; o <= 5; o++) {                          /* the C of each octave, C1..C6 */
        const x = x0 + Math.round(o / 5 * (w - 1));
        g.draw_line(x, y0 + h - 2, x, y0 + h - 1, 1);
    }
    /* 5 octaves of keys move the cutoff k x 5 octaves (k = x + x^3, up to 200%); 200% spans the box */
    const yAt = (x) => clamp(Math.round(mid - kt * ((x - x0) / (w - 1)) * (h - 3)), y0, y0 + h - 1);
    fillMass(g, x0, x0 + w, yAt, mid);
    stroke(g, x0, x0 + w, yAt);
}

/* ---- drive: the input stage's saturation, in against out --------------------------------- */
export function drawDrive(g, ev, focus, x0, y0, w, h) {
    const gain = 1.1 * Math.pow(10, ev("drive") * 24 / 20);
    const side = Math.min(w, h), bx = x0 + Math.floor((w - side) / 2), mid = y0 + Math.round((side - 1) / 2);
    dottedH(g, bx, bx + side - 1, mid);
    dottedV(g, bx + Math.round((side - 1) / 2), y0, y0 + side - 1);
    const yAt = (x) => {
        const u = (x - bx) / (side - 1) * 2 - 1;
        return clamp(Math.round(mid - (side - 1) / 2 * Math.tanh(gain * u) / Math.tanh(gain)), y0, y0 + side - 1);
    };
    fillMass(g, bx, bx + side, yAt, mid);
    stroke(g, bx, bx + side, yAt);
}

/* ---- the delay: the note, then its echoes, left above the line, right below -------------- */
export function drawDelay(g, ev, focus, x0, y0, w, h, spanOf = null) {   /* (the DFAM's: the seconds shown for a time) */
    const { left, right } = dlyTimes(ev);
    const ping = ev("dly_ping") >= 0.5, send = ev("dly_mode") >= 0.5, mix = ev("dly_mix");
    const dry = send ? 1 : Math.cos(mix * Math.PI / 2), wet = send ? mix : Math.sin(mix * Math.PI / 2);
    const fb = Math.min(1, 1.2 * ev("dly_fdbk") * 0.92);         /* what a repeat keeps (its filters: ~0.92) */
    const mid = y0 + Math.round((h - 1) / 2), half = Math.floor((h - 1) / 2) - 1;
    dottedH(g, x0, x0 + w - 1, mid);
    /* the echoes: times along, left (up) and right (down); Ping Pong alternates sides */
    const taps = [];
    if (ping) { let t = 0, a = wet; for (let n = 0; n < 16; n++) { t += n % 2 ? right : left; taps.push([t, a, n % 2 ? 1 : 0, Math.floor(n / 2) + 1]); a *= fb; } }
    else for (const [ch, T] of [[0, left], [1, right]]) { let a = wet; for (let n = 1; n <= 16; n++) { taps.push([n * T, a, ch, n]); a *= fb; } }
    /* Tone: darker, each echo softer and wider the more it repeats; brighter, a crisp line */
    const tc = Math.max(-1, Math.min(1, ev("dly_tone") * 2 - 1)), dark = Math.max(0, -tc, ev("dly_type") >= 0.5 ? 0.8 : 0);   /* (Dub: blurred) */
    const span = spanOf ? spanOf(Math.max(left, right)) : Math.max(left, right) * (ping ? 7 : 6);
    const xOf = (t) => x0 + 2 + Math.round(t / span * (w - 5));
    g.draw_line(x0 + 2, mid - Math.round(dry * half), x0 + 2, mid + Math.round(dry * half), 1);   /* the note */
    for (const [t, a, ch, n] of taps) {
        const x = xOf(t), len = Math.round(a * half);
        if (x > x0 + w - 2 || len < 1) continue;
        const ya = ch ? mid + 1 : mid - len, yb = ch ? mid + len : mid - 1;
        const core = tc > 0.3 ? 0 : 1, blur = Math.round(dark * Math.min(n, 3));   /* solid core, then a soft edge */
        for (let xx = x - blur; xx <= x + core + blur; xx++) for (let y = ya; y <= yb; y++)
            if ((xx >= x && xx <= x + core) || CHECKER(xx, y)) g.set_pixel(xx, y, 1);
    }
}

/* ---- the spring reverb: the spring between its two ends, BIG long, SML half of it; more in, wider coils -------- */
export function drawSpring(g, ev, focus, x0, y0, w, h) {
    const v = clamp(ev("spr_mix"), 0, 1), mid = y0 + Math.round((h - 1) / 2), half = Math.floor((h - 1) / 2);
    const len = ev("spr_type") >= 0.5 ? Math.round(w / 2) : w, a = x0 + Math.round((w - len) / 2), b = a + len - 1;
    for (const x of [a, b]) g.draw_line(x, mid - half, x, mid + half, 1);
    if (v <= 0.0005) { dottedH(g, a + 1, b - 1, mid); return; }
    const amp = 2 + (half - 3) * Math.sqrt(v);
    stroke(g, a + 1, b, (x) => Math.round(mid + amp * Math.sin((x - a) * Math.PI / 4) * Math.min(1, (x - a) / 6, (b - x) / 6)));
}

export function drawGraph(g, kind, ev, focus, x0, y0, w, h) {
    switch (kind) {
    case "filter": return drawFilter(g, ev, focus, x0, y0, w, h);
    case "env-a": return drawEnvelope(g, ev, focus, "a", x0, y0, w, h);
    case "env-f": return drawEnvelope(g, ev, focus, "f", x0, y0, w, h);
    case "osc": return drawOsc(g, ev, focus, x0, y0, w, h);
    case "keys": return drawKeys(g, ev, focus, x0, y0, w, h);
    case "lfo": return drawLfo(g, ev, focus, x0, y0, w, h);
    case "drive": return drawDrive(g, ev, focus, x0, y0, w, h);
    case "spring": return drawSpring(g, ev, focus, x0, y0, w, h);
    case "delay": return drawDelay(g, ev, focus, x0, y0, w, h);
    }
}
