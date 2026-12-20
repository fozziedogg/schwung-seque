/*
 * Moono's own screen: the pages, and for every control its 4-letter label, full name, kind, how its
 * value reads, its knob colour and its picture. Pure (no host globals), so the Mac tests check it
 * against the plugin's chain_params. The design: UI_PLAN.md, "Design v2".
 *
 * Values are in the Move's panel units, as the plugin's get_param/set_param speak them:
 *   dial     0..10            (engine 0..1 x 10)
 *   bipolar -5..5             (LFO Fade: engine 0..1, 0.5 centre)
 *   semis  -24..24            (Osc 2 Tune: semitones, cents as the fraction)
 *   enum     option index     (opts below; the plugin also takes the labels)
 */

/* null = a blank knob */
/* (2026-12-14) in the order played: MAIN with BRIT / LEN above the filter (Shift + turn: momentary),
 * then the sound's pages, FILTER (its extras, and filter FM), MISC (how your playing moves it) */
export const PAGES = [
    { id: "play",  name: "Main",  keys: ["macro1", "macro2", "drive", "sub_lvl", "f_decay", "contour", "cutoff", "emphasis"] },   /* (user 2026-12-19: the bottom row where Dromo's VCF has it; SUB, the volume on FX) */
    { id: "env",   name: "Env",   keys: ["a_attack", "a_decay", "a_sustain", "a_release", "f_attack", "f_decay", "f_sustain", "f_release"] },
    { id: "osc",   name: "Osc",   keys: ["osc1_lvl", "pitch", "pw", "sub_lvl", "osc2_lvl", "osc2_tune", "pw2", "noise_lvl"] },   /* (user 2026-12-18: a row an oscillator, the sub and the noise at their ends; Shift: WAV, fine, SYNC) */
    /* what moves the filter: filter FM (its source, the noise's colour), pressure; below, the filter itself, CUT and RES as on MAIN */
    { id: "filter", name: "Filter", keys: ["osc2_ffm", "ffm_src", "ffm_ncol", "press_filt", "keytrack", "filter", "cutoff", "emphasis"] },
    { id: "fx",    name: "FX",    keys: ["dly_time", "dly_fdbk", "dly_tone", "dly_space", "dly_mix", "comp", "spr_mix", "level"] },   /* (user 2026-12-19: no COLR, REL is COMP's Shift, SPRING on 7, the volume on 8 as Dromo's) */
    /* LFO> / MOD>: the LFO and the mod wheel each push a control of your choice (Shift + turn picks it) */
    { id: "mod",   name: "LFO",   keys: ["lfo_wave", "lfo_rate", "lfo_trig", "lfo_fade", "lfo_amt", null, "lfo_pitch", "lfo_filt"] },
    /* how your playing moves the sound: glide, Age, the wheel; below, velocity and the key */
    { id: "misc",  name: "Misc",  keys: ["glide", "age", "mod_amt", null, "vel_filt", "vel_amp", "macro5", "macro7"] },
];
export const MACRO_PAGE = PAGES.findIndex((pg) => pg.id === "misc");   /* (VEL>, KEY>, MOD>: Shift picks their control) */
/* MENU > Settings (jog click, first row): set-and-forget switches; the Shift layers that have one stay too */
export const SETTINGS = ["lfo_pol", "mod_src", "voice", "prio", "legato", "env_reset", "f_reset", "osc_reset", "quality", "noise_pink"];   /* (Filter: on FILTER now) */
export const NMACROS = 8;

/* ---- formatting (the engine's mappings, dsp/moono_dsp.c) ---------------------------------- */
export const knobTime = (v) => 0.0005 * Math.pow(10, v * 4.3);      /* attack: 0.5 ms .. 10 s */
export const decayTime = (v) => 0.005 * Math.pow(10, v * 3.3);      /* decay, release: 5 ms .. 10 s */
/* LFO Sync = Tempo: Rate picks one of these (dsp/params.h LFO_DIVS), beats per cycle */
export const LFO_DIVS = [16, 8, 4, 2, 1, 2 / 3, 0.5, 1 / 3, 0.25, 1 / 6, 0.125];
export const LFO_DIV_NAMES = ["4 bars", "2 bars", "1 bar", "1/2", "1/4", "1/4T", "1/8", "1/8T", "1/16", "1/16T", "1/32"];
export const lfoDiv = (e) => Math.min(LFO_DIVS.length - 1, Math.max(0, Math.floor(e * LFO_DIVS.length)));
const time = (s) => s < 1 ? `${(s * 1000).toFixed(s < 0.01 ? 1 : 0)} ms` : `${s.toFixed(s < 10 ? 2 : 1)} s`;
const pct = (v) => `${Math.round(v * 100)}%`;
const dial = (d) => d.toFixed(1);
const hz = (f) => f < 1000 ? `${f.toFixed(f < 100 ? 1 : 0)} Hz` : `${(f / 1000).toFixed(f < 10000 ? 2 : 1)} kHz`;
const signed = (x, digits, unit) => {
    const t = Math.abs(x).toFixed(digits);
    return `${Number(t) === 0 ? "" : x > 0 ? "+" : "-"}${t}${unit}`;
};
export const cutoffHz = (v) => 20 * Math.pow(2, v * 10);
/* Rate-like controls that pick a division when their Sync is Tempo: [sync key, divisions] */
/* the delay (dsp/moono_delay.c): Time free 35 ms .. 2 s, or synced; Space: the left line against the right */
export const DLY_DIVS = [0.125, 1 / 6, 0.25, 1 / 3, 0.375, 0.5, 2 / 3, 0.75, 1, 4 / 3, 1.5, 2, 8 / 3, 3, 4];
export const DLY_DIV_NAMES = ["1/32", "1/16T", "1/16", "1/8T", "1/16D", "1/8", "1/4T", "1/8D", "1/4", "1/2T", "1/4D", "1/2", "1/1T", "1/2D", "1 bar"];
export const DLY_RATIOS = [0.5, 2 / 3, 0.75, 1, 4 / 3, 1.5, 2];
export const dlyDiv = (e) => Math.min(DLY_DIVS.length - 1, Math.max(0, Math.floor(e * DLY_DIVS.length)));
export const dlySeconds = (e) => 0.035 * Math.pow(2 / 0.035, e);
/* Space synced: smooth, sticking at each ratio (dsp/moono_delay.c moono_delay_space_log2) */
export function dlySpaceLog2(s) {   /* synced: in steps, the ratios only */
    const n = DLY_RATIOS.length, step = 2 / (n - 1);
    return Math.log2(DLY_RATIOS[Math.max(0, Math.min(n - 1, Math.round((s + 1) / step)))]);
}
export const DLY_RATIO_NAMES = ["1/2", "2/3", "3/4", "Even", "4/3", "3/2", "2x"];
/* the two times (seconds) and the feedback's gain, as the engine has them (bpm: Sync's tempo) */
export function dlyTimes(ev, bpm = 120) {
    const synced = ev("dly_sync") >= 0.5;
    const t = synced ? 60 / Math.max(20, bpm) * DLY_DIVS[dlyDiv(ev("dly_time"))] : dlySeconds(ev("dly_time"));
    const s = Math.max(-1, Math.min(1, (ev("dly_space") - 0.5) * 2));
    const ratio = Math.pow(2, synced ? dlySpaceLog2(s) : s);
    return { left: t * ratio, right: t };
}
/* Rate-like controls that pick a division when their Sync is Tempo: [sync key, divisions] */
export const SYNCED = { lfo_rate: ["lfo_sync", LFO_DIVS.length], dly_time: ["dly_sync", DLY_DIVS.length] };
/* free: 0.05 Hz .. 1 kHz, as the DSP's lfo_free_hz: the old curve to 0.72 (presets keep their speed), then into audio rate */
export const lfoHz = (v) => { let o = 9.3014 * v; if (v > 0.72) o += 63.6 * (v - 0.72) ** 2; return 0.05 * 2 ** o; };

/* (digits enough that a fine detent shows, always: user 2026-12-18) */
export const lfoHzText = (v) => { const f = lfoHz(v); return f < 9.995 ? `${f.toFixed(f < 0.2 ? 4 : f < 2 ? 3 : 2)} Hz` : hz(f); };
/* Free, a detent: fine turned slowly (0.5 % of the speed), by its square turned fast (Shift is SYNC's, so no fine turn there) */
export const lfoRateStep = (delta) => delta * Math.abs(delta) * 0.0008;

/*
 * p(key, label, name, kind, fmt, opts, graph, color, offAtZero)
 *   label   Seque's knob label: 4 characters, caps (envelope stages a/f in lower case)
 *   graph   what turning it shows: "filter" | "env-a" | "env-f" | "osc" | "lfo" | "drive" | "keys"
 *   color   its knob ring: what it acts on (COLORS below)
 *   offAtZero  at 0 that route is off: the label is crossed out
 */
const P = {};
function p(key, label, name, kind, fmt, opts, graph, color, offAtZero) {
    P[key] = { key, label, name, kind, fmt, opts: opts || null, graph: graph || null, color, offAtZero: !!offAtZero };
}
const P_WAVE_CELL = (i) => ["TRI", "SAW", "SQR", "PULS", "SHRK", "NARR"][i] || "?";
const WAVES = ["Tri", "Saw", "Square", "Pulse", "Shark", "Narrow"];   /* by the engine's index (dsp/params.h) */
/* the knob's order (dsp/params.h MOONO_WAVE1/2_ORDER): position -> the engine's index; Narrow is Osc 2's */
const WAVE1_ORDER = [1, 2, 3, 0, 4], WAVE2_ORDER = [1, 2, 3, 5, 0, 4];
const LFO_WAVES = ["Tri", "Saw", "Square", "S&H"];
const LFO_TRIGS = ["Free", "Trig", "Hold", "One", "Half"];
const SUB_WAVES = ["Sq -1", "Sine -1", "Tri -1", "Sq -2", "Sine -2", "Tri -2"];
/* Osc 2 Tune, engine 0..1 -> whole semitones and cents */
export function tuneParts(e) {
    const c = Math.round((e - 0.5) * 4800);
    const st = Math.trunc(c / 100);
    return [st, c - st * 100];
}
const sg = (x) => (x > 0 ? "+" : x < 0 ? "-" : "") + Math.abs(x);
const tuneText = (e) => {
    const [st, ct] = tuneParts(e);
    return ct === 0 ? `${sg(st)} st` : st === 0 ? `${sg(ct)} ct` : `${sg(st)} st ${sg(ct)} ct`;
};
export const fadeSeconds = (e) => { const d = (e - 0.5) * 2; return 0.05 + d * d * 3; };
const fadeText = (e) => Math.abs(e - 0.5) <= 0.01 ? "Off" : `${e < 0.5 ? "In" : "Out"} ${time(fadeSeconds(e))}`;
const off = (f) => (v) => v <= 0 ? "Off" : f(v);

p("cutoff",     "CUT",  "Cutoff",          "dial",    (v) => hz(cutoffHz(v)), null, "filter", "filter");
p("emphasis",   "RES",  "Resonance",       "dial",    (v) => dial(v * 10), null, "filter", "filter");
p("contour",    "ENV",  "Env Amount",      "dial",    (v, vals) => v <= 0 ? "Off" : signed((vals && vals.f_invert >= 0.5 ? -1 : 1) * v * v * 9, 1, " oct"), null, "filter", "filter", true);
p("drive",      "DRIV", "Drive",           "dial",    off((v) => signed(v * 24, 1, " dB")), null, "drive", "fx", true);   /* (blue, user 2026-12-18) */
p("glide",      "GLID", "Glide",           "dial",    off((v) => time(0.001 * Math.pow(10, v * 3.3))), null, null, "play", true);
p("osc1_wave",  "1WAV", "Osc 1 Wave",      "enum",    (i) => WAVES[i] || "?", WAVE1_ORDER.map((e) => WAVES[e]), "osc", "osc1");
P.osc1_wave.order = WAVE1_ORDER;
p("osc1_lvl",   "1LVL", "Osc 1 Level",     "dial",    (v) => dial(v * 10), null, "osc", "osc1");
p("pw",         "1PW",  "Osc 1 Width",     "dial",    (v) => `${Math.round((0.5 - 0.45 * v) * 100)}%`, null, "osc", "osc1");
P.osc1_wave.cell = P_WAVE_CELL; P.osc1_wave.showValue = true;   /* (Shift held: which wave) */
p("osc2_wave",  "2WAV", "Osc 2 Wave",      "enum",    (i) => WAVES[i] || "?", WAVE2_ORDER.map((e) => WAVES[e]), "osc", "osc2");
P.osc2_wave.order = WAVE2_ORDER; P.osc2_wave.cell = P_WAVE_CELL; P.osc2_wave.showValue = true;
p("pw2",        "2PW",  "Osc 2 Width",     "dial",    (v) => `${Math.round((0.5 - 0.45 * v) * 100)}%`, null, "osc", "osc2");
p("osc2_lvl",   "2LVL", "Osc 2 Level",     "dial",    (v) => dial(v * 10), null, "osc", "osc2");
/* filter FM, Osc 2's wave moving the cutoff (dsp: amount squared x 4 octaves) */
p("osc2_ffm",   "FFM",  "Osc 2 > Filter",  "dial",    off((v) => `${(v * v * 4).toFixed(2)} oct`), null, "filter", "lfo", true);
/* filter FM's source, and its noise's colour (a one-pole, 20 Hz .. 20 kHz: dark a slow wobble, bright fizz) */
p("ffm_src",    "SRC",  "Filter FM Source", "enum",   (i) => ["Osc 2", "Noise", "Both"][i] || "?", ["Osc 2", "Noise", "Both"], "filter", "lfo");
p("ffm_ncol",   "FCOL", "FM Noise Colour", "dial",    (v) => hz(Math.min(20 * Math.pow(2, v * 10), 20000)), null, "filter", "lfo");
p("osc2_tune",  "2TUN", "Osc 2 Tune",      "semis",   tuneText, null, "osc", "osc2");
/* in a knob's 32 px column: +7ST, or +7+3C with cents */
/* Osc 2 in Lo: 2TUN is its rate, 0.5..8 Hz */
const loHz = (e) => 2 * Math.pow(2, e / 12);
{
    const fmt = P.osc2_tune.fmt;
    P.osc2_tune.fmt = (e, vals) => (vals && vals.osc2_lo >= 0.5 ? `${loHz(e).toFixed(2)} Hz` : fmt(e, vals));
}
P.osc2_tune.cell = (e, vals) => {
    if (vals && vals.osc2_lo >= 0.5) return `${loHz(e).toFixed(1)}HZ`;
    const [st, ct] = tuneParts(e);
    if (!ct) return `${sg(st) || "0"}ST`;
    const t = `${sg(st) || "0"}${ct > 0 ? "+" : "-"}${Math.abs(ct)}C`;
    return t.length <= 5 ? t : `${sg(Math.round(st + ct / 100)) || "0"}~`;   /* 5 characters: 30 px */
};
/* both oscillators' pitch (Osc 2 keeps its interval); VEL> on it: velocity to pitch */
p("pitch",      "TUNE", "Tune",            "semis",   tuneText, null, null, "osc1");
P.pitch.cell = (e) => P.osc2_tune.cell(e, null);
p("sub_lvl",    "SUB",  "Sub Level",       "dial",    off((v) => dial(v * 10)), null, null, "sub", true);
p("sub_wave",   "SWAV", "Sub Wave",        "enum",    (i) => SUB_WAVES[i] || "?", SUB_WAVES, null, "sub");
P.sub_wave.cell = (i) => ["SQ-1", "SIN-1", "TRI-1", "SQ-2", "SIN-2", "TRI-2"][i] || "?"; P.sub_wave.showValue = true;
p("noise_lvl",  "NOIS", "Noise Level",     "dial",    off((v) => dial(v * 10)), null, null, "source", true);
p("noise_pink", "NCOL", "Noise Color",     "enum",    (i) => (i ? "Pink" : "White"), ["White", "Pink"], null, "source");
p("osc_sync",   "SYNC", "Osc Sync",        "enum",    (i) => (i ? "On" : "Off"), ["Off", "On"], "osc", "osc2");
p("osc2_lo",    "LO",   "Osc 2 Lo",        "enum",    (i) => (i ? "On: LFO to filter" : "Off"), ["Off", "On"], "osc", "osc2");
P.osc2_lo.cell = (i) => (i ? "ON" : "OFF");
p("a_attack",   "aATK", "Amp Attack",      "dial",    (v) => time(knobTime(v)), null, "env-a", "amp");
p("a_decay",    "aDEC", "Amp Decay",       "dial",    (v) => time(decayTime(v)), null, "env-a", "amp");
p("a_sustain",  "aSUS", "Amp Sustain",     "dial",    pct, null, "env-a", "amp");
p("a_release",  "aREL", "Amp Release",     "dial",    (v) => time(decayTime(v)), null, "env-a", "amp");
p("f_attack",   "fATK", "Filt Attack",     "dial",    (v) => time(knobTime(v)), null, "env-f", "filter");
p("f_decay",    "fDEC", "Filt Decay",      "dial",    (v) => time(decayTime(v)), null, "env-f", "filter");
p("f_sustain",  "fSUS", "Filt Sustain",    "dial",    pct, null, "env-f", "filter");
p("f_invert",   "fINV", "Filt Env Invert", "enum",    (i) => (i ? "Inverted" : "Normal"), ["Off", "On"], "env-f", "filter");
P.f_invert.cell = (i) => (i ? "INV" : "OFF");
p("f_release",  "fREL", "Filt Release",    "dial",    (v) => time(decayTime(v)), null, "env-f", "filter");
p("lfo_rate",   "RATE", "LFO Rate",        "dial",    (v, vals) => vals && vals.lfo_sync >= 0.5 ? LFO_DIV_NAMES[lfoDiv(v)] : lfoHzText(v), null, "lfo", "lfo");
P.lfo_rate.cell = (v, vals) => vals && vals.lfo_sync >= 0.5 ? LFO_DIV_NAMES[lfoDiv(v)].replace(" BARS", "BAR").replace(" bars", "BAR").replace(" bar", "BAR").toUpperCase() : null;
p("lfo_wave",   "WAVE", "LFO Wave",        "enum",    (i) => LFO_WAVES[i] || "?", LFO_WAVES, "lfo", "lfo");
p("lfo_sync",   "SYNC", "LFO Sync",        "enum",    (i) => i ? "Tempo" : "Time", ["Time", "Tempo"], "lfo", "lfo");
p("lfo_trig",   "TRG",  "LFO Trigger",     "enum",    (i) => LFO_TRIGS[i] || "?", LFO_TRIGS, "lfo", "lfo");
p("lfo_pitch",  "VIB",  "Vibrato",         "dial",    off((v) => `${(v * v * 12).toFixed(2)} st`), null, "lfo", "pitch", true);
p("lfo_filt",   "FILT", "LFO > Filter",    "dial",    off((v) => `${(v * v * 5).toFixed(2)} oct`), null, "lfo", "filter", true);
p("lfo_pol",    "POL",  "LFO Polarity",    "enum",    (i) => (i ? "Unipolar" : "Bipolar"), ["Bipolar", "Unipolar"], "lfo", "lfo");
P.lfo_pol.cell = (i) => (i ? "UNI" : "BI");
p("lfo_fade",   "FADE", "LFO Fade",        "bipolar", fadeText, null, "lfo", "lfo");
/* in a knob's column: -.17S fades in, +1.2S fades out (the knob's own sign) */
P.lfo_fade.cell = (e) => {
    if (Math.abs(e - 0.5) <= 0.01) return "OFF";
    const t = fadeSeconds(e);
    return `${e < 0.5 ? "-" : "+"}${t < 1 ? t.toFixed(2).slice(1) : t.toFixed(1)}S`;
};
/* LFO> and MOD> (as dsp/params.h LFO_DEST_OPTS / MOD_DEST_OPTS): the amount, and Shift + turn its control */
export const LFO_DESTS = ["PW", "Volume", "Osc 2 Tune", "Osc 1 Lvl", "Osc 2 Lvl", "Sub Lvl", "Noise Lvl", "Res", "Drive", "Env Amt", "Tune", "Filter FM", "Delay Time", "Delay Fdbk", "Age", "Delay L:R"];
const LFO_DEST_SHORT = ["PW", "VOL", "2TUN", "1LVL", "2LVL", "SUB", "NOIS", "RES", "DRIV", "ENV", "TUNE", "FFM", "DTIM", "DFBK", "AGE", "DL:R"];
export const MOD_DESTS = ["LFO Amt", "Cutoff", "Vibrato", "LFO>Filt", "LFO Rate", "PW", "Volume", "Res", "Drive", "Env Amt", "Osc 2 Tune", "Noise Lvl", "Filter FM"];
const MOD_DEST_SHORT = ["LFO", "CUT", "VIB", "FILT", "RATE", "PW", "VOL", "RES", "DRIV", "ENV", "2TUN", "NOIS", "FFM"];
const MOD_SRCS = ["Wheel", "Pressure", "Both"];
/* LFO>, MOD>, VEL>, KEY> on a pitch: the amount squared (dsp, plugin), shown as the pitch it moves at full */
export const PITCH_KEYS = ["pitch", "osc2_tune"];
export function pitchAmount(a) {                     /* a: the knob, -5..5 -> "+35 c", "+2.0 st" */
    const st = 48 * (a / 5) * Math.abs(a / 5);
    return Math.abs(st) < 1 ? `${st >= 0 ? "+" : "-"}${Math.round(Math.abs(st) * 100)} c` : signed(st, 1, " st");
}
const amtText = (names, dkey) => (e, vals) => {
    const a = (e - 0.5) * 10;
    if (Math.abs(a) < 0.05) return "Off";
    const name = names[Math.round((vals && vals[dkey]) || 0)] || "?";
    return `${name} ${name === "Tune" || name === "Osc 2 Tune" ? pitchAmount(a) : signed(a, 1, "")}`;
};
p("lfo_amt",    "LFO>", "LFO > Amount",    "bipolar", amtText(LFO_DESTS, "lfo_dest"), null, "lfo", "lfo", true);
P.lfo_amt.cell = (e) => signed((e - 0.5) * 10, 1, "") || "0";
p("lfo_dest",   "LFO>", "LFO > Dest",      "enum",    (i) => LFO_DESTS[i] || "?", LFO_DESTS, "lfo", "lfo");
P.lfo_dest.cell = (i) => LFO_DEST_SHORT[i] || "?";
P.lfo_dest.showValue = true;          /* Shift held: the label is the control it pushes */
p("mod_amt",    "MOD>", "MOD > Amount",    "bipolar", (e, vals) => {
    const t = amtText(MOD_DESTS, "mod_dest")(e, vals);
    return t === "Off" ? t : `${t} (${MOD_SRCS[Math.round((vals && vals.mod_src) || 0)] || "Wheel"})`;
}, null, null, "lfo", true);
P.mod_amt.cell = (e) => signed((e - 0.5) * 10, 1, "") || "0";
p("mod_dest",   "MOD>", "MOD > Dest",      "enum",    (i) => MOD_DESTS[i] || "?", MOD_DESTS, null, "lfo");
P.mod_dest.cell = (i) => MOD_DEST_SHORT[i] || "?";
P.mod_dest.showValue = true;
p("mod_src",    "MSRC", "MOD Source",      "enum",    (i) => MOD_SRCS[i] || "?", MOD_SRCS, null, "lfo");
/* Shift + aDEC / fDEC: the decay's shape, from the capacitor's curve to percussive */
const shapeText = (v) => v >= 0.995 ? "Natural" : v <= 0.005 ? "Percussive" : `${Math.round((1 - v) * 100)}% punch`;   /* down: percussive */
p("a_dshape",   "aSHP", "Amp Decay Shape", "dial",    shapeText, null, "env-a", "amp");
p("f_dshape",   "fSHP", "Filt Decay Shape","dial",    shapeText, null, "env-f", "filter");
p("vel_filt",   "VELF", "Vel > Filter",    "dial",    off(pct), null, null, "vel", true);
p("vel_amp",    "VELA", "Vel > Amp",       "dial",    off(pct), null, null, "vel", true);
p("press_filt", "PRES", "Press > Filt",    "dial",    off((v) => signed(v * v * 6, 1, " oct")), null, null, "filter", true);
p("keytrack",   "KTRK", "Key Tracking",    "dial",    (v) => pct(v + v * v * v), null, "keys", "filter");   /* up to 200% (dsp reach()) */
p("a_loop",     "aLOP", "Amp Loop",        "enum",    (i) => i ? "On" : "Off", ["Off", "On"], "env-a", "amp", true);
p("f_loop",     "fLOP", "Filt Loop",       "enum",    (i) => i ? "On" : "Off", ["Off", "On"], "env-f", "filter", true);
p("prio",       "PRIO", "Note Priority",   "enum",    (i) => ["Last", "Low", "High"][i] || "Last", ["Last", "Low", "High"], null, "play");   /* Mono only */
p("legato",     "LEG",  "Legato",          "enum",    (i) => i ? "On" : "Off", ["Off", "On"], null, "play");
p("env_reset",  "aRST", "Amp Reset",       "enum",    (i) => i ? "On" : "Off", ["Off", "On"], null, "amp", true);
p("f_reset",    "fRST", "Filt Reset",      "enum",    (i) => i ? "On" : "Off", ["Off", "On"], null, "filter", true);
p("osc_reset",  "oRST", "Osc Reset",       "enum",    (i) => i ? "On" : "Off", ["Off", "On"], null, "osc1", true);
p("voice",      "VOIC", "Voice Mode",      "enum",    (i) => ["Mono", "Duo", "Para"][i] || "Mono", ["Mono", "Duo", "Para"], null, "play");
p("age",        "AGE",  "Age",             "dial",    (v) => dial(v * 10), null, null, "play", true);
p("bass_comp",  "BASS", "Bass Comp",       "dial",    (v) => dial(v * 10), null, null, "play");
p("level",      "VOL",  "Volume",          "dial",    (v) => dial(v * 10), null, null, "source");
/* the ladder (plugin.c FILTER_OPTS): Clean = Pair, Grit = Stages; a sound's, saved with it */
p("filter",     "GRIT", "Filter",          "enum",    (i) => i ? "Grit" : "Clean", ["Clean", "Grit"], null, "filter");
p("quality",    "QUAL", "Quality",         "enum",    (i) => i ? "High" : "Normal", ["Normal", "High"], null, "play");

/* the FX page's glue (moono_delay.c mglue_*): one knob, the rest worked out from the sound */
p("comp",       "COMP", "Comp",            "dial",    off(pct), null, null, "play", true);   /* (teal, as REL: not the delay's blue) */
/* COMP's release (user 2026-12-15: "release brought back"): 0 AUTO (it works it out), then 40 ms .. 1.2 s */
p("comp_rel",   "REL",  "Comp Release",    "dial",    (v) => v <= 0.005 ? "Auto" : time(0.04 * Math.pow(30, v)), null, null, "play");

/* the delay */
const dlySynced = (vals) => vals && vals.dly_sync >= 0.5;
p("dly_time",   "TIME", "Delay Time",      "dial",    (v, vals) => dlySynced(vals) ? DLY_DIV_NAMES[dlyDiv(v)] : time(dlySeconds(v)), null, "delay", "fx");
P.dly_time.cell = (v, vals) => dlySynced(vals) ? DLY_DIV_NAMES[dlyDiv(v)].replace(" bar", "BAR").toUpperCase() : null;
p("dly_sync",   "SYNC", "Delay Sync",      "enum",    (i) => i ? "Tempo" : "Time", ["Time", "Tempo"], "delay", "fx");
p("dly_fdbk",   "FDBK", "Delay Feedback",  "dial",    (v) => pct(v), null, "delay", "fx");
/* TONE and L:R read as plain centred knobs: 0 the middle, - and + either side */
const centred = (zero) => (e) => Math.abs(e - 0.5) <= 0.005 ? zero : signed((e - 0.5) * 10, 1, "");
p("dly_tone",   "TONE", "Delay Tone",      "bipolar", centred("0"), null, "delay", "fx");
p("dly_space",  "L:R",  "L:R Ratio",       "bipolar", (v, vals) => vals && vals.dly_sync >= 0.5
    ? DLY_RATIO_NAMES[Math.max(0, Math.min(6, Math.round(v * 6)))] : Math.abs(v - 0.5) <= 0.005 ? "Even" : Math.pow(2, (v - 0.5) * 2).toFixed(2) + "x", null, "delay", "fx");   /* (left over right; free: 0.50x .. 2.00x, user 2026-12-19) */
p("dly_ping",   "PING", "Ping Pong",       "enum",    (i) => i ? "On" : "Off", ["Off", "On"], "delay", "fx");
p("dly_mix",    "MIX",  "Delay Mix",       "dial",    (v, vals) => `${vals && vals.dly_mode >= 0.5 ? "Send " : ""}${pct(v)}`, null, "delay", "fx", true);   /* (the delay one colour, user 2026-12-15) */
p("dly_mode",   "MODE", "Delay Mix Mode",  "enum",    (i) => i ? "Send" : "Blend", ["Blend", "Send"], "delay", "fx");
p("dly_type",   "TYPE", "Delay Type",      "enum",    (i) => i ? "Dub" : "Clean", ["Clean", "Dub"], "delay", "fx");   /* (user 2026-12-19) */
/* the spring reverb (moono_spring.h; user 2026-12-19): how much goes in, and which of its two tanks; orange, not the delay's blue */
export const SPRING_SIZES = ["BIG", "SML"];
p("spr_mix",    "SPRG", "Spring Reverb",   "dial",    (v, vals) => v <= 0.0005 ? "Off" : SPRING_SIZES[vals && vals.spr_type >= 0.5 ? 1 : 0] + " " + (v * 10).toFixed(1), null, "spring", "spring", true);
P.spr_mix.cell = (v, vals) => P.spr_mix.fmt(v, vals).toUpperCase().replace(/ /, "").replace(/\.\d/, "");
p("spr_type",   "SIZE", "Spring Size",     "enum",    (i) => SPRING_SIZES[i] || "BIG", SPRING_SIZES, "spring", "spring");
P.spr_type.cell = (i) => SPRING_SIZES[i] || "BIG"; P.spr_type.showValue = true;   /* (Shift held: which) */

/* what each picture draws from */
export const GRAPH_KEYS = {
    "filter": ["cutoff", "emphasis", "contour", "f_invert"],
    "env-a": ["a_attack", "a_decay", "a_sustain", "a_release", "a_dshape", "a_loop"],
    "env-f": ["f_attack", "f_decay", "f_sustain", "f_release", "f_dshape", "f_invert", "f_loop"],
    "osc": ["osc1_wave", "osc1_lvl", "pw", "osc2_wave", "osc2_lvl", "osc2_tune", "pw2", "osc_sync", "osc2_lo"],
    "lfo": ["lfo_rate", "lfo_wave", "lfo_pitch", "lfo_filt", "lfo_fade", "lfo_sync", "lfo_trig", "lfo_pol", "lfo_amt", "lfo_dest"],
    "drive": ["drive"],
    "keys": ["keytrack"],
    "delay": ["dly_time", "dly_sync", "dly_fdbk", "dly_tone", "dly_space", "dly_ping", "dly_mix", "dly_mode", "dly_type"],
    "spring": ["spr_mix", "spr_type"],
};

/* knob rings, Move palette [dark, dim, full]: brightness follows the value */
/* (user 2026-12-18, the DFAM's too: OSC 1 orange, OSC 2 green, the sub brown, the amp red, the filter lime, FX blue, LFO / FM /
 * macros purple, noise / volume and velocity white, pitch yellow, the rest teal and pink) */
export const COLORS = {
    osc1:   [70, 69, 3],      /* bright orange */
    osc2:   [86, 85, 11],     /* green */
    source: [119, 118, 120],  /* white: noise, the level */
    sub:    [74, 73, 5],      /* brown (#8C5018, the palette's "light yellow") */
    drive:  [116, 115, 26],   /* pink */
    play:   [94, 93, 15],     /* teal: playing controls */
    filter: [82, 81, 9],      /* lime */
    amp:    [68, 67, 2],      /* red, Dromo's VCA's (user 2026-12-19) */
    lfo:    [110, 109, 23],   /* purple: the LFO, FM, MOD> */
    pitch:  [78, 77, 7],      /* yellow */
    vel:    [119, 118, 120],  /* white: velocity (VELF, VELA) */
    key:    [110, 109, 23],   /* purple: the macros (VEL>, KEY>) */
    fx:     [98, 97, 17],     /* blue */
    spring: [70, 69, 3],      /* orange: the spring reverb */
};

export const PARAMS = P;

/* the label is crossed out: an amount at zero, that route off */
/* while Shift is held: the control knob turns instead of key (null: it has no Shift layer) */
export function shiftOf(key) { return (key && SHIFT_KEYS[key]) || null; }
/* BRIT, LEN: Shift + turn moves them for as long as Shift is held (the controller puts them back) */
export function momentary(key) { const m = /^macro([1-8])$/.exec(key || ""); return !!m && +m[1] <= 2; }

export function isOff(prm, v) {
    if (!prm || !prm.offAtZero || v === null || v === undefined) return false;
    return prm.kind === "bipolar" ? Math.abs(v) < 0.005 : v <= 0;   /* a centred knob (a macro): off at centre */
}

/* Shift + one of these knobs turns another control: its second layer */
export const SHIFT_KEYS = {
    contour: "keytrack", drive: "bass_comp", glide: "legato", osc1_lvl: "osc1_wave", osc2_lvl: "osc2_wave", pw: "osc_sync", pw2: "osc2_lo",   /* (not CUT, RES: Shift is their fine tuning) */
    a_decay: "a_dshape", f_attack: "f_invert", f_decay: "f_dshape", sub_lvl: "sub_wave", lfo_rate: "lfo_sync",
    noise_lvl: "voice",
    dly_time: "dly_sync", dly_tone: "dly_type", dly_space: "dly_ping", dly_mix: "dly_mode", spr_mix: "spr_type", comp: "comp_rel",
    a_sustain: "env_reset", f_sustain: "f_reset", a_attack: "osc_reset",
    a_release: "a_loop", f_release: "f_loop",   /* (Loop: user 2026-12-15) */
    lfo_amt: "lfo_dest", mod_amt: "mod_dest",
};

/* Every control on the screen: page order (a Shift layer after its knob), no macros, each once. */
export const ASSIGNABLE = (() => {
    const out = [];
    for (const pg of PAGES) for (const k of pg.keys) {
        if (!k || /^macro\d$/.test(k)) continue;
        if (!out.includes(k)) out.push(k);
        if (k && SHIFT_KEYS[k] && !out.includes(SHIFT_KEYS[k])) out.push(SHIFT_KEYS[k]);
    }
    for (const k of SETTINGS) if (!out.includes(k)) out.push(k);   /* (MENU > Settings) */
    return out;
})();

/* ---- units --------------------------------------------------------------------------------- */
export function range(prm) {
    if (prm.kind === "enum") return [0, prm.opts.length - 1];
    if (prm.kind === "semis") return [-24, 24];
    if (prm.kind === "bipolar") return [-5, 5];
    return [0, 10];
}
/* panel value -> 0..1 of the knob's travel */
export function frac(prm, v) {
    const [lo, hi] = range(prm);
    return Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
}
/* panel value -> engine units (0..1, or the index) for the formatter */
function engine(prm, v) {
    if (prm.kind === "enum") return prm.order ? prm.order[Math.max(0, Math.min(prm.order.length - 1, Math.round(v)))] : Math.round(v);
    if (prm.kind === "bipolar") return v / 10 + 0.5;
    if (prm.kind === "semis") return v / 48 + 0.5;
    return v / 10;
}
/* panel value -> engine units (0..1, or the index) */
export function engineValue(prm, v) { return engine(prm, v); }
/* an enum's engine index -> the knob's position (a wave Osc 1 doesn't offer: Pulse's) */
export function enumPanel(prm, e) {
    if (!prm.order) return Math.round(e);
    const i = prm.order.indexOf(Math.round(e));
    return i >= 0 ? i : 2;
}
/* the touched knob's label: the control's own compact form, if it has one */
export function cellText(prm, v, vals) {
    if (v === null || v === undefined || !isFinite(v)) return "--";
    return prm.cell ? prm.cell(engine(prm, v), engineValues(vals)) : null;
}
/* the other controls' engine values, for a value that reads another (Rate reads Sync) */
function engineValues(vals) {
    if (!vals) return null;
    return new Proxy(vals, { get: (o, k) => (P[k] && o[k] !== undefined && o[k] !== null ? engine(P[k], o[k]) : undefined) });
}
export function valueText(prm, v, vals) {
    if (v === null || v === undefined || !isFinite(v)) return "--";
    return prm.fmt(engine(prm, v), engineValues(vals));
}
/* the string the plugin's set_param takes */
export function wire(prm, v) {
    return prm.kind === "enum" ? String(Math.round(v)) : v.toFixed(4);
}
