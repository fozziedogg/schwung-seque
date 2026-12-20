/*
 * A DFAM track's controls (moono/DFAM_PLAN.md): the track view of a MOONO track whose engine is
 * the DFAM (its voice, its 8-step sequencer and patch bay live in the DSP, Moono's plugin,
 * engine=dfam; its keys "mno:<t>:df_*").
 *
 *   (the layout: user 2026-12-18)
 *   mode 1 / 2 / 3 / 4  the PITCH row on the knobs, the VELOCITY row, FX, SETUP. Holding 1 or 2: momentary, back to
 *                    where it was when let go (the one it's on already: the other row while held)
 *   Shift            fine turns; on the panel and FX a knob's second control, where it has one
 *   rows 4 / 3       the steps, as on the DFAM: pitch on top, velocity under it; the row the knobs are on
 *                    lit (velocity white, as bright as it is loud): tap = jump there and hit it; Mute + pad = out of the sequence
 *   the patch bay    rows 1-2 the sources, each its colour; the step buttons the destinations. Hold a source: its
 *                    destination blinks, the screen the list of them; a step button or the jog = there (its own
 *                    again: pulled). RUN/STOP, the last, only when the source is let go (never by passing over it)
 *                    Delete + a source or a destination: its cable pulled
 *   Left / Right     back / ADVANCE;  Shift + Play: stopped and silent, its repeats too; again: running
 *   Capture          TEMP: the sound kept as it is, anything turned after it put back by pressing it again
 *                    (held: put back when let go)
 *   jog click        the presets (jog, click loads; + NEW saves, Shift + click on one of yours saves over it; Back leaves)
 *   Sample           the panel: VCO, VCF/ENV (jog: the other page)
 *
 * The screen is Moono's (moono/ui/screen.mjs): the page's badge top left, a picture, a rule and the
 * knobs' 4-letter names under it (touched: its value; off: struck through); turning a knob, the
 * overlay: its name, the value large, a bar (a choice: its options).
 *
 * No state of its own but a cache of what the DSP holds (read once a track, then written through).
 * io: { get(t, key) -> string|null, set(t, key, value), now() }.
 */
import { newPresetName, namedState } from "./dfampresets.mjs";
import { C_OFF, C_WHITE, C_LIGHTGREY, C_DARKGREY } from "./hw.mjs";
import { SCALES } from "./scales.mjs";
import { drawKnob, drawVcos, drawVcf } from "./dfamgraphs.mjs";
import { lfoHzText, lfoRateStep, PARAMS as MOONO, SPRING_SIZES } from "./moono_pages.mjs";

/* the colours (user 2026-12-18, Moono's too): OSC 1 orange, OSC 2 green, the amp red, the filter lime, FX blue, LFO / FM
 * purple, noise and volume white, velocity white (as bright as it is loud), pitch yellow, the others teal and pink */
export const C_VEL = C_WHITE, C_PITCH = 7, C_TEAL = 15, C_PINK = 26;
/* a colour dimmed: the palette's partner, a grey for white */
export const dimHue = (h) => (h >= 1 && h <= 26 ? 63 + 2 * h : 123);
const VEL_LEVELS = [C_DARKGREY, 119, 123, C_LIGHTGREY, 122, C_WHITE];   /* a rest .. full */
export const velColor = (v) => VEL_LEVELS[v <= 0.001 ? 0 : Math.max(1, Math.min(5, Math.ceil(v * 5 - 0.01)))];

export const DF_KEYS = ["vco_decay", "vco1_eg", "vco1_freq", "vco1_wave", "fm", "vco2_eg", "vco2_freq", "vco2_wave",
    "sync", "seq_pmod", "vco1_lvl", "noise", "vco2_lvl", "cutoff", "res", "vcf_eg", "vcf_decay", "vcf_mod",
    "vcf_mode", "vca_attack", "vca_decay", "volume", "tempo", "clock", "div", "loop", "range", "swing", "drive",
    "lfo_wave", "lfo_rate", "lfo_sync", "lfo_amt"];   /* = dfam.h DF_* */
/* = dfam.c dfam_defaults */
export const DF_DEFAULTS = { vco_decay: 0.35, vco1_eg: 0.68, vco1_freq: 0.5487, vco1_wave: 0, fm: 0, vco2_eg: 0.5, vco2_freq: 0.6367,
    vco2_wave: 1, sync: 0, seq_pmod: 1, vco1_lvl: 0.8, noise: 0, vco2_lvl: 0, cutoff: 0.575, res: 0, vcf_eg: 0.7, vcf_decay: 0.35,
    vcf_mod: 0, vcf_mode: 0, vca_attack: 0, vca_decay: 0.4, volume: 0.95, tempo: 0.5, clock: 0, div: 2, loop: 1, range: 5 / 9, swing: 0, drive: 0,
    lfo_wave: 0, lfo_rate: 0.5, lfo_sync: 0, lfo_amt: 0.5 };
/* the outputs (dfam.h DFO_*) and inputs (DFI_*), as the panel names them */
export const DF_OUTS = ["VCA", "VCA EG", "VCF EG", "VCO EG", "VCO 1", "VCO 2", "TRIGGER", "VELOCITY", "PITCH", "LFO"];
export const DF_INS = ["TRIGGER", "VCA CV", "VELOCITY", "VCA DECAY", "EXT AUDIO", "VCF DECAY", "NOISE LEVEL", "VCO DECAY",
    "NOISE MOD VCF", "VCO 1 CV", "1>2 FM AMT", "VCO 2 CV", "TEMPO", "RUN/STOP", "ADV/CLOCK", "DRIVE", "DELAY SEND"];
export const DF_OUTS_SHORT = ["VCA", "VCA EG", "VCF EG", "VCO EG", "VCO1", "VCO2", "TRIG", "VEL", "PITCH", "LFO"];
const NOUT = DF_OUTS.length;
export const DF_INS_SHORT = ["TRIG", "VCA CV", "VEL", "VCA DEC", "EXT", "VCF DEC", "NOISE", "VCO DEC", "nMDf",
    "VCO1 CV", "FM AMT", "VCO2 CV", "TEMPO", "RUN", "ADV", "DRIVE", "SEND"];
const I_VEL = 2, I_RUN = 13, I_DLY = 16;
const I_DRV = DF_INS.indexOf("DRIVE");
/* a cable that changes nothing: an output into the input it already feeds (TRIGGER -> TRIGGER, VELOCITY -> VELOCITY) */
export function pointless(o, i) { return (o === 6 && i === 0) || (o === 7 && i === 2); }
/* the destinations on the step buttons, in the signal's order (user 2026-12-18): 1-8 the sound (VCO 1 CV, VCO 2 CV, FM,
 * VCO DEC, NOISE, EXT, VCF MOD, VCF DEC), 9-12 the amp and after it (VCA CV, VCA DEC, DRIVE, DELAY SEND), 13-16 the
 * sequencer (TEMPO, ADV, TRIGGER, RUN/STOP, last: out of the way). 17 inputs, 16 buttons: VELOCITY by the jog alone */
const STEP_IN = [9, 11, 10, 7, 6, 4, 8, 5, 1, 3, 15, 16, 12, 14, 0, I_RUN];
const DEST_ORDER = STEP_IN.flatMap((i) => (i === 3 ? [3, I_VEL] : [i]));
/* the inputs an output can go to, in the jog's order: none (-1), then as the pads read (row 2, then row 1) */
export function destinations(o) { return [-1, ...DEST_ORDER.filter((i) => !pointless(o, i))]; }
/* the sources on pads rows 1-2. Row 2: VCO 1, VCO EG, VCA EG, VCF EG, LFO, PITCH, VEL, TRIG; row 1: VCO 2 under VCO 1, VCA under VCA EG */
const OUT_PAD = [2, 10, 11, 9, 8, 0, 15, 14, 13, 12];  /* each source's pad, in DF_OUTS' order */
export function setupOutput(pad) { return OUT_PAD.indexOf(pad); }
export function outputPad(o) { return OUT_PAD[o]; }
/* the destinations on the step buttons 1-16 (STEP_IN, below) */
export function stepInput(b) { return b >= 0 && b < 16 ? STEP_IN[b] : -1; }
export function inputStep(i) { return STEP_IN.indexOf(i); }
/* each source its own colour (VELOCITY an off-white: white is a source held). The knobs take the colour of what they belong to */
export const H_FX = 17;
const H_VCO1 = 3, H_VCO2 = 11, H_AMP = 1, H_VCF = 9, H_MOD = 23, H_SPRING = 3;   /* (the springs orange, not the delay's blue: user 2026-12-19) */
const H_VCA_EG = 2;                                    /* (the VCA EG pad's red; its knobs' too) */
export const SRC_HUES = [H_AMP, H_VCA_EG, H_VCF, C_TEAL, H_VCO1, H_VCO2, C_PINK, 122, C_PITCH, H_MOD];
const KNOB_HUE = {
    vco1_freq: H_VCO1, vco1_wave: H_VCO1, vco1_eg: H_VCO1, vco1_lvl: H_VCO1,
    vco2_freq: H_VCO2, vco2_wave: H_VCO2, vco2_eg: H_VCO2, vco2_lvl: H_VCO2, fm: H_MOD, sync: H_MOD,
    vco_decay: H_VCO1, noise: C_WHITE, volume: C_WHITE,
    cutoff: H_VCF, res: H_VCF, vcf_mod: C_WHITE, vcf_mode: H_VCF, vcf_eg: H_VCF, vcf_decay: H_VCF,
    vca_attack: H_VCA_EG, vca_decay: H_VCA_EG, drive: C_PINK,
    lfo_wave: H_MOD, lfo_rate: H_MOD, lfo_sync: H_MOD, lfo_amt: H_MOD,
    seq_pmod: C_PITCH, range: C_PITCH, tempo: C_TEAL, clock: C_TEAL, div: C_TEAL, loop: C_TEAL, swing: C_TEAL,
};
/* a knob's ring: its group's colour, dim when it's off */
export function knobHue(key, off) {
    const h = key && key.startsWith("fx:spr_") ? H_SPRING : key && key.startsWith("fx:") ? H_FX : KNOB_HUE[key];
    return h === undefined ? 0 : off ? dimHue(h) : h;
}

export const DIV_NAMES = ["1/4", "1/8", "1/16", "1/32", "1/8T", "1/16T", "1/32T"];   /* = dfam.c DIVS */
export const LOOP_NAMES = ["1 BEAT", "2 BEATS", "1 BAR", "2 BARS"];                  /* = dfam.c LOOPS: 1 2 4 8 beats */
/* (= Moono's, moono/ui/pages.mjs: the LFO's and the delay's times) */
const LFO_DIV_NAMES = ["4 BARS", "2 BARS", "1 BAR", "1/2", "1/4", "1/4T", "1/8", "1/8T", "1/16", "1/16T", "1/32"];
const DLY_DIV_NAMES = ["1/32", "1/16T", "1/16", "1/8T", "1/16D", "1/8", "1/4T", "1/8D", "1/4", "1/2T", "1/4D", "1/2", "1/1T", "1/2D", "1 BAR"];
const DLY_DIVS = [0.125, 1 / 6, 0.25, 1 / 3, 0.375, 0.5, 2 / 3, 0.75, 1, 4 / 3, 1.5, 2, 8 / 3, 3, 4];   /* beats */
const pick = (list, x) => list[Math.max(0, Math.min(list.length - 1, Math.floor(x * list.length)))];
export const lfoHz = (v) => 0.05 * Math.pow(2, 9.3014 * v + (v > 0.72 ? 63.6 * (v - 0.72) ** 2 : 0));
/* the delay's time, v 0..1: synced its division (with its length, the tempo known), else ms */
export function delayText(v, synced, bpm) {
    if (!synced) return Math.round(35 * Math.pow(2000 / 35, v)) + " ms";
    return pick(DLY_DIV_NAMES, v) + (bpm ? " " + Math.round(60000 / bpm * pick(DLY_DIVS, v)) + " ms" : "");
}
const NOTE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

const fix = (v, d) => (Math.round(v * 10 ** d) / 10 ** d).toFixed(d);
const secs = (s) => (s < 1 ? Math.round(s * 1000) + " ms" : fix(s, 2) + " s");
export const decayS = (x) => 0.0243 * Math.pow(2, 9.9658 * Math.max(0, Math.min(1, x)));   /* = dfam.c decay_s: to silence, 24 ms .. 24 s */
export const decayVcoS = (x) => Math.hypot(decayS(x), 0.045);            /* = decay_vco_s: 51 ms at the bottom */
export const freeRate = (v) => 0.7 * Math.pow(2, 9.9658 * v);             /* Free: steps a second, 0.7 .. 700 (the DFAM's) */
export const rangeOct = (v) => 1 + 9 * v;   /* the step pitches' spread, centred on the VCO's (the DFAM's -5 .. +5 V) */
const hz = (h) => (h >= 1000 ? fix(h / 1000, 1) + " kHz" : Math.round(h) + " Hz");
/* a frequency's note, when it's on one (within 5 cents), else null */
export function noteOf(h) {
    const m = 69 + 12 * Math.log2(h / 440), n = Math.round(m);
    return Math.abs(m - n) <= 0.05 ? noteName(n) : null;
}
/* Hz, and the note in brackets when it lands on one: "440 Hz (A4)" */
export function hzNote(h) { const n = noteOf(h); return hz(h) + (n ? " (" + n + ")" : ""); }
/* VCO FREQUENCY = dfam.c: 10 octaves, ~4.4 Hz .. 4.5 kHz (57 Hz at 10:45, measured: user 2026-12-18) */
export const VCO_LO = 2.133, VCO_SPAN = 10;
export const vcoHz = (v) => Math.pow(2, VCO_LO + VCO_SPAN * v);
const midiOf = (h) => 69 + 12 * Math.log2(h / 440);
/* the next note of the scale from m (a MIDI note, maybe between notes) that way: steps = the scale's pitch classes */
export function scaleStep(m, dir, root, steps) {
    let n = dir > 0 ? Math.floor(m + 0.05) + 1 : Math.ceil(m - 0.05) - 1;
    for (let i = 0; i < 12 && !steps.includes((((n - root) % 12) + 12) % 12); i++) n += dir;
    return n;
}
const noteFreq = (n) => Math.max(0, Math.min(1, (Math.log2(440) + (n - 69) / 12 - VCO_LO) / VCO_SPAN));
/* the free clock as BPM, a step being a 1/16 */
export const freeBpm = (v) => freeRate(v) * 15;
export const tempoOfBpm = (bpm) => Math.max(0, Math.min(1, Math.log2(bpm / 15 / 0.7) / 9.9658));
const bipText = (v) => { const x = (v - 0.5) * 10; return Math.abs(x) < 0.05 ? "0" : (x > 0 ? "+" : "") + fix(x, 1); };
const dialText = (v) => fix(v * 10, 1);

/* every knob: tag (4 letters, the knob's name under the rule), name (the overlay's), kind dial (0..1) /
 * bip (0..1, 0.5 = none) / enum (opts); fx: Moono's own key (its panel units: dial 0..10, bip -5..5) */
const K = {
    vco_decay: { tag: "oDEC", name: "VCO Decay", kind: "dial", show: (v) => secs(decayVcoS(v)) },
    vco1_eg: { tag: "1EG", name: "VCO 1 EG Amount", kind: "bip", show: bipText },
    vco2_eg: { tag: "2EG", name: "VCO 2 EG Amount", kind: "bip", show: bipText },
    vco1_freq: { tag: "1FRQ", name: "VCO 1 Frequency", kind: "dial", show: (v) => hzNote(vcoHz(v)), cellf: (v) => noteOf(vcoHz(v)) },
    vco2_freq: { tag: "2FRQ", name: "VCO 2 Frequency", kind: "dial", show: (v) => hzNote(vcoHz(v)), cellf: (v) => noteOf(vcoHz(v)) },
    vco1_wave: { tag: "1WAV", name: "VCO 1 Wave", kind: "enum", opts: ["Tri", "Square"], cell: ["TRI", "SQR"], says: 1 },
    vco2_wave: { tag: "2WAV", name: "VCO 2 Wave", kind: "enum", opts: ["Tri", "Square"], cell: ["TRI", "SQR"], says: 1 },
    fm: { tag: "FM", name: "1>2 FM Amount", kind: "dial", show: dialText },
    sync: { tag: "SYNC", name: "Hard Sync", kind: "enum", opts: ["Off", "On"] },
    seq_pmod: { tag: "PMOD", name: "Seq Pitch Mod", kind: "enum", opts: ["Off", "VCO 1+2", "VCO 2"] },
    vco1_lvl: { tag: "1LVL", name: "VCO 1 Level", kind: "dial", show: dialText },
    noise: { tag: "NOIS", name: "Noise Level", kind: "dial", show: dialText },   /* (EXT patched: "Ext Level", the overlay) */
    vco2_lvl: { tag: "2LVL", name: "VCO 2 Level", kind: "dial", show: dialText },
    cutoff: { tag: "CUT", name: "Cutoff", kind: "dial", show: (v) => hz(23.78 * Math.pow(2, 10 * v)) },
    res: { tag: "RES", name: "Resonance", kind: "dial", show: dialText },
    vcf_eg: { tag: "fEG", name: "VCF EG Amount", kind: "bip", show: bipText },
    vcf_decay: { tag: "fDEC", name: "VCF Decay", kind: "dial", show: (v) => secs(decayS(v)) },
    vcf_mod: { tag: "nMDf", name: "Noise Mod VCF", kind: "dial", show: dialText },   /* (its noise, or what's patched in: user 2026-12-17) */
    vcf_mode: { tag: "MODE", name: "VCF Mode", kind: "enum", opts: ["Low-pass", "High-pass"], cell: ["LP", "HP"], says: 1 },
    vca_attack: { tag: "aATK", name: "VCA Attack", kind: "enum", opts: ["Fast", "Slow"] },
    vca_decay: { tag: "aDEC", name: "VCA Decay", kind: "dial", show: (v) => secs(decayS(v)) },
    volume: { tag: "VOL", name: "Volume", kind: "dial", show: dialText },
    tempo: { tag: "BPM", name: "Tempo (Free)", kind: "dial", show: (v) => fix(freeBpm(v), freeBpm(v) < 100 ? 1 : 0) + " BPM" },
    swing: { tag: "SWNG", name: "Swing (Free)", kind: "dial", show: (v) => (v <= 0.001 ? "SONG'S" : Math.round(50 + 25 * v) + "%") },   /* (down: the song's swing or groove, as Sync: user 2026-12-18) */
    clock: { tag: "CLK", name: "Clock", kind: "enum", opts: ["Sync", "Free", "Locked"], cell: ["SYNC", "FREE", "LOCK"] },
    div: { tag: "DIV", name: "Step (Sync)", kind: "enum", opts: DIV_NAMES },
    loop: { tag: "LOOP", name: "Loop (Locked)", kind: "enum", opts: LOOP_NAMES, cell: ["1BT", "2BT", "1BAR", "2BAR"] },
    range: { tag: "RNG", name: "Pitch Range", kind: "dial", show: (v) => fix(rangeOct(v), 1) + " oct" },
    "fx:dly_time": { tag: "TIME", name: "Delay Time", kind: "dial", fx: 1 },
    "fx:dly_fdbk": { tag: "FDBK", name: "Delay Feedback", kind: "dial", fx: 1 },
    "fx:dly_tone": { tag: "TONE", name: "Delay Tone", kind: "bip", fx: 1 },
    "fx:dly_space": { tag: "L:R", name: "L:R Ratio", kind: "bip", fx: 1 },
    "fx:dly_mix": { tag: "MIX", name: "Delay Mix", kind: "dial", fx: 1 },   /* (MODE on Send: how much goes in, a cable in DELAY SEND over it) */
    drive: { tag: "DRV", name: "Drive", kind: "dial", show: (v) => Math.round(v * 100) + "%" },   /* (ours: after the filter, into a soft ceiling before the VCA) */
    lfo_wave: { tag: "LFO", name: "LFO Wave", kind: "enum", opts: ["Tri", "Saw", "Square", "S&H"], cell: ["TRI", "SAW", "SQR", "S&H"] },
    lfo_rate: { tag: "RATE", name: "LFO Rate", kind: "dial", show: (v, st) => (st && st.p.lfo_sync >= 0.5 ? pick(LFO_DIV_NAMES, v) : lfoHzText(v)) },
    lfo_sync: { tag: "SYNC", name: "LFO Sync", kind: "enum", opts: ["Free", "Sync"], cell: ["FREE", "SYNC"], says: 1 },
    lfo_amt: { tag: "LAMT", name: "LFO Amount", kind: "dial", show: dialText },
    "fx:dly_sync": { tag: "SYNC", name: "Delay Sync", kind: "enum", opts: ["Time", "Tempo"], fx: 1 },
    "fx:dly_ping": { tag: "PING", name: "Ping Pong", kind: "enum", opts: ["Off", "On"], fx: 1 },
    "fx:dly_mode": { tag: "MODE", name: "Delay Mix Mode", kind: "enum", opts: ["Blend", "Send"], cell: ["BLND", "SEND"], says: 1, fx: 1 },   /* (as Moono's: user 2026-12-18) */
    "fx:dly_type": { tag: "TYPE", name: "Delay Type", kind: "enum", opts: ["Clean", "Dub"], cell: ["CLEAN", "DUB"], says: 1, fx: 1 },   /* (user 2026-12-19) */
    "fx:spr_mix": { tag: "SPRG", name: "Spring Reverb", kind: "dial", fx: 1 },   /* (as Moono's; user 2026-12-19) */
    "fx:spr_type": { tag: "SIZE", name: "Spring Size", kind: "enum", opts: SPRING_SIZES, cell: SPRING_SIZES, says: 1, fx: 1 },
};
export function knobInfo(key) { return K[key] || null; }
/* a knob's value as text (the overlay), and squeezed for its cell; st: the state (what another control makes of it), bpm */
export function valueText(key, v, st, bpm) {
    const k = K[key];
    if (!k) return "";
    if (k.kind === "enum") return k.opts[Math.max(0, Math.min(k.opts.length - 1, Math.round(v)))];
    if (key === "fx:dly_time") return delayText(v / 10, !!st && st.fx["fx:dly_sync"] >= 0.5, bpm);
    if (key === "fx:dly_space") return MOONO.dly_space.fmt((v + 5) / 10, { dly_sync: st ? st.fx["fx:dly_sync"] : 0 });   /* (the ratio, as Moono's) */
    if (key === "fx:spr_mix") return MOONO.spr_mix.fmt(v / 10, { spr_type: st ? st.fx["fx:spr_type"] : 0 });   /* (BIG 4.0) */
    if (k.fx) return k.kind === "bip" ? (Math.abs(v) < 0.05 ? "0" : (v > 0 ? "+" : "") + fix(v, 1)) : fix(v, 1);
    return k.show(v, st);
}
export function cellText(key, v, st) {
    const k = K[key];
    if (k && k.kind === "enum" && k.cell) return k.cell[Math.max(0, Math.min(k.cell.length - 1, Math.round(v)))];
    if (k && k.cellf && k.cellf(v)) return k.cellf(v);                 /* (a VCO on a note: the note) */
    let t = valueText(key, v, st).toUpperCase().replace(/ /g, "").replace(/KHZ$/, "K").replace(/HZ$/, "");
    if (t.length > 5) t = t.replace(/[A-Z/]+$/, "");
    if (t.length > 5) t = t.replace(/\.\d+/, "");
    return t;
}
/* off: nothing comes through (struck through under the rule): a level or amount at 0, an EG amount
 * at its centre, a switch off */
export function isOff(key, v) {
    const k = K[key];
    if (!k) return false;
    if (["fm", "noise", "vco1_lvl", "vco2_lvl", "vcf_mod", "res", "volume", "lfo_amt", "drive"].includes(key)) return v <= 0.001;
    if (["vco1_eg", "vco2_eg", "vcf_eg"].includes(key)) return Math.abs(v - 0.5) < 0.005;
    if (key === "sync" || key === "seq_pmod") return Math.round(v) === 0;
    if (key === "swing") return v <= 0.001;
    if (["fx:dly_mix", "fx:dly_fdbk", "fx:spr_mix"].includes(key)) return v <= 0.01;
    return false;
}
/* where a knob sits along its bar, 0..1 */
export function frac(key, v) {
    const k = K[key];
    if (!k) return 0;
    if (k.fx) return k.kind === "bip" ? (v + 5) / 10 : v / 10;
    if (k.kind === "enum") return k.opts.length > 1 ? Math.round(v) / (k.opts.length - 1) : 0;
    return v;
}

/* the panel (Sample; user 2026-12-18): two pages to play, VCO and VCF/ENV; FX on mode 3, SETUP on mode 4. shift: Shift's
 * control there; none, the knob itself, finer */
export const PANEL = [
    { name: "VCO", keys: ["vco1_lvl", "vco1_freq", "vco1_eg", "fm", "vco2_lvl", "vco2_freq", "vco2_eg", "noise"],
      shift: ["vco1_wave", null, null, "sync", "vco2_wave", null, null, null] },
    { name: "VCF/ENV", keys: ["vco_decay", "vca_decay", "vca_attack", "vcf_mod", "vcf_decay", "vcf_eg", "cutoff", "res"],   /* (user 2026-12-18; DRIVE on FX) */
      shift: [null, null, null, null, null, null, "vcf_mode", null] },
];
export const FX_PAGE = { name: "FX", keys: ["fx:dly_time", "fx:dly_fdbk", "fx:dly_tone", "fx:dly_space", "fx:dly_mix", "fx:spr_mix", "drive", "volume"],   /* (MIX where Moono's is; user 2026-12-19: no SEND knob, the springs in its place) */
    shift: ["fx:dly_sync", null, "fx:dly_type", "fx:dly_ping", "fx:dly_mode", "fx:spr_type", null, null] };
export const SETUP_PAGE = { name: "SETUP", keys: ["seq_pmod", "lfo_wave", "lfo_rate", "lfo_amt", "loop", "div", "clock", "tempo"],
    shift: ["range", null, "lfo_sync", null, null, null, "swing", null] };
export const P_FX = 2, P_SETUP = 3;
const HOLD_MS = 300;                                  /* a mode button, Capture: longer is a hold */
const BLINK_MS = 250;

/* ---- presets: the panel (DF_DEFAULTS where not said), the rows (pitch in volts over the key's 0 V, at
 * octaves over the VCO's pitch, the steps centred on it), mutes, cables [output, input]; the FX Moono's own defaults ---- */
const MANUAL_BASE = { range: 1, clock: 1, swing: 0, drive: 0, volume: 0.5 };
const MANUAL = [
    { name: "Manual: Music Box", knobs: true, p: { vco_decay: 0, seq_pmod: 0, vco1_eg: 0.5, vco1_freq: 0.75, vco1_wave: 0, vco1_lvl: 0.03, noise: 0.05,
        vco2_lvl: 0.8, fm: 1, sync: 0, vco2_eg: 0.5, vco2_freq: 0.86, vco2_wave: 0, tempo: 0.37, vcf_mode: 0, cutoff: 0.58, res: 0, vca_attack: 0,
        vcf_decay: 0.4, vcf_eg: 0.7, vcf_mod: 0, vca_decay: 0.5 },
      pitch: [0.34, 0.58, 0.6, 0.5, 0.61, 0.5, 0.5, 0.43], vel: [0.8, 0.8, 0.8, 0.8, 0.95, 0.95, 0.8, 0.8], cables: [[8, 9]] },
    { name: "Manual: Quick Hats", knobs: true, p: { vco_decay: 0.5, seq_pmod: 0, vco1_eg: 0.69, vco1_freq: 0.21, vco1_wave: 0, vco1_lvl: 0.05, noise: 0.95,
        vco2_lvl: 0.05, fm: 0, sync: 0, vco2_eg: 0.5, vco2_freq: 0.5, vco2_wave: 0, tempo: 0.37, vcf_mode: 1, cutoff: 0.6, res: 0, vca_attack: 0,
        vcf_decay: 0.5, vcf_eg: 0, vcf_mod: 0, vca_decay: 0.5 },
      pitch: [0.34, 0.41, 0.43, 0.36, 0.42, 0.42, 0.65, 0.5], vel: [0.95, 0.5, 0.44, 0.43, 0.95, 0.5, 0.65, 0.5], cables: [[8, 3]] },
    { name: "Manual: FM Toys", knobs: true, p: { vco_decay: 0, seq_pmod: 1, vco1_eg: 0.5, vco1_freq: 0.5, vco1_wave: 0, vco1_lvl: 0.05, noise: 0.05,
        vco2_lvl: 0.05, fm: 0, sync: 0, vco2_eg: 0.5, vco2_freq: 0.865, vco2_wave: 1, tempo: 0.28, vcf_mode: 0, cutoff: 0.3, res: 1, vca_attack: 0,
        vcf_decay: 0, vcf_eg: 1, vcf_mod: 1, vca_decay: 0.5 },
      pitch: [0.2, 0.36, 0.4, 0.37, 0.45, 0.45, 0.5, 0.5], vel: [0.95, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95], cables: [[5, 8]] },
    { name: "Manual: Sequenced Bass", knobs: true, p: { vco_decay: 0, seq_pmod: 1, vco1_eg: 0.5, vco1_freq: 0.37, vco1_wave: 1, vco1_lvl: 0.65, noise: 0.05,
        vco2_lvl: 0.65, fm: 0, sync: 0, vco2_eg: 0.5, vco2_freq: 0.37, vco2_wave: 1, tempo: 0.33, vcf_mode: 0, cutoff: 0.4, res: 0.3, vca_attack: 1,
        vcf_decay: 0.37, vcf_eg: 0.7, vcf_mod: 0, vca_decay: 0.6 },
      pitch: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5], vel: [0.95, 0.8, 0.95, 0.8, 0.95, 0.8, 0.95, 0.8] },
    { name: "Manual: Kick/Snare/FM Osc 2", knobs: true, p: { vco_decay: 0.25, seq_pmod: 2, vco1_eg: 0.8, vco1_freq: 0.36, vco1_wave: 0, vco1_lvl: 0.95, noise: 0.05,
        vco2_lvl: 0.5, fm: 0.5, sync: 1, vco2_eg: 0.57, vco2_freq: 0.72, vco2_wave: 0, tempo: 0.31, vcf_mode: 0, cutoff: 0.56, res: 0, vca_attack: 0,
        vcf_decay: 0.3, vcf_eg: 1, vcf_mod: 0, vca_decay: 0.6 },
      pitch: [0.5, 0.95, 0.04, 0.5, 0.5, 0.5, 0.95, 0.5], vel: [0.65, 0.5, 0.95, 0.95, 0.4, 0.6, 0.8, 0.95], cables: [[8, 6]] },
    { name: "Manual: Filter as an Oscillator", knobs: true, p: { vco_decay: 0, seq_pmod: 0, vco1_eg: 0.5, vco1_freq: 0, vco1_wave: 0, vco1_lvl: 0.05, noise: 0.95,
        vco2_lvl: 0.05, fm: 0.5, sync: 1, vco2_eg: 0.5, vco2_freq: 0.725, vco2_wave: 0, tempo: 0.29, vcf_mode: 0, cutoff: 0.3, res: 1, vca_attack: 0,
        vcf_decay: 0.1, vcf_eg: 0.6, vcf_mod: 1, vca_decay: 1 },
      pitch: [0.39, 0.5, 0.57, 0.5, 0.45, 0.56, 0.5, 0.56], vel: [0.95, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95], cables: [[8, 8]] },
    /* (its VCOs as recorded, not as drawn: the toms land on 70 Hz, VCO 2 hits them again every 83 ms; user 2026-12-19) */
    { name: "Manual: Insane Toms", knobs: true, p: { vco_decay: 0.31, seq_pmod: 0, vco1_eg: 0.64, vco1_freq: 0.395, vco1_wave: 0, vco1_lvl: 0.95, noise: 0.35,
        vco2_lvl: 0.05, fm: 0, sync: 0, vco2_eg: 0.57, vco2_freq: 0.066, vco2_wave: 1, tempo: 0.24, vcf_mode: 0, cutoff: 0.4, res: 0, vca_attack: 0,
        vcf_decay: 0.5, vcf_eg: 0.8, vcf_mod: 0.2, vca_decay: 0.5 },
      pitch: [0.8, 0.8, 0.65, 0.74, 0.8, 0.65, 0.8, 0.8], vel: [0.95, 0.95, 0.05, 0.95, 0.95, 0.03, 0.95, 0.95], cables: [[5, 0], [8, 3]] },
    { name: "Manual: Swing Time", knobs: true, p: { vco_decay: 0.3, seq_pmod: 0, vco1_eg: 0.7, vco1_freq: 0.37, vco1_wave: 0, vco1_lvl: 0.95, noise: 0.35,
        vco2_lvl: 0.35, fm: 0, sync: 0, vco2_eg: 0.4, vco2_freq: 0.37, vco2_wave: 0, tempo: 0.24, vcf_mode: 0, cutoff: 0.5, res: 0, vca_attack: 0,
        vcf_decay: 0.53, vcf_eg: 0.7, vcf_mod: 0, vca_decay: 0.7 },
      pitch: [0.5, 0.5, 0.63, 0.63, 0.6, 0.95, 0.95, 0.5], vel: [0.95, 0.95, 0.95, 0.95, 0.95, 0.03, 0.03, 0.95], cables: [[8, 12]] },
    { name: "Manual: Sequencer as an Oscillator", knobs: true, p: { vco_decay: 0.03, seq_pmod: 2, vco1_eg: 0.5, vco1_freq: 0.62, vco1_wave: 1, vco1_lvl: 0.05, noise: 0.95,
        vco2_lvl: 0.05, fm: 0, sync: 0, vco2_eg: 0.5, vco2_freq: 0.62, vco2_wave: 1, tempo: 0.29, vcf_mode: 0, cutoff: 1, res: 0, vca_attack: 1,
        vcf_decay: 0.01, vcf_eg: 0.5, vcf_mod: 0, vca_decay: 0.5 },
      pitch: [0.05, 0.2, 0.5, 0.65, 0.89, 0.71, 0.45, 0.24], vel: [0.95, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95], cables: [[4, 14], [8, 4]] },
    { name: "Manual: Talking Drum", knobs: true, p: { vco_decay: 0, seq_pmod: 2, vco1_eg: 0.7, vco1_freq: 0.29, vco1_wave: 1, vco1_lvl: 0.95, noise: 0.05,
        vco2_lvl: 0.05, fm: 0, sync: 1, vco2_eg: 0.5, vco2_freq: 0.76, vco2_wave: 1, tempo: 0.32, vcf_mode: 0, cutoff: 0.3, res: 0.29, vca_attack: 0,
        vcf_decay: 0.44, vcf_eg: 0.64, vcf_mod: 0.5, vca_decay: 0.45 },
      pitch: [0.65, 0.65, 0.5, 0.57, 0.57, 0.65, 0.5, 0.5], vel: [0.95, 0.65, 0.65, 0.95, 0.65, 0.65, 0.95, 0.65], cables: [[5, 8]] },
];
/* a sheet on the song's clock (div / Locked loop), its own name shorter; what isn't said as the sheet has it */
const sheet = (from, name, p = {}, more = {}) => { const x = MANUAL.find((y) => y.name === "Manual: " + from); return { ...x, name, ...more, p: { clock: 0, ...x.p, ...p } }; };
const SHEETS = [
    sheet("Kick/Snare/FM Osc 2", "Kick/Snare FM", { volume: 0.69 }),
    sheet("Insane Toms", "Insane Toms", { volume: 0.68, div: 1 }),
    sheet("Talking Drum", "Talking Drum", { volume: 0.86 }),
    sheet("Quick Hats", "Quick Hats", { volume: 0.61 }),
    sheet("Swing Time", "Swing Time", { volume: 0.72, clock: 2, loop: 2 }),
    sheet("Sequenced Bass", "Sequenced Bass", { volume: 0.7 }, { pitch: [0.5, 0.5, 0.525, 0.5, 0.5, 0.5417, 0.5, 0.4833] }),   /* (the sheet's row is flat: a line) */
    sheet("Music Box", "Music Box", { volume: 0.69 }),
    sheet("FM Toys", "FM Toys", { volume: 0.42, div: 1 }),
    sheet("Filter as an Oscillator", "Filter Osc", { volume: 0.64, div: 1 }),
    sheet("Sequencer as an Oscillator", "Sequencer Osc", { volume: 0.86 }),
];
const PRESET_LIST = [
    { name: "Init" },
    /* ---- drums of ours. A kick: its VCO on the note it lands on (~50 Hz), the EG dropping onto it over ~0.1 s, the VCA long enough to hear it there */
    { name: "Kick", p: { volume: 0.89, drive: 0.25, vco1_freq: 0.355, vco1_eg: 0.75, vco_decay: 0.2, cutoff: 0.5, vcf_eg: 0.7, vcf_decay: 0.2, vca_decay: 0.38 },
      vel: [1, 0, 0, 0, 1, 0, 0, 0.5] },
    { name: "Deep Kick", p: { volume: 1, vco1_freq: 0.335, vco1_eg: 0.68, vco_decay: 0.22, cutoff: 0.4, vcf_eg: 0.65, vcf_decay: 0.25, vca_decay: 0.6 },
      vel: [1, 0, 0, 0, 0, 0, 0.8, 0] },
    { name: "Rumble", p: { volume: 0.94, drive: 0.1, vco1_freq: 0.345, vco1_eg: 0.72, vco_decay: 0.22, noise: 0.1, cutoff: 0.4, res: 0.1, vcf_eg: 0.65, vcf_decay: 0.25,
        vcf_mod: 0.25, vca_decay: 0.42 }, vel: [1, 0, 0.3, 0.35, 1, 0, 0.3, 0.4], fx: { dly_sync: 1, dly_time: 0.17, dly_fdbk: 0.45, dly_tone: 0.2, dly_mix: 0.4 } },
    { name: "Snare Throw", p: { volume: 0.82, vco1_freq: 0.535, vco2_freq: 0.622, vco1_lvl: 0.6, vco2_lvl: 0.45, vco2_wave: 0, vco1_eg: 0.6, vco2_eg: 0.6, vco_decay: 0.1,
        noise: 0.85, cutoff: 0.72, vcf_eg: 0.62, vcf_decay: 0.25, vca_decay: 0.32 }, vel: [0, 0, 0.12, 0, 1, 0, 0, 0.2], cables: [[7, 16]],
      fx: { dly_sync: 1, dly_time: 0.5, dly_fdbk: 0.5, dly_tone: 0.4, dly_mix: 0.5, dly_ping: 1 } },
    { name: "Metal Hats", p: { volume: 0.96, drive: 0.13, vco1_wave: 1, vco1_freq: 0.69, vco2_freq: 0.835, vco1_lvl: 0.15, vco2_lvl: 0.8, fm: 0.8, noise: 0.45, vco1_eg: 0.5, seq_pmod: 0,
        vcf_mode: 1, cutoff: 0.8, vcf_eg: 0.5, vca_decay: 0.16 }, vel: [0.8, 0.3, 0.6, 0.3, 0.8, 0.3, 1, 0.5] },
    { name: "Cowbell", p: { volume: 0.76, vco1_wave: 1, vco2_wave: 1, vco1_freq: 0.6945, vco2_freq: 0.7511, vco1_lvl: 0.7, vco2_lvl: 0.7, vco1_eg: 0.5,
        seq_pmod: 0, vcf_mode: 0, cutoff: 0.6, vcf_eg: 0.6, vcf_decay: 0.15, vca_decay: 0.3 }, vel: [1, 0, 0.6, 0, 0, 1, 0, 0.6] },
    /* ---- the DFAM manual's patch sheets (pp. 33-37), on the song's clock at the nearest rate to theirs */
    ...SHEETS,
    /* ---- zaps, basses, lines */
    { name: "Zap", p: { volume: 0.94, vco1_eg: 0.9, vco_decay: 0.22, res: 0.41, vcf_eg: 0.9, vcf_decay: 0.2, cutoff: 0.4 }, pitch: [0, 0, 0.5, 0, 0, 1, 0, 0.25],
      vel: [1, 0, 0.7, 0, 1, 0.5, 0, 0.8] },
    { name: "FM Clang", p: { volume: 0.66, vco1_wave: 1, vco1_freq: 0.6147, vco2_freq: 0.7797, vco1_lvl: 0.25, vco2_lvl: 0.85, fm: 0.6, vca_decay: 0.36, cutoff: 0.695,
        vco1_eg: 0.6, vco2_eg: 0.6 }, pitch: [0, 0.6, 0, 1.2, 0, 0.3, 0.9, 0], vel: [1, 0, 0.9, 0.5, 0, 0.7, 0.6, 0.8] },
    { name: "Acid Bass", p: { volume: 0.63, drive: 0.4, vco1_wave: 1, vco1_freq: 0.365, vco1_eg: 0.5, cutoff: 0.28, res: 0.65, vcf_eg: 0.78, vcf_decay: 0.27,
        vca_decay: 0.32 }, pitch: [0, 0, 1, 0, 0.25, 0, 0.5833, 0.8333], vel: [0.8, 0.4, 1, 0.4, 0.6, 0, 1, 0.5] },
    { name: "Wobble", p: { volume: 0.76, vco1_wave: 1, vco1_freq: 0.365, vco2_freq: 0.366, vco2_lvl: 0.6, vco1_eg: 0.5, cutoff: 0.38, res: 0.35, vcf_eg: 0.55, vcf_mod: 0.6,
        vca_attack: 1, vca_decay: 0.7, div: 1, lfo_wave: 0, lfo_sync: 1, lfo_rate: 0.68, lfo_amt: 0.85 }, pitch: [0, 0, 0, 0.25, 0, 0, 0.4167, 0.25], vel: [1, 0, 0.7, 0.8, 1, 0, 0.8, 0.7], cables: [[9, 8]] },
    { name: "Sync Sweep", p: { volume: 0.78, vco1_freq: 0.4167, vco2_freq: 0.62, vco1_lvl: 0.2, vco2_lvl: 0.8, sync: 1, vco1_eg: 0.5, vco2_eg: 0.6, cutoff: 0.6, vcf_decay: 0.2, vca_decay: 0.3,
        vco_decay: 0.15, lfo_sync: 1, lfo_rate: 0.14, lfo_amt: 0.5 }, pitch: [0, 0, 1, 0.25, 0, 0.5833, 1.25, 0.8333], vel: [1, 0.4, 0.8, 0.5, 1, 0.5, 0.7, 0.8], cables: [[9, 11]] },
    { name: "Random", p: { volume: 1, drive: 0.1, vco1_freq: 0.5, vco1_eg: 0.5, seq_pmod: 2, fm: 0.35, vco2_freq: 0.62, vco2_lvl: 0.4, vco1_lvl: 0.6, cutoff: 0.5, res: 0.45, vcf_decay: 0.15, vca_decay: 0.3,
        lfo_wave: 3, lfo_sync: 1, lfo_rate: 0.77, lfo_amt: 0.6 }, vel: [1, 0.4, 0.7, 0.5, 0.9, 0.4, 0.8, 0.6], cables: [[9, 9]], fx: { dly_sync: 1, dly_time: 0.5, dly_fdbk: 0.35, dly_mix: 0.25, dly_ping: 1 } },
];
export const PRESETS = PRESET_LIST.map((x) => x.name);
/* ---- the DFAM manual's patch sheets (pp. 33-37), read off the drawings: knobs as positions (7:00 = 0, 5:00 = 1),
 * the rows' knobs as they are, RANGE 10 octaves (the DFAM's -5 .. +5 V), its own clock. As they are, the web DFAM's (the
 * listening tests against recordings of them); on the song's clock, seque's presets (SHEETS, user 2026-12-18); approximate, a tick or so ---- */
/* the web DFAM's list: seque's presets, then the manual's */
export const WEB_PRESETS = [...PRESET_LIST, ...MANUAL].map((x) => x.name);
export function webPresetState(i) { return presetStateOf([...PRESET_LIST, ...MANUAL][i] || PRESET_LIST[0]); }
const STATE_VERSION = 9;                              /* = Moono's plugin.c */
/* a preset as Moono's state string (the whole sound: the FX back to Moono's own) */
export function presetState(i) { return presetStateOf(PRESET_LIST[i] || PRESET_LIST[0]); }
function presetStateOf(pr) {
    const p = { ...DF_DEFAULTS, ...(pr.knobs ? MANUAL_BASE : {}), ...(pr.p || {}) };
    const range = rangeOct(p.range);
    const parts = ["moono=" + STATE_VERSION, "engine=dfam", "pname=" + pr.name];
    for (const k of DF_KEYS) parts.push("df_" + k + "=" + p[k]);
    for (let s = 0; s < 8; s++) {
        const v = pr.pitch ? pr.pitch[s] : 0;                /* (octaves over the VCO's; a manual sheet's: the knob) */
        parts.push("df_p" + (s + 1) + "=" + Math.round(Math.max(0, Math.min(1, pr.knobs ? v : 0.5 + v / range)) * 10000) / 10000);
        parts.push("df_v" + (s + 1) + "=" + (pr.vel ? pr.vel[s] : 0.8));
        parts.push("df_m" + (s + 1) + "=" + (pr.mute ? pr.mute[s] : 0));
    }
    for (const [o, i2] of pr.cables || []) parts.push("df_c" + o + "=" + i2);
    for (const [k, v] of Object.entries(pr.fx || {})) parts.push(k + "=" + v);   /* (the engine's units, 0..1) */
    return parts.join(";");
}

export function noteName(n) { return NOTE[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1); }
/* the VCO a step's pitch moves (SEQ PITCH MOD: VCO 2 alone, else VCO 1), as log2 Hz = dfam.c */
const baseOct = (p) => VCO_LO + VCO_SPAN * (Math.round(p.seq_pmod) === 2 ? p.vco2_freq : p.vco1_freq);
/* a step's pitch as that VCO's frequency (the panel p) */
export function stepHz(x, p) { return Math.pow(2, baseOct(p) + (x - 0.5) * rangeOct(p.range)); }
export function pitchText(x, p) {
    if (Math.round(p.seq_pmod) === 0) { const st = (x - 0.5) * rangeOct(p.range) * 12; return (st >= 0 ? "+" : "") + fix(st, 1) + " st (PMOD OFF)"; }
    return hzNote(stepHz(x, p));
}
export function pitchCell(x, p) { const h = stepHz(x, p); return noteOf(h) || String(Math.round(h)); }
/* a note on the keys as a step's pitch knob: that note's frequency on the VCO (0..1: off the ends, clamped) */
export function pitchOfNote(note, p) { return Math.max(0, Math.min(1, 0.5 + (Math.log2(440) + (note - 69) / 12 - baseOct(p)) / rangeOct(p.range))); }

/* a knob turn as a change: continuous ones by the turn's size (slow = fine), choices every few detents */
const STEP = 0.008, ENUM_DETENTS = 4;
export const OVERLAY_MS = 400;
/* a panel dial's turn (user 2026-12-17: more resolution): slow = fine, a fast turn's bigger deltas speed it up (delta x |delta|);
 * the VCOs' tuning finest (~10 cents a slow detent), the cutoff next (~1/3 semitone), the others half the old step */
const DIAL_STEP = { vco1_freq: 0.0008, vco2_freq: 0.0008, cutoff: 0.003 };
export function dialStep(key, delta) { return delta * Math.abs(delta) * (DIAL_STEP[key] || 0.004); }
/* Shift: fine, a tenth or so of a slow turn, however fast (VCO FREQUENCY ~1 cent a detent) */
const FINE_STEP = { vco1_freq: 0.0001, vco2_freq: 0.0001, cutoff: 0.0004 };
export function fineStep(key, delta) { return delta * (FINE_STEP[key] || 0.0005); }

export function blankState() {
    const p = {};
    DF_KEYS.forEach((k) => { p[k] = 0; });
    return { p, fx: {}, pitch: new Array(8).fill(0.5), vel: new Array(8).fill(0.8), mute: new Array(8).fill(0),
        dest: new Array(NOUT).fill(-1), pos: 0, running: 1, name: "" };
}

/* ---- drawing: Moono's layout (screen.mjs) ---- */
const RULE_Y = 40, ROW_Y = [44, 55];
function fit(g, text, w) { let t = String(text); while (t.length > 1 && g.text_width(t) > w) t = t.slice(0, -1); return t; }
function centre(g, text, y, c = 1, x = 0, w = 128) { const t = fit(g, text, w); g.print(x + Math.max(0, Math.floor((w - g.text_width(t)) / 2)), y, t, c); }
function badge(g, text) { const w = g.text_width(text) + 4; g.fill_rect(0, 0, w, 9, 1); g.print(2, 1, text, 0); return w + 4; }
/* a decay: up at once, falling over its time; the time axis square-root (0 .. 4 s), so short ones show */
function decayPicture(g, x, y, w, h, s, label, slow = false) {   /* (slow: the VCA's attack) */
    g.print(x, y - 1, label, 1);
    const x0 = x + 22, ww = w - 22;
    let py = y;
    for (let i = 0; i <= ww; i++) {
        const t = 4 * (i / ww) ** 2, v = slow && i < 5 ? i / 5 : Math.max(0, 1.2 * Math.exp(-1.7918 * t / Math.max(0.004, s)) - 0.2);   /* (= dfam.c eg_fall) */
        const yy = y + Math.round((1 - v) * (h - 1));
        if (i) g.draw_line(x0 + i - 1, py, x0 + i, yy, 1);
        py = yy;
    }
}

export function createDfam(io) {
    const cache = {};                                   /* track -> state read from the DSP */
    const ui = { track: -1, mem: {}, copyFrom: -1, msg: null, blink: 0, page: 0, panel: false, panelPage: 0, held: -1, heldOut: -1, heldUsed: false, overlay: null, acc: {}, presets: null, momentary: null, pendRun: -1 };
    const temps = {};                                   /* track -> the sound kept (Capture) */
    const num = (s, d) => { const v = parseFloat(s); return Number.isFinite(v) ? v : d; };
    function load(t) {
        const st = blankState();
        if (io.get(t, "engine") !== "dfam") return null;             /* (not there yet: its route, its sound) */
        DF_KEYS.forEach((k) => { st.p[k] = num(io.get(t, "df_" + k), 0); });
        for (let k = 0; k < 8; k++) {
            st.pitch[k] = num(io.get(t, "df_p" + (k + 1)), 0.5);
            st.vel[k] = num(io.get(t, "df_v" + (k + 1)), 0.8);
            st.mute[k] = num(io.get(t, "df_m" + (k + 1)), 0) >= 0.5 ? 1 : 0;
        }
        for (let o = 0; o < NOUT; o++) st.dest[o] = Math.round(num(io.get(t, "df_c" + o), -1));
        for (const key of Object.keys(K)) if (K[key].fx) st.fx[key] = num(io.get(t, key.slice(3)), 0);
        st.pos = Math.round(num(io.get(t, "df_pos"), 0)); st.running = Math.round(num(io.get(t, "df_running"), 1));
        st.name = io.get(t, "preset_name") || "";
        return st;
    }
    function state(t) {
        if (!cache[t]) { const st = load(t); if (!st) return blankState(); cache[t] = st; }
        return cache[t];
    }
    function forget(t) { ui.pendRun = -1; if (t === undefined) for (const k of Object.keys(cache)) delete cache[k]; else delete cache[t]; }

    /* the overlay: what was turned (key, or a step's pitch / velocity), till OVERLAY_MS after the turn */
    function shown(key, knob, step) { ui.overlay = { key, knob, step, at: io.now() }; }
    function setParam(t, key, v) {
        const st = state(t), info = K[key];
        if (info && info.fx) { st.fx[key] = v; io.set(t, key.slice(3), String(Math.round(v * 1000) / 1000)); return; }
        st.p[key] = v; io.set(t, "df_" + key, String(Math.round(v * 1e5) / 1e5));
    }
    /* Copy + a VCO's FRQ: the scale's notes (user 2026-12-18; Shift is fine), off one the first detent to the next that way */
    function turnNote(t, key, i, delta) {
        const sc = io.scale && io.scale(), steps = (sc && SCALES[sc.scale] || SCALES.at(-1)).steps;
        shown(key, i);
        setParam(t, key, noteFreq(scaleStep(midiOf(vcoHz(state(t).p[key])), Math.sign(delta), sc ? sc.root : 0, steps)));
    }
    function turnParam(t, key, i, delta, fine) {
        const st = state(t), info = K[key];
        if (!info) return;
        shown(key, i);
        if (info.kind === "enum") {                       /* a choice: a few detents each */
            ui.acc[i] = (ui.acc[i] || 0) + delta;
            if (Math.abs(ui.acc[i]) < ENUM_DETENTS) return;
            const d = Math.sign(ui.acc[i]); ui.acc[i] = 0;
            const v = Math.max(0, Math.min(info.opts.length - 1, Math.round(valOf(st, key)) + d));
            if (v !== Math.round(valOf(st, key))) setParam(t, key, v);
        } else if (info.fx) {
            const lo = info.kind === "bip" ? -5 : 0, hi = info.kind === "bip" ? 5 : 10;
            setParam(t, key, Math.max(lo, Math.min(hi, st.fx[key] + delta * STEP * (fine ? 1 : 10))));
        } else if (key === "tempo" && fine) {                /* a tenth of a BPM a detent */
            setParam(t, key, tempoOfBpm(Math.round(freeBpm(st.p.tempo) * 10) / 10 + delta * 0.1));
        } else if (key === "lfo_rate" && st.p.lfo_sync < 0.5) {   /* free: as Moono's */
            setParam(t, key, Math.max(0, Math.min(1, st.p[key] + lfoRateStep(delta))));
        } else setParam(t, key, Math.max(0, Math.min(1, st.p[key] + (fine ? fineStep : dialStep)(key, delta))));
    }
    function setStep(t, k, pitch, vel) {
        const st = state(t);
        if (pitch !== null) { st.pitch[k] = Math.max(0, Math.min(1, pitch)); io.set(t, "df_p" + (k + 1), String(Math.round(st.pitch[k] * 1e5) / 1e5)); }
        if (vel !== null) { st.vel[k] = Math.max(0, Math.min(1, vel)); io.set(t, "df_v" + (k + 1), String(Math.round(st.vel[k] * 1000) / 1000)); }
    }
    function patch(t, o, i) {
        const st = state(t);
        if (i >= 0) for (let x = 0; x < NOUT; x++) if (st.dest[x] === i) st.dest[x] = -1;   /* one cable a jack: whoever had it loses it */
        st.dest[o] = i;
        io.set(t, "df_c" + o, String(i));
    }
    /* a source's cable while it's held: into RUN/STOP only shown, and put in when the source is let go (user 2026-12-18: not
     * to stop it all by passing over it, or by a slip) */
    function place(t, o, i) {
        const st = state(t);
        if (i !== I_RUN) { ui.pendRun = -1; patch(t, o, i); return; }
        for (let x = 0; x < NOUT; x++) if (st.dest[x] === i) st.dest[x] = -1;
        st.dest[o] = i; ui.pendRun = o;
    }
    function letGo(t, commit) {
        if (ui.heldOut >= 0 && ui.pendRun === ui.heldOut) { if (commit) patch(t, ui.heldOut, I_RUN); else delete cache[t]; }
        ui.heldOut = -1; ui.stolen = null; ui.pendRun = -1;
    }
    /* the page's knobs: the panel's, FX, SETUP; null: PITCH / VELOCITY's steps */
    const pageDef = () => (ui.panel ? PANEL[ui.panelPage] : ui.page === P_FX ? FX_PAGE : ui.page === P_SETUP ? SETUP_PAGE : null);
    const keyAt = (pg, i, shift) => (shift && pg.shift[i]) || pg.keys[i];
    function knobKeys(shift) {
        const pg = pageDef();
        return pg ? pg.keys.map((_, i) => keyAt(pg, i, shift)) : new Array(8).fill(rowKey());
    }
    const valOf = (st, key) => (K[key] && K[key].fx ? st.fx[key] : st.p[key]);
    const rowKey = () => (ui.page === 1 ? "vel" : "pitch");
    /* off as the sound is set: the delay on Send isn't, at MIX 0, with a cable in DELAY SEND */
    const sendOn = (st) => st.fx["fx:dly_mode"] >= 0.5;
    const offNow = (st, key) => isOff(key, valOf(st, key)) && !(key === "fx:dly_mix" && sendOn(st) && st.dest.includes(I_DLY)) && !(key === "drive" && st.dest.includes(I_DRV));   /* (a cable into it: on) */
    /* NOIS is EXT with a cable in EXT AUDIO: it's that one's level then (user 2026-12-19) */
    const tagOf = (st, key) => (key === "noise" && st.dest.includes(4) ? "EXT" : K[key].tag);
    const bpmNow = () => (io.bpm ? io.bpm() : 0);
    /* not at work as the clock is set: SWING and TEMPO are Free's (TEMPO Locked's too), the division Sync's, the loop Locked's */
    const idle = (st, key) => { const c = Math.round(st.p.clock); return (key === "swing" && c !== 1) || (key === "tempo" && c === 0) || (key === "div" && c !== 0) || (key === "loop" && c !== 2); };
    /* TEMP (Capture): the sound as it stands, kept; put back by what differs, so what rings goes on ringing (a preset
     * loaded since: the whole of it) */
    function keep(t) {
        const st = state(t);
        temps[t] = { at: io.now(), held: true, sound: JSON.parse(JSON.stringify({ p: st.p, fx: st.fx, pitch: st.pitch, vel: st.vel, mute: st.mute, dest: st.dest })), all: io.get(t, "state"), loaded: false };
    }
    function putBack(t) {
        const was = temps[t]; delete temps[t];
        if (!was) return;
        ui.overlay = null;
        if (was.loaded && was.all) { io.set(t, "state", was.all); forget(t); return; }
        const st = state(t), old = was.sound;
        for (const k of Object.keys(old.p)) if (st.p[k] !== old.p[k]) setParam(t, k, old.p[k]);
        for (const k of Object.keys(old.fx)) if (st.fx[k] !== old.fx[k]) setParam(t, k, old.fx[k]);
        for (let k = 0; k < 8; k++) {
            if (st.pitch[k] !== old.pitch[k]) setStep(t, k, old.pitch[k], null);
            if (st.vel[k] !== old.vel[k]) setStep(t, k, null, old.vel[k]);
            if (st.mute[k] !== old.mute[k]) { st.mute[k] = old.mute[k]; io.set(t, "df_m" + (k + 1), String(old.mute[k])); }
        }
        const moved = old.dest.map((d, o) => o).filter((o) => st.dest[o] !== old.dest[o]);
        for (const o of moved) if (st.dest[o] >= 0) patch(t, o, -1);
        for (const o of moved) if (old.dest[o] >= 0) patch(t, o, old.dest[o]);
    }

    /* ---- the screen ---- */
    function topLine(g, st, hot = -1) {
        const pg = pageDef(), name = hot >= 0 ? "STEP " + (hot + 1) : pg ? pg.name : rowKey() === "vel" ? "VELOCITY" : "PITCH";
        const x = badge(g, name);
        const clock = Math.round(st.p.clock);
        const right = hot >= 0 && !st.mute[hot] ? "VEL " + Math.round(st.vel[hot] * 100)   /* a step touched: its velocity here, its pitch by the name */
            : temps[ui.track] ? "TEMP"
            : ui.panel ? (ui.panelPage + 1) + "/" + PANEL.length
            : !st.running ? "STOP" : clock === 0 ? DIV_NAMES[Math.round(st.p.div)] : clock === 1 ? Math.round(freeBpm(st.p.tempo)) + " BPM" : "LOCK";
        g.print(128 - g.text_width(right), 1, right, 1);
        const sc = ui.scale && io.now() - ui.scale.at < 1500 ? "X" + ui.scale.f.toFixed(2)   /* Copy + turn: the row's scale */
            : ui.msg && (ui.copyFrom >= 0 || io.now() - ui.msg.at < 1500) ? ui.msg.text : null;   /* Copy + steps: what went where */
        const step = hot >= 0 ? (st.mute[hot] ? "MUTED" : (noteOf(stepHz(st.pitch[hot], st.p)) || Math.round(stepHz(st.pitch[hot], st.p)) + " HZ")) : null;   /* a step touched: its pitch */
        g.print(x, 1, fit(g, sc || step || (st.name || "DROMO").toUpperCase(), 128 - g.text_width(right) - 6 - x), 1);
    }
    /* PITCH / VELOCITY (user 2026-12-16): both rows, as the pads, pitch (dashes) over velocity (bars); the row the knobs turn
     * solid, the other hollow; a muted step a dash; the playing one a bar along the bottom; hot: a step touched */
    function steps(g, st, hot) {
        const pk = rowKey() === "pitch";
        for (let x = 0; x < 128; x += 4) g.set_pixel(x, 23, 1);   /* the VCO's own pitch (the steps' centre): dotted */
        for (let k = 0; k < 8; k++) {
            const x = k * 16 + 3;
            if (k === st.pos) g.fill_rect(x - 2, 62, 14, 2, st.running ? 1 : 0) || (!st.running && g.draw_line(x - 2, 63, x + 11, 63, 1));
            if (k === hot) g.draw_rect(x - 2, 11, 14, 51, 1);
            if (st.mute[k]) { g.draw_line(x + 2, 24, x + 7, 24, 1); g.draw_line(x + 2, 50, x + 7, 50, 1); continue; }
            const py = 32 - Math.round(st.pitch[k] * 20), hv = Math.max(1, Math.round(st.vel[k] * 23));   /* pitch: a dash at its height (a piano roll's note) */
            if (pk) g.fill_rect(x, py, 10, 4, 1); else { g.fill_rect(x, py, 10, 4, 0); g.draw_rect(x, py, 10, 4, 1); }
            if (!pk) g.fill_rect(x, 61 - hv, 10, hv, 1); else g.draw_rect(x, 61 - hv, 10, hv, 1);
        }
        g.draw_line(0, 36, 127, 36, 1);
    }
    function middle(g, st) {
        if (pageDef() === SETUP_PAGE) {                                 /* SETUP: the clock in words */
            const c = Math.round(st.p.clock);
            centre(g, c === 0 ? "SYNC " + DIV_NAMES[Math.round(st.p.div)] : c === 1 ? "FREE " + Math.round(freeBpm(st.p.tempo)) + " BPM" : "LOCKED " + LOOP_NAMES[Math.round(st.p.loop)], 12);
            centre(g, c === 1 && st.p.swing > 0.001 ? "SWING " + Math.round(50 + 25 * st.p.swing) + "%" : c < 2 ? "SEQUE'S SWING" : "RANGE " + fix(rangeOct(st.p.range), 1) + " OCT", 21);
            centre(g, "LFO " + cellText("lfo_wave", st.p.lfo_wave, st) + " " + valueText("lfo_rate", st.p.lfo_rate, st).toUpperCase(), 30);
            return;
        }
        const id = pageDef().name;
        if (id === "FX") {                               /* the three, each struck through when off (user) */
            const fx = [["DELAY", "fx:dly_mix"], ["SPRING", "fx:spr_mix"], ["DRIVE", "drive"]], gap = g.text_width("  ");
            let x = 64 - Math.floor((fx.reduce((a, [t]) => a + g.text_width(t), 0) + gap * 2) / 2);
            for (const [t, key] of fx) {
                const w = g.text_width(t);
                g.print(x, 22, t, 1);
                if (offNow(st, key)) g.draw_line(x - 1, 25, x + w, 25, 1);
                x += w + gap;
            }
            return;
        }
        if (id === "VCO") { drawVcos(g, st.p, 12, 15, 104, 20); return; }
        decayPicture(g, 4, 13, 66, 7, decayVcoS(st.p.vco_decay), "VCO");   /* VCF/ENV: the three decays (a decay knob moves its ramp here, no overlay: user 2026-12-18), the filter */
        decayPicture(g, 4, 22, 66, 7, decayS(st.p.vcf_decay), "VCF");
        decayPicture(g, 4, 31, 66, 7, decayS(st.p.vca_decay), "VCA", st.p.vca_attack >= 0.5);
        drawVcf(g, st.p, "", 80, 13, 44, 24);
    }
    function knobLabels(g, st, shift, touched) {
        g.draw_line(0, RULE_Y, 127, RULE_Y, 1);
        const pg = pageDef(), keys = knobKeys(shift);
        for (let k = 0; k < 8; k++) {
            const cx = (k % 4) * 32 + 16, y = ROW_Y[k < 4 ? 0 : 1], key = keys[k];
            if (!key) continue;
            const hot = touched === k, v = valOf(st, key), says = shift && K[key].says;   /* (Shift: WAV, MODE.. say what they're on) */
            const label = hot || says ? cellText(key, v, st) : tagOf(st, key);
            const off = !says && (offNow(st, key) || idle(st, key));
            const t = fit(g, label, hot ? 32 : 30), w = g.text_width(t);
            if (hot) g.fill_rect(cx - Math.ceil(w / 2) - 1, y - 1, w + 2, 9, 1);
            g.print(cx - Math.floor(w / 2), y, t, hot ? 0 : 1);
            if (!hot && off) g.draw_line(cx - Math.floor(w / 2) - 1, y + 3, cx - Math.floor(w / 2) + w, y + 3, 1);   /* off: struck through */
            if (!hot && !shift && pg.shift[k]) g.fill_rect(cx - Math.floor(w / 2) + w + 1, y, 2, 2, 1);   /* a Shift layer: a dot */
        }
    }
    function overlay(g, st, ov) {
        g.print(0, 0, pageDef() ? pageDef().name : "", 1);
        let name, text, f, kind, opts, sel;
        if (ov.key === "pitch" || ov.key === "vel") {
            const k = ov.step;
            name = "STEP " + (k + 1) + (ov.key === "pitch" ? " PITCH" : " VELOCITY");
            text = ov.key === "pitch" ? pitchText(st.pitch[k], st.p) : String(Math.round(st.vel[k] * 100));
            f = ov.key === "pitch" ? st.pitch[k] : st.vel[k]; kind = "dial";
            const tag = String(k + 1);
            g.print(128 - g.text_width(tag), 0, tag, 1);
        } else {
            const info = K[ov.key], v = valOf(st, ov.key);
            name = (ov.key === "noise" && st.dest.includes(4) ? "Ext Level" : ov.key === "fx:dly_mix" && sendOn(st) ? "Delay Send" : info.name).toUpperCase(); text = valueText(ov.key, v, st, bpmNow()).toUpperCase(); f = frac(ov.key, v); kind = info.kind;
            opts = info.opts; sel = Math.round(v);
            const tag = tagOf(st, ov.key);
            g.print(128 - g.text_width(tag), 0, tag, 1);
        }
        centre(g, name, 12);
        if (K[ov.key] && drawKnob(g, st, ov.key, freeRate(st.p.tempo), 20, 24, 88, 25)) { centre(g, text, 55); return; }   /* its picture, as Moono's; the value under it */
        g.set_font(g.FONT_BIG);
        if (g.text_width(text) > 126) g.set_font(g.FONT_DEFAULT);
        centre(g, text, 24);
        g.set_font(g.FONT_DEFAULT);
        if (kind === "enum") {                             /* the options along the bottom, the chosen one inverted */
            const texts = opts.map((o) => o.toUpperCase()), ws = texts.map((t) => g.text_width(t)), gap = 6;
            const total = ws.reduce((a, b) => a + b, 0) + gap * (ws.length - 1);
            let x = Math.max(0, Math.floor((128 - total) / 2));
            texts.forEach((t, i) => {
                if (i === sel) { g.fill_rect(x - 1, 53, ws[i] + 2, 9, 1); g.print(x, 54, t, 0); } else g.print(x, 54, t, 1);
                x += ws[i] + gap;
            });
            return;
        }
        const x0 = 8, x1 = 120, y = 53, h = 7, mid = 64;
        g.draw_rect(x0, y, x1 - x0, h, 1);
        if (kind === "bip") {
            g.draw_line(mid, y - 2, mid, y + h + 1, 1);
            const b = (f - 0.5) * 2, fw = Math.round((x1 - x0 - 4) / 2 * Math.abs(b));
            if (fw > 0) g.fill_rect(b > 0 ? mid + 1 : mid - fw, y + 2, fw, h - 4, 1);
        } else {
            const fw = Math.round((x1 - x0 - 4) * Math.max(0, Math.min(1, f)));
            if (fw > 0) g.fill_rect(x0 + 2, y + 2, fw, h - 4, 1);
        }
    }
    /* PATCH, a source held: every destination as a list, where its cable goes highlighted; one another
     * source has names it on the right (it would move) */
    function patchList(g, st, o) {
        const list = destinations(o), cur = Math.max(0, list.indexOf(st.dest[o])), n = 5;
        g.print(0, 0, DF_OUTS[o] + " >", 1);
        const right = (cur + 1) + "/" + list.length;
        g.print(128 - g.text_width(right), 0, right, 1);
        g.draw_line(0, 9, 127, 9, 1);
        const top = Math.min(Math.max(0, cur - 2), Math.max(0, list.length - n));
        for (let r = 0; r < n && top + r < list.length; r++) {
            const i = list[top + r], y = 12 + r * 10, on = top + r === cur;
            const other = i >= 0 ? st.dest.findIndex((d, x) => d === i && x !== o) : -1;
            const tag = other >= 0 ? DF_OUTS_SHORT[other] : "", tw = tag ? g.text_width(tag) : 0;
            if (on) g.fill_rect(0, y - 1, 128, 9, 1);
            /* into VCF MOD with its knob at 0: nothing moves (the knob is its depth), so say so */
            const name = i < 0 ? "(NONE)" : i === 8 && on && st.p.vcf_mod <= 0.001 ? "nMDf: KNOB 0" : i === I_DLY && on && !sendOn(st) && st.fx["fx:dly_mix"] <= 0.01 ? "SEND: DELAY MIX 0" : i === I_RUN && ui.pendRun === o ? "RUN/STOP: LET GO" : DF_INS[i];
            g.print(2, y, fit(g, name, 122 - tw - 4), on ? 0 : 1);
            if (tag) g.print(126 - tw, y, tag, on ? 0 : 1);
        }
    }
    /* the presets: seque's, then yours, then + NEW (io.presets: { load() -> [{ name, state }], save(list) }); on the one loaded last */
    const presetOf = {};                                  /* track -> the name of the one loaded or saved last */
    function openPresets(t) {
        const rows = PRESETS.map((name, i) => ({ kind: "f", i, name }));
        if (io.presets) { io.presets.load().forEach((u, j) => rows.push({ kind: "u", j, name: u.name, state: u.state })); rows.push({ kind: "new", name: "+ NEW" }); }
        const name = presetOf[t] || io.get(t, "preset_name");
        ui.presets = { cursor: Math.max(0, rows.findIndex((r) => r.name === name)), rows }; ui.overlay = null;
    }
    /* Shift + click on one of yours, or + NEW: the sound as it is now */
    function savePreset(t, r) {
        const say = (x) => io.toast && io.toast(x);
        if (r.kind === "f") { say("FACTORY PRESET: SAVE AS + NEW"); return; }
        const state = io.presets && io.get(t, "state");
        if (!state || !/(^|;)engine=dfam(;|$)/.test(state)) { say("COULDN'T SAVE"); return; }
        const user = io.presets.load(), name = r.kind === "new" ? newPresetName(user) : r.name;
        if (r.kind === "new") user.push({ name, state: namedState(state, name) }); else user[r.j] = { name, state: namedState(state, name) };
        if (!io.presets.save(user)) { say("COULDN'T SAVE"); return; }
        presetOf[t] = name; ui.presets = null;            /* (the sound plays on: it is already this) */
        say("SAVED " + name);
    }
    function presetList(g) {
        const p = ui.presets, rows = p.rows.map((r) => r.name), n = 5;
        g.print(0, 0, "DROMO PRESETS", 1);
        const right = (p.cursor + 1) + "/" + rows.length;
        g.print(128 - g.text_width(right), 0, right, 1);
        g.draw_line(0, 9, 127, 9, 1);
        const top = Math.min(Math.max(0, p.cursor - n + 1), Math.max(0, rows.length - n));
        for (let r = 0; r < n && top + r < rows.length; r++) {
            const y = 12 + r * 10, on = top + r === p.cursor;
            if (on) g.fill_rect(0, y - 1, 128, 9, 1);
            g.print(2, y, fit(g, rows[top + r].toUpperCase(), 124), on ? 0 : 1);
        }
    }

    return {
        ui, state, forget, load, knobKeys,
        /* the knob rings: PITCH yellow, VELOCITY white as bright as it is loud, else each knob its group's (dim when off, or
         * its oscillator's level is 0: user 2026-12-18, dim, not dark) */
        knobColors(t, shift) {
            const st = state(t), pg = pageDef();
            if (!pg) return rowKey() === "vel" ? st.vel.map(velColor) : new Array(8).fill(C_PITCH);
            const quiet = (k) => /^vco[12]_/.test(k) && st.p["vco" + k[3] + "_lvl"] <= 0.001;
            return knobKeys(shift).map((k) => (k ? knobHue(k, quiet(k) || offNow(st, k) || idle(st, k)) : 0));
        },
        rowColor() { return pageDef() ? null : rowKey() === "vel" ? C_VEL : C_PITCH; },
        /* the mode buttons: PITCH, VELOCITY, FX, SETUP, the one on lit, the others dim */
        modeColors() { return [C_PITCH, C_VEL, H_FX, C_TEAL].map((h, i) => (!ui.panel && ui.page === i ? h : dimHue(h))); },
        C_VEL, C_PITCH,
        isDfam: (tr) => !!tr && !!tr.dfam,
        /* Delete + a knob touched: VELOCITY that step's velocity 0, a rest; PITCH its pitch the centre, the VCO's (user 2026-12-16);
         * the engine's: EG amounts zero, the others their default (user 2026-12-17) */
        erase(t, i, shift) {
            if (ui.presets || i < 0 || i > 7) return false;
            const pg = pageDef();
            if (pg) {                                            /* an EG amount to zero (its centre), the others their default */
                const key = keyAt(pg, i, shift), info = K[key];
                if (!info || info.fx || !(key in DF_DEFAULTS)) return false;
                setParam(t, key, info.kind === "bip" ? 0.5 : DF_DEFAULTS[key]); shown(key, i);
                return true;
            }
            const key = rowKey();
            if (key === "vel") setStep(t, i, null, 0); else setStep(t, i, 0.5, null);
            shown(key, i, i);
            return true;
        },
        /* a track picked: the one left (a DFAM one) keeps its page / engine page; a DFAM one seen before gets its
         * own back (true); first time: as things are */
        focus(t, isDfam) {
            const was = ui.track;
            if (ui.momentary) { ui.page = ui.momentary.page; ui.panel = ui.momentary.panel; }   /* (a mode held: the page under it) */
            if (was >= 0 && temps[was] && temps[was].held) temps[was].held = false;             /* (Capture held: it stays on) */
            if (ui.track >= 0) ui.mem[ui.track] = { page: ui.page, panel: ui.panel, panelPage: ui.panelPage };
            ui.track = isDfam ? t : -1;
            letGo(was, false); ui.held = -1; ui.overlay = null; ui.presets = null; ui.copyFrom = -1; ui.momentary = null;
            const m = isDfam ? ui.mem[t] : null;
            if (!m) return false;
            ui.page = m.page; ui.panel = m.panel; ui.panelPage = m.panelPage;
            return true;
        },
        /* Copy let go: the next Copy + turn scales from the row as it is then */
        copyUp() { ui.scale = null; ui.copyFrom = -1; },
        setPage(i) { if (i < 0 || i > P_SETUP) return; ui.page = i; ui.panel = false; letGo(ui.track, false); ui.overlay = null; ui.presets = null; },
        /* a mode button down / up (user 2026-12-18): there; PITCH / VELOCITY held, or something turned meanwhile: back when
         * let go. Pressing the row it's on: the other while held */
        mode(b, on) {
            if (on) {
                const from = { b, page: ui.page, panel: ui.panel, at: io.now(), same: !ui.panel && ui.page === b, used: false };
                this.setPage(from.same && b < 2 ? 1 - b : b);
                ui.momentary = b < 2 ? from : null;
                return;
            }
            const m = ui.momentary;
            if (!m || m.b !== b) return;
            ui.momentary = null;
            if (m.same || m.used || io.now() - m.at >= HOLD_MS) { ui.page = m.page; ui.panel = m.panel; ui.overlay = null; }
        },
        /* Capture down / up: TEMP on, or the sound back; held: back when let go. Returns whether it is on */
        temp(t, on) {
            const k = temps[t];
            if (on) { if (k) putBack(t); else keep(t); }
            else if (k && k.held) { k.held = false; if (io.now() - k.at >= HOLD_MS) putBack(t); }
            return !!temps[t];
        },
        isTemp: (t) => !!temps[t],
        dropTemp(t) { if (t === undefined) for (const k of Object.keys(temps)) delete temps[k]; else delete temps[t]; },
        openPanel(on) { ui.panel = on; ui.overlay = null; ui.presets = null; },
        knob(t, i, delta, shift, copy = false) {
            const st = state(t);
            if (ui.presets) return;
            if (ui.momentary) ui.momentary.used = true;
            /* Copy held, PITCH / VELOCITY: any knob scales the whole row (user 2026-12-16), from where it stood
             * when the turning began (so turning back puts it back): velocity by its share (rests stay rests),
             * pitch its distance from the VCO's own (the centre) */
            if (copy && !ui.panel && ui.page < 2) {
                const key = rowKey();
                if (!ui.scale || ui.scale.key !== key || ui.scale.t !== t) ui.scale = { t, key, acc: 0, base: [...(key === "pitch" ? st.pitch : st.vel)] };
                ui.scale.acc = Math.max(-100, Math.min(67, ui.scale.acc + delta));   /* x0 .. x4 (2 % a detent, about) */
                const f = ui.scale.acc <= -100 ? 0 : Math.pow(2, ui.scale.acc * 0.03);
                ui.scale.f = f; ui.scale.at = io.now();
                for (let k = 0; k < 8; k++) { const v = key === "pitch" ? 0.5 + (ui.scale.base[k] - 0.5) * f : ui.scale.base[k] * f; if (key === "pitch") setStep(t, k, v, null); else setStep(t, k, null, v); }
                return;
            }
            const pg = pageDef();
            if (pg) { const key = keyAt(pg, i, shift); if (copy && /^vco[12]_freq$/.test(key || "")) turnNote(t, key, i, delta); else if (key) turnParam(t, key, i, delta, shift); return; }
            const key = rowKey();
            const by = delta * STEP * (shift ? 0.04 : 0.5);      /* (Shift: fine, ~2 cents a detent at 6 octaves) */
            if (key === "pitch") setStep(t, i, st.pitch[i] + by, null); else setStep(t, i, null, st.vel[i] + by);
            shown(key, i, i);
        },
        /* a pad: true = taken (rows 1-2 still sound in the DSP: their notes are in its pad map) */
        pad(t, i, on, vel, mods) {
            const st = state(t);
            if (i < 16) {                                        /* rows 1-2: the patch bay's sources (hold one + a step button) */
                const o = setupOutput(i);
                if (o < 0) return true;
                if (on) {
                    if (mods.del) { patch(t, o, -1); mods.used(); return true; }
                    ui.heldOut = o;
                } else if (ui.heldOut === o) letGo(t, true);
                return true;
            }
            const k = i & 7;                                     /* rows 3-4: a step (pitch on top, velocity under it) */
            if (!on) { if (ui.held === k) ui.held = -1; return true; }
            if (mods.copy) {                                     /* Copy + a step, then others: its pitch and velocity onto them (user 2026-12-17) */
                if (ui.copyFrom < 0 || ui.copyFrom === k) { ui.copyFrom = k; ui.msg = { text: "COPY " + (k + 1) + " >", at: io.now() }; }
                else { setStep(t, k, st.pitch[ui.copyFrom], st.vel[ui.copyFrom]); ui.msg = { text: (ui.copyFrom + 1) + " > " + (k + 1), at: io.now() }; }
                return true;
            }
            if (mods.mute) { st.mute[k] = st.mute[k] ? 0 : 1; io.set(t, "df_m" + (k + 1), String(st.mute[k])); mods.used(); return true; }
            ui.held = k; ui.heldUsed = false;
            io.set(t, "df_jump", String(k)); st.pos = k;
            return true;
        },
        /* a step button: a destination. With a source held: its cable there (its own again: pulled); Delete: what's in it pulled */
        step(t, i, on, mods = {}) {
            const st = state(t), di = stepInput(i);
            if (!on || di < 0) return;
            if (mods.del) { const x = st.dest.indexOf(di); if (x >= 0) patch(t, x, -1); mods.used && mods.used(); return; }
            if (ui.heldOut >= 0 && !pointless(ui.heldOut, di)) place(t, ui.heldOut, st.dest[ui.heldOut] === di ? -1 : di);
        },
        arrow(t, dir) { io.set(t, "df_adv", String(dir)); const st = state(t); st.pos = (st.pos + dir + 8) % 8; },
        /* Shift + Play: running: stopped and silent at once, its repeats too; stopped: running */
        run(t) { const st = state(t); io.set(t, st.running ? "df_kill" : "df_run", "1"); st.running = st.running ? 0 : 1; },
        jog(t, d, shift) {
            const st = state(t);
            if (ui.presets) { ui.presets.cursor = Math.max(0, Math.min(ui.presets.rows.length - 1, ui.presets.cursor + Math.sign(d))); return; }
            if (ui.heldOut >= 0) {   /* a source held: its cable's destination (none of the pointless ones) */
                const o = ui.heldOut, list = destinations(o);
                const at = Math.max(0, list.indexOf(st.dest[o]));
                const next = list[Math.max(0, Math.min(list.length - 1, at + Math.sign(d)))];
                if (next === st.dest[o]) return;
                /* passing over another source's destination only borrows it: moving on gives it back (let go there: yours) */
                const was = ui.stolen, holder = next >= 0 ? st.dest.indexOf(next) : -1;
                ui.stolen = holder >= 0 && holder !== o ? { o: holder, i: next } : null;
                place(t, o, next);
                if (was && was.i !== next && st.dest[was.o] < 0) { if (was.i === I_RUN) st.dest[was.o] = I_RUN; else patch(t, was.o, was.i); }   /* (RUN/STOP was only shown: never moved) */
                return;
            }
            if (ui.panel) { ui.panelPage = Math.max(0, Math.min(PANEL.length - 1, ui.panelPage + Math.sign(d))); ui.overlay = null; return; }
        },                                                   /* (no TEMPO on the jog: user 2026-12-18) */
        /* jog click: the presets; in them, load the one picked. true = a sound was loaded */
        click(t, shift = false) {
            if (!ui.presets) { openPresets(t); return false; }
            const r = ui.presets.rows[ui.presets.cursor];
            if (shift || r.kind === "new") { savePreset(t, r); return false; }
            io.set(t, "state", r.kind === "u" ? r.state : presetState(r.i));
            presetOf[t] = r.name;
            forget(t); ui.presets = null;
            if (temps[t]) temps[t].loaded = true;
            return true;
        },
        back() { if (!ui.presets) return false; ui.presets = null; return true; },
        /* the step playing (the DSP's), and whether it runs: true = changed */
        tick(t, touched = -1) {
            if (!cache[t]) { state(t); return !!cache[t]; }
            const st = cache[t], p = io.get(t, "df_pos"), r = io.get(t, "df_running");
            const pos = p === null ? st.pos : Math.round(num(p, st.pos)), running = r === null ? st.running : Math.round(num(r, 1));
            const blink = ui.heldOut >= 0 ? Math.floor(io.now() / BLINK_MS) & 1 : 0;   /* a source held: its destination blinks */
            const blinked = blink !== ui.blink; ui.blink = blink;
            if (blinked) { st.pos = pos; st.running = running; return true; }
            const ovGone = !!ui.overlay && io.now() - ui.overlay.at >= OVERLAY_MS && !(ui.overlay.knob >= 0 && touched === ui.overlay.knob);
            if (ovGone) ui.overlay = null;                        /* (the screen back to the page) */
            if (pos === st.pos && running === st.running && !ovGone) return false;   /* (unchanged) */
            st.pos = pos; st.running = running;
            return true;
        },
        /* ---- lights ---- */
        padColors(t, c) {                                       /* c: { col, dim, octave, held: [32] } */
            const st = state(t), out = new Array(32).fill(C_OFF);
            for (let o = 0; o < NOUT; o++) out[outputPad(o)] = ui.heldOut === o ? C_WHITE : SRC_HUES[o];   /* rows 1-2: the sources in their colours */
            const vel = rowKey() === "vel", row = vel ? 16 : 24, at = vel ? C_TEAL : C_WHITE;   /* the knobs' row lit, the other dark; the step playing */
            for (let k = 0; k < 8; k++)
                out[row + k] = st.mute[k] ? (k === st.pos ? C_DARKGREY : C_OFF)
                    : k === st.pos || c.held[16 + k] || c.held[24 + k] ? at : vel ? velColor(st.vel[k]) : C_PITCH;
            return out;
        },
        stepColors(t, c) {
            const st = state(t), out = new Array(16).fill(C_OFF);
            /* the destinations: free grey, a cable's in its source's colour; a source held: its own blinks, the others dim,
             * the pointless ones dark */
            const h = ui.heldOut, dim = dimHue, put = (i, c2) => { const b = inputStep(i); if (b >= 0) out[b] = c2; };
            for (let i = 0; i < DF_INS.length; i++) put(i, C_DARKGREY);
            for (let o = 0; o < NOUT; o++) if (st.dest[o] >= 0) { const hue = SRC_HUES[o]; put(st.dest[o], h === o ? (ui.blink ? C_OFF : hue) : h < 0 ? hue : dim(hue)); }
            if (h >= 0) for (let i = 0; i < DF_INS.length; i++) if (pointless(h, i)) put(i, C_OFF);
            return out;
        },
        /* g: Moono's drawing calls (clear_screen, print, fill_rect, draw_rect, draw_line, text_width,
         * set_font) and FONT_DEFAULT / FONT_BIG; shift; touched: the knob touched (-1) */
        draw(t, g) {
            const st = state(t), shift = !!g.shift, touched = g.touched === undefined ? -1 : g.touched;
            if (ui.track < 0) ui.track = t;                      /* (the track open at the start: its page kept when left) */
            if (ui.presets) { presetList(g); return; }
            const ov = ui.overlay && (io.now() - ui.overlay.at < OVERLAY_MS || (ui.overlay.knob >= 0 && touched === ui.overlay.knob)) ? ui.overlay : null;
            const onPage = !!ov && /^(vco|vcf|vca)_decay$|^vca_attack$/.test(ov.key) && !!pageDef();   /* (its ramp on the page, its value in its label) */
            if (ov && !onPage && ov.key !== "pitch" && ov.key !== "vel") { overlay(g, st, ov); return; }   /* (a step's: its cell, the bars stay: user) */
            if (ui.heldOut >= 0 && !ov) { patchList(g, st, ui.heldOut); return; }   /* a source held: its destinations */
            if (!pageDef()) {                             /* PITCH / VELOCITY: the two rows, the whole screen */
                const hot = touched >= 0 && touched < 8 ? touched : ov ? ov.step : -1;
                topLine(g, st, hot); steps(g, st, hot); return;
            }
            topLine(g, st); middle(g, st); knobLabels(g, st, shift, onPage ? ov.knob : touched);
        },
    };
}
