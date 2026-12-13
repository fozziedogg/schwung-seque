/*
 * midi.guide (pencilresearch/midi on GitHub, CC BY-SA 4.0): a device's MIDI CC chart, one CSV a
 * device, turned into a seque device (devices.json's form, see devices.mjs). The browser page
 * fetches the CSV and uses this; nothing from midi.guide ships with seque. Self-contained (no
 * imports: the page loads it as it is). Pure, unit-tested.
 *
 * The CSV's columns (midi.guide's CONTRIBUTING): manufacturer, device, section, parameter_name,
 * parameter_description, cc_msb, cc_lsb, cc_min_value, cc_max_value, cc_default_value, nrpn_*,
 * orientation ("0-based" | "centered"), notes, usage ("0-63: Off; 64-127: On", "0~127: -12 to
 * +13 semitones").
 */

export const MG_REPO = "pencilresearch/midi";
export const MG_RAW = "https://raw.githubusercontent.com/" + MG_REPO + "/main/";
export const MG_TREE = "https://api.github.com/repos/" + MG_REPO + "/git/trees/main?recursive=1";

/* seque's limits (devices.mjs) */
const SHORT_MAX = 4, NAME_MAX = 14, DEVICE_NAME_MAX = 12, OPT_MAX = 8, OPTS_MAX = 32, PARAM_MAX = 128;
/* CCs that aren't sound parameters: bank select, and the channel mode messages */
const SKIP_CC = new Set([0, 32, 120, 121, 122, 123, 124, 125, 126, 127]);

const clean = (s, n) => String(s == null ? "" : s).toUpperCase().replace(/[^ -~]/g, "").replace(/\s+/g, " ").trim().slice(0, n);

/* CSV text -> rows of fields (quotes, doubled quotes, commas and line breaks inside quotes). */
export function parseCsv(text) {
    const rows = [];
    let row = [], f = "", q = false;
    const s = String(text).replace(/^﻿/, "");
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (q) {
            if (c === '"' && s[i + 1] === '"') { f += '"'; i++; }
            else if (c === '"') q = false;
            else f += c;
        } else if (c === '"') q = true;
        else if (c === ",") { row.push(f); f = ""; }
        else if (c === "\n" || c === "\r") {
            if (c === "\r" && s[i + 1] === "\n") i++;
            row.push(f); f = "";
            if (row.length > 1 || row[0] !== "") rows.push(row);
            row = [];
        } else f += c;
    }
    if (f !== "" || row.length) { row.push(f); if (row.length > 1 || row[0] !== "") rows.push(row); }
    return rows;
}

/* Rows with a header -> objects by column name. */
export function csvRecords(text) {
    const rows = parseCsv(text);
    if (!rows.length) return [];
    const head = rows[0].map((h) => h.trim().toLowerCase());
    return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] || "").trim()])));
}

/* usage -> what the CC means: choices ({ opts, at }), a range ({ min, max, unit }), or null. */
export function usageValues(usage) {
    const parts = String(usage || "").split(";").map((p) => p.trim()).filter(Boolean);
    if (!parts.length) return null;
    const segs = [];
    for (const p of parts) {
        const m = /^(\d+)\s*(?:([-~])\s*(\d+))?\s*:\s*(.+)$/.exec(p);
        if (!m) return null;
        segs.push({ lo: Number(m[1]), sweep: m[2] === "~", hi: m[3] === undefined ? Number(m[1]) : Number(m[3]), label: m[4].trim() });
    }
    /* one sweep over the whole range, e.g. "0~127: -12 to +13 semitones": a range if it says one */
    if (segs.length === 1 && segs[0].sweep) {
        const r = /(-?\+?\d+(?:\.\d+)?)\s*(?:to|\.\.|–|—)\s*(-?\+?\d+(?:\.\d+)?)\s*([A-Za-z%°]*)/.exec(segs[0].label);
        if (!r) return null;
        const min = Number(r[1]), max = Number(r[2]);
        if (!(min < max)) return null;
        return { min, max, unit: unitOf(r[3]) };
    }
    if (segs.some((g) => g.sweep) || segs.length < 2 || segs.length > OPTS_MAX) return null;
    segs.sort((a, b) => a.lo - b.lo);
    if (segs.some((g, i) => g.lo < 0 || g.lo > 127 || (i && g.lo <= segs[i - 1].lo))) return null;
    return { opts: segs.map((g) => optName(g.label)), at: segs.map((g) => g.lo) };
}
const UNITS = { semitones: "ST", semitone: "ST", semis: "ST", st: "ST", cents: "CT", cent: "CT", ct: "CT", "%": "%", percent: "%", db: "DB", hz: "HZ", khz: "KHZ", ms: "MS", s: "S", sec: "S", seconds: "S", bpm: "BPM", octaves: "OCT", octave: "OCT", oct: "OCT", "°": "DEG", degrees: "DEG" };
function unitOf(u) { const k = String(u || "").toLowerCase(); return UNITS[k] || clean(u, 4); }
function optName(label) {
    const t = clean(label, 40);
    if (t.length <= OPT_MAX) return t;
    return clean(t.split(" ").map((w) => abbr(w)).join(" "), OPT_MAX) || t.slice(0, OPT_MAX);
}

/* ---- names ----
 * A chart's names ("Filter envelope attack", "OSC2 Freq Fine", "Depth LFO 1") read the way you'd
 * write them yourself: a 14-character name (FILT ENV ATK) and a 4-letter knob name (FATK).
 *
 * A name is words: what it belongs to (FILTER, AMP, OSC 2, LFO 1: qualifiers) and what it is
 * (ATTACK: the core). "X amount / depth / time / level" is about X when X is a thing of its own
 * (ENV AMOUNT -> ENV, ATTACK TIME -> ATTACK, KEY AMOUNT -> KEY). The knob name is the qualifiers'
 * initials (numbers kept) then the core as short as it has to be: FATK, AREL, 1OCT, 2FIN, CUT. When
 * two would be the same, the next candidate: another word's letter, a longer form, the core alone;
 * a number last. */

/* Words -> their forms, shortest first (a knob name takes the longest that fits). */
const FORMS = {
    ATTACK: ["A", "AT", "ATK"], DECAY: ["D", "DC", "DEC"], SUSTAIN: ["S", "SU", "SUS"], RELEASE: ["R", "RL", "REL"],
    HOLD: ["H", "HL", "HLD", "HOLD"], DELAY: ["D", "DL", "DLY"], AMOUNT: ["A", "AM", "AMT"], DEPTH: ["D", "DP", "DPT", "DPTH"],
    LEVEL: ["L", "LV", "LVL"], VOLUME: ["V", "VL", "VOL"], CUTOFF: ["C", "CU", "CUT"], RESONANCE: ["R", "RS", "RES"],
    EMPHASIS: ["E", "EM", "EMP", "EMPH"], FREQUENCY: ["F", "FR", "FRQ", "FREQ"], WAVEFORM: ["W", "WV", "WAV", "WAVE"], WAVE: ["W", "WV", "WAV", "WAVE"],
    SHAPE: ["S", "SH", "SHP"], OCTAVE: ["O", "OC", "OCT"], OCTAVES: ["O", "OC", "OCT", "OCTS"], SEMITONE: ["S", "ST", "SEM", "SEMI"],
    COARSE: ["C", "CR", "CRS"], FINE: ["F", "FN", "FIN", "FINE"], TUNE: ["T", "TN", "TUN", "TUNE"], DETUNE: ["D", "DT", "DET"],
    PITCH: ["P", "PT", "PIT", "PTCH"], RATE: ["R", "RT", "RAT", "RATE"], SPEED: ["S", "SP", "SPD"], TIME: ["T", "TM", "TIM", "TIME"],
    SYNC: ["S", "SY", "SYN", "SYNC"], MODE: ["M", "MD", "MOD", "MODE"], TYPE: ["T", "TY", "TYP", "TYPE"], RANGE: ["R", "RG", "RNG"],
    SOURCE: ["S", "SR", "SRC"], DESTINATION: ["D", "DS", "DST", "DEST"], RESET: ["R", "RS", "RST"], TRIGGER: ["T", "TG", "TRG", "TRIG"],
    VELOCITY: ["V", "VL", "VEL", "VELO"], TRACKING: ["T", "TK", "TRK"], KEY: ["K", "KY", "KEY"], GLIDE: ["G", "GL", "GLD", "GLID"],
    PORTAMENTO: ["P", "PT", "POR", "PORT"], DRIVE: ["D", "DR", "DRV", "DRIV"], DISTORTION: ["D", "DS", "DST", "DIST"], NOISE: ["N", "NS", "NOI", "NOIS"],
    FEEDBACK: ["F", "FB", "FBK", "FDBK"], MIX: ["M", "MX", "MIX"], PAN: ["P", "PN", "PAN"], SEND: ["S", "SN", "SND", "SEND"], WIDTH: ["W", "WD", "WID"],
    REVERB: ["R", "RV", "REV", "VERB"], CHORUS: ["C", "CH", "CHO", "CHOR"], PHASER: ["P", "PH", "PHS", "PHAS"], FLANGER: ["F", "FL", "FLN", "FLNG"],
    START: ["S", "ST", "STR", "STRT"], END: ["E", "EN", "END"], LENGTH: ["L", "LN", "LEN"], POSITION: ["P", "PS", "POS"],
    DENSITY: ["D", "DN", "DNS", "DENS"], SIZE: ["S", "SZ", "SIZ", "SIZE"], DAMPING: ["D", "DM", "DMP", "DAMP"], GAIN: ["G", "GN", "GN", "GAIN"],
    BALANCE: ["B", "BL", "BAL"], TIMBRE: ["T", "TB", "TMB", "TMBR"], COLOR: ["C", "CL", "COL", "COLR"], COLOUR: ["C", "CL", "COL", "COLR"],
    HARMONICS: ["H", "HR", "HRM", "HARM"], SLOPE: ["S", "SL", "SLP"], ON: ["ON"], LEGATO: ["L", "LG", "LEG", "LEGA"], LATCH: ["L", "LT", "LTC", "LTCH"],
    RATIO: ["R", "RT", "RAT", "RTIO"], PHASE: ["P", "PH", "PHS"], MULTIPLIER: ["M", "ML", "MLT", "MULT"], BRIGHTNESS: ["B", "BR", "BRT", "BRIT"],
    PW: ["P", "PW"], ENV: ["E", "EN", "ENV"], LFO: ["L", "LF", "LFO"], OSC: ["O", "OS", "OSC"], FILTER: ["F", "FL", "FLT", "FILT"], AMP: ["A", "AM", "AMP"],
    MOD: ["M", "MD", "MOD"], ARP: ["A", "AR", "ARP"], SUB: ["S", "SB", "SUB"], VCA: ["A", "AM", "AMP"], LP: ["L", "LP", "LPF"], HP: ["H", "HP", "HPF"],
    BP: ["B", "BP", "BPF"], WHEEL: ["W", "WH", "WHL", "WHEL"], BEND: ["B", "BN", "BND", "BEND"], PEDAL: ["P", "PD", "PDL", "PEDL"], MASTER: ["M", "MS", "MST", "MSTR"],
};
/* Spellings -> one word (before anything else). */
const SAME = {
    ENVELOPE: "ENV", ENVELOPES: "ENV", EG: "ENV", OSCILLATOR: "OSC", OSCILLATORS: "OSC", OSCS: "OSC", AMPLIFIER: "AMP", AMPL: "AMP", AMPLITUDE: "AMP",
    VCF: "FILTER", FLT: "FILTER", FILT: "FILTER", KEYBOARD: "KEY", KBD: "KEY", KB: "KEY", FREQ: "FREQUENCY", RESO: "RESONANCE", RES: "RESONANCE",
    CUT: "CUTOFF", ATK: "ATTACK", DEC: "DECAY", SUS: "SUSTAIN", REL: "RELEASE", AMT: "AMOUNT", LVL: "LEVEL", VOL: "VOLUME", WAV: "WAVE",
    ARPEGGIATOR: "ARP", MODULATION: "MOD", VEL: "VELOCITY", TRK: "TRACKING", DEST: "DESTINATION", DST: "DESTINATION", SRC: "SOURCE",
    PORTA: "PORTAMENTO", OCT: "OCTAVE", SEMITONES: "SEMITONE", SEMI: "SEMITONE", SEMIS: "SEMITONE", DIST: "DISTORTION", OVERDRIVE: "DRIVE", TRIG: "TRIGGER",
    DLY: "DELAY", REV: "REVERB", FB: "FEEDBACK", COLOR: "COLOUR",
};
/* Two words that are one thing. */
const PHRASES = [[/\bPULSE ?WIDTH\b/g, "PW"], [/\bLOW ?PASS\b/g, "LP"], [/\bHIGH ?PASS\b/g, "HP"], [/\bBAND ?PASS\b/g, "BP"],
    [/\bON ?\/? ?OFF\b/g, "ON"], [/\bKEY TRACK\b/g, "KEY TRACKING"], [/\bMOD ?WHEEL\b/g, "MODWHEEL"], [/\bPITCH ?BEND\b/g, "PITCHBEND"], [/\bHARD SYNC\b/g, "SYNC"]];
FORMS.MODWHEEL = ["M", "MW", "MWH", "MWHL"]; FORMS.PITCHBEND = ["P", "PB", "PB", "BEND"];
/* Long forms for the 14-character name. */
const LONG = { FREQUENCY: "FREQ", RESONANCE: "RES", ATTACK: "ATK", DECAY: "DEC", SUSTAIN: "SUS", RELEASE: "REL", AMOUNT: "AMT", LEVEL: "LVL",
    VOLUME: "VOL", VELOCITY: "VEL", TRACKING: "TRK", DESTINATION: "DEST", SOURCE: "SRC", PORTAMENTO: "PORTA", DISTORTION: "DIST", FEEDBACK: "FDBK",
    OCTAVE: "OCT", SEMITONE: "SEMI", MODWHEEL: "MOD WHEEL", PITCHBEND: "BEND", TRIGGER: "TRIG", POSITION: "POS", MULTIPLIER: "MULT",
    DETUNE: "DETUNE", WAVEFORM: "WAVE", FILTER: "FILT", BRIGHTNESS: "BRIGHT", HARMONICS: "HARM", COARSE: "COARSE", DENSITY: "DENS" };
/* "X amount" is about X when X is one of these */
const THINGS = new Set(["UP", "DOWN", "ENV", "KEY", "VELOCITY", "MOD", "LFO", "ATTACK", "DECAY", "SUSTAIN", "RELEASE", "HOLD", "DELAY", "GLIDE", "PORTAMENTO",
    "TRACKING", "NOISE", "DRIVE", "FEEDBACK", "REVERB", "CHORUS", "SUB", "PW", "MODWHEEL", "PITCHBEND", "PITCH", "DETUNE", "BEND", "PEDAL"]);
const SUFFIX = new Set(["AMOUNT", "DEPTH", "TIME", "LEVEL", "INTENSITY"]);
/* the noun a number belongs to ("LFO 1", "OSC 2", "MOD 3") */
const NUMBERED = new Set(["OSC", "LFO", "ENV", "MOD", "FX", "FILTER", "AMP", "SEQ", "SLOT", "MACRO", "OP", "OPERATOR", "VOICE", "PART", "LAYER", "SEND"]);
const DROP = new Set(["THE", "OF", "AND", "A", "TO", "FOR", "IN", "PARAMETER", "PARAM", "PARAMETERS", "CONTROL", "CC", "MANUAL"]);
/* a bare core is clear on its own with these qualifiers (FILTER CUTOFF -> CUT) */
const SELF = { CUTOFF: ["FILTER", "LP"], RESONANCE: ["FILTER", "LP"], EMPHASIS: ["FILTER"], FREQUENCY: ["FILTER", "LP"], DRIVE: ["FILTER"], GLIDE: [], PORTAMENTO: [] };

/* A name -> its words: spellings made one, "OSC1" -> OSC 1, "DEPTH LFO 1" -> LFO 1 DEPTH, fillers out. */
export function nameWords(name) {
    let t = String(name || "").toUpperCase().replace(/\(([^)]*)\)/g, " $1 ").replace(/[^A-Z0-9 ]+/g, " ");
    t = t.replace(/\b([A-Z]{2,})(\d{1,2})\b/g, "$1 $2");
    let w = t.split(/\s+/).filter(Boolean).map((x) => SAME[x] || x).join(" ");
    for (const [re, to] of PHRASES) w = w.replace(re, to);
    let words = w.split(" ").filter((x) => x && !DROP.has(x));
    /* "DEPTH LFO 1": the numbered thing first */
    const n = words.length;
    if (n >= 3 && /^\d+$/.test(words[n - 1]) && NUMBERED.has(words[n - 2])) words = [words[n - 2], words[n - 1], ...words.slice(0, n - 2)];
    return words.filter((x, i) => i === 0 || x !== words[i - 1]);   /* "OSC OSC 1" */
}
function form(word, room) {
    const f = FORMS[word];
    if (f) { for (let i = f.length - 1; i >= 0; i--) if (f[i].length <= room) return f[i]; return f[0].slice(0, room); }
    if (/^\d+$/.test(word)) return word.slice(0, room);
    if (word.length <= room) return word;
    return (word[0] + word.slice(1).replace(/[AEIOU]/g, "")).slice(0, room);
}
/* A name's 4-letter candidates, best first. */
export function shortNames(name, section = "", { bareNumbers = false } = {}) {
    let words = nameWords(name);
    if (!words.length) return ["P"];
    /* the section says whose it is when the name doesn't ("Attack" in "Filter envelope") */
    const sec = nameWords(section).filter((x) => FORMS[x] && ["FILTER", "AMP", "VCA", "LFO", "MOD", "OSC", "ENV", "ARP", "LP", "HP"].includes(x) || /^\d+$/.test(x));
    const owners = sec.filter((x) => !words.includes(x));
    let core = words[words.length - 1], quals = words.slice(0, -1);
    if (SUFFIX.has(core) && quals.length && THINGS.has(quals[quals.length - 1])) { core = quals[quals.length - 1]; quals = quals.slice(0, -1); }
    if (core === "ON" && quals.length) {                     /* a switch: GLIDE ON -> GLON (GLID is the glide knob's) */
        const x = quals[quals.length - 1], before = quals.slice(0, -1).filter((q) => !/^\d+$/.test(q));
        const firsts = before.length ? [form(before[0], 1) + form(x, 1) + "ON"] : [];   /* LP VEL ON -> LVON */
        return [...new Set([...firsts, form(x, 2) + "ON", form(x, 4), form(x, 3) + "O"])].map((c) => c.slice(0, SHORT_MAX));
    }
    const out = [];
    const add = (s) => { s = s.slice(0, SHORT_MAX); if (s && !out.includes(s)) out.push(s); };
    /* the qualifiers as letters: numbers whole, words their first letter; ENV quiet beside another */
    const code = (qs) => {
        const loud = qs.filter((q) => !(q === "ENV" && qs.some((o) => o !== "ENV" && !/^\d+$/.test(o))));
        const parts = loud.map((q, i) => (/^\d+$/.test(q) ? q : bareNumbers && /^\d+$/.test(loud[i + 1] || "") && NUMBERED.has(q) ? "" : form(q, 1)));
        return parts.join("");
    };
    /* the qualifiers then the core; room left over: the first qualifier longer (PITCH BEND UP -> PBUP) */
    const withCore = (c) => {
        const head = c.length >= SHORT_MAX ? c.slice(0, SHORT_MAX - 1) : c, tail = form(core, SHORT_MAX - head.length);
        const spare = SHORT_MAX - head.length - tail.length, q0 = quals[0];
        if (spare > 0 && /^[A-Z]$/.test(head) && q0 && !/^\d+$/.test(q0)) return form(q0, 1 + spare) + tail;
        return head + tail;
    };
    const all = [...owners, ...quals];
    if (SELF[core] && all.every((q) => SELF[core].includes(q))) add(form(core, SHORT_MAX));
    if (!quals.length && !owners.length) add(form(core, SHORT_MAX));
    if (quals.length) {
        add(withCore(code(quals)));
        if (quals.length > 1) { add(withCore(code(quals.slice(-1)))); add(withCore(code(quals.slice(0, 1)))); add(withCore(code(quals.slice(-2)))); }
        add(form(quals[quals.length - 1], 2) + form(core, 2));
    }
    if (owners.length) add(withCore(code([...owners, ...quals])));
    add(form(core, SHORT_MAX));
    if (quals.length) add(form(quals[0], 1) + form(core, 3).slice(0, 2) + form(quals[quals.length - 1], 1));
    return out;
}
/* The first candidate of each not taken (then one with a number). */
function pickShort(cands, taken) {
    for (const c of cands) if (!taken.has(c)) { taken.add(c); return c; }
    const base = cands[0] || "P";
    for (let n = 2; ; n++) { const d = String(n), s = base.slice(0, SHORT_MAX - d.length) + d; if (!taken.has(s)) { taken.add(s); return s; } }
}
export function shortName(name, section, opts) { return shortNames(name, section, opts)[0]; }

/* A name to 14 characters: the usual short forms, then ENV beside another word out, then the
 * longest words shortened, then whole words off the end. */
export function longName(name, section = "") {
    let words = nameWords(name);
    const OWNERS = ["FILTER", "AMP", "LFO", "OSC", "ARP", "ENV", "MOD", "LP", "HP"];
    if (!words.some((x) => OWNERS.includes(x))) {                /* "Attack time" in the Filter section: FILT ATK TIME */
        const owner = nameWords(section).find((x) => OWNERS.includes(x));
        if (owner) words = [owner, ...words];
    }
    words = words.map((x) => LONG[x] || x);
    const fit = () => words.join(" ").length <= NAME_MAX;
    if (!fit() && words.length > 2) words = words.filter((x, i) => x !== "ENV" || i === words.length - 1);
    if (!fit()) words = words.reduce((o, x) => { if (/^\d+$/.test(x) && o.length && NUMBERED.has(o[o.length - 1])) o[o.length - 1] += x; else o.push(x); return o; }, []);
    while (!fit()) {
        let at = -1;
        words.forEach((x, i) => { if (!/^\d+$/.test(x) && x.length > 4 && (at < 0 || x.length > words[at].length)) at = i; });
        if (at < 0) break;
        words[at] = form(words[at], 4);
    }
    while (!fit() && words.length > 1) words.pop();
    return words.join(" ").slice(0, NAME_MAX).trim();
}
function abbr(w) { return form(SAME[w] || w, 4); }

/* The 8 knobs a track starts on: the usual suspects if it has them, then the first parameters. */
/* (matched against the 14-character names, so the short forms too: "FILTER RES") */
const FAVOURITES = [/CUTOFF|\bCUT\b|\b(FILT|FILTER|LP|VCF) FREQ|^FREQ/, /RESON|\bRES\b|EMPH|\bQ\b/, /\b(FILT|FILTER|LP|VCF) ENV( AMT)?$|^ENV (AMT|DEPTH|DPTH)$|CONTOUR/,
    /ATTACK|\bATK\b/, /DECAY|\bDEC\b/, /RELEASE|\bREL\b/, /LFO.*(RATE|SPEED|SPD)|^RATE/, /DRIVE|\bDRV\b|DIST/, /DETUNE|\bDET\b/,
    /VOLUME|\bVOL\b|LEVEL|\bLVL\b/];

/* ---- a chart's rows ---- */
/* The channel a row names in its notes ("Channel 16", "ch. 3"), 1-16, else 0 (the track's). */
export function notesChannel(notes) {
    const m = /\bch(?:annel|\.)?\s*(\d{1,2})\b/i.exec(String(notes || ""));
    const ch = m ? Number(m[1]) : 0;
    return ch >= 1 && ch <= 16 ? ch : 0;
}
const sectionOf = (r) => String(r.section || "").trim() || "OTHER";
/* The rows seque can use: a CC (no bank select / mode messages), a name, not reserved; each with
 * its channel and key ("cc/ch"); a CC + channel twice in one section: the first. */
function usableRows(recs) {
    const out = [], seen = new Set();
    let skipped = 0;
    for (const r of recs) {
        const cc = r.cc_msb === "" ? NaN : Number(r.cc_msb), ch = notesChannel(r.notes), sec = sectionOf(r);
        const key = cc + "/" + ch;
        if (!Number.isInteger(cc) || cc < 0 || cc > 127 || SKIP_CC.has(cc) || !r.parameter_name || /^reserved$/i.test(sec) || seen.has(sec + "|" + key)) { skipped++; continue; }
        seen.add(sec + "|" + key);
        out.push({ r, cc, ch, key, sec });
    }
    return { rows: out, skipped };
}

/* A chart's sections, in its order: [{ name, n, clash: [other sections sharing a CC + channel] }],
 * and a first pick: every section that shares nothing with one picked before it (one of each set
 * of alternatives: DISC of DISC / TAPE / POLY), a "General" one first if the chart has one. */
export function midiguideSections(csvText) {
    const recs = csvRecords(csvText), first = recs[0] || {};
    const { rows } = usableRows(recs);
    const order = [], keys = new Map();
    for (const x of rows) { if (!keys.has(x.sec)) { keys.set(x.sec, new Set()); order.push(x.sec); } keys.get(x.sec).add(x.key); }
    const shares = (a, b) => { for (const k of keys.get(a)) if (keys.get(b).has(k)) return true; return false; };
    const sections = order.map((name) => ({ name, n: keys.get(name).size, clash: order.filter((o) => o !== name && shares(name, o)) }));
    const pick = [];
    const byPreference = [...order.filter((n) => /\bgeneral\b/i.test(n)), ...order.filter((n) => !/\bgeneral\b/i.test(n))];
    for (const n of byPreference) if (!pick.some((p) => shares(n, p))) pick.push(n);
    return { maker: first.manufacturer || "", model: first.device || "", sections, pick: order.filter((n) => pick.includes(n)) };
}
/* Sections that share a CC + channel among those picked: [[a, b], ...]. */
export function sectionClashes(info, picked) {
    const out = [];
    for (const s of info.sections) if (picked.includes(s.name)) for (const o of s.clash) if (picked.includes(o) && s.name < o) out.push([s.name, o]);
    return out;
}
/* A name for a profile from these sections: the model, and the alternative picked if there is one
 * ("S4 DISC"; a General one doesn't count). */
export function profileName(info, picked) {
    /* an alternative: one of 3 or more sections that all share CCs with each other (DISC / TAPE / POLY) */
    const by = new Map(info.sections.map((s) => [s.name, s]));
    const family = (s) => s.clash.length >= 2 && s.clash.every((a) => s.clash.every((b) => a === b || by.get(a).clash.includes(b)));
    const alt = info.sections.find((s) => picked.includes(s.name) && family(s) && !/\bgeneral\b/i.test(s.name));
    const tail = alt ? alt.name.replace(/^[^:]*:\s*/, "") : "";
    return clean((info.model || "DEVICE") + (tail ? " " + tail : ""), DEVICE_NAME_MAX);
}

/* A device's CSV -> its devices.json entry ({ name, params, knobs }) and what was left out.
 * opts.sections: only these (midiguideSections); two rows on one CC + channel: the first. */
export function midiguideDevice(csvText, opts = {}) {
    const recs = csvRecords(csvText);
    const first = recs[0] || {};
    const maker = first.manufacturer || opts.manufacturer || "", model = first.device || opts.device || "";
    const name = clean(opts.name || model || maker || "DEVICE", DEVICE_NAME_MAX);
    const params = [], shorts = new Set(), names = new Set(), keys = new Set(), want = [];
    let { rows, skipped } = usableRows(recs);
    if (Array.isArray(opts.sections)) { const n = rows.length; rows = rows.filter((x) => opts.sections.includes(x.sec)); skipped += n - rows.length; }
    /* the numbered kinds of thing (OSC 1, LFO 2): just one kind, and the knob names keep only the number (1OCT) */
    const kinds = new Set();
    for (const { r } of rows) { const w = nameWords(r.parameter_name); w.forEach((x, i) => { if (/^\d+$/.test(x) && NUMBERED.has(w[i - 1])) kinds.add(w[i - 1]); }); }
    const bareNumbers = kinds.size <= 1;
    for (const { r, cc, ch, key } of rows) {
        if (keys.has(key) || params.length >= PARAM_MAX) { skipped++; continue; }
        keys.add(key);
        let pname = longName(r.parameter_name, r.section);
        if (names.has(pname) && r.section) pname = longName(r.section + " " + r.parameter_name);   /* "Attack" twice: whose */
        names.add(pname);
        const v = usageValues(r.usage) || (/^cent/i.test(r.orientation || "") ? { bi: true } : null);
        const def = r.cc_default_value === "" ? NaN : Number(r.cc_default_value);
        const vals = v ? { ...v } : {};
        if (Number.isInteger(def) && def >= 0 && def <= 127) vals.def = def;
        if (String(r.section || "").trim()) vals.sec = clean(r.section, 24);   /* kept: "SPEED" under DISC, "LEVEL" under MIX */
        const row = ["", pname, cc];
        if (ch) row.push(ch);
        if (Object.keys(vals).length) row.push(vals);
        params.push(row);
        want.push(shortNames(r.parameter_name, r.section, { bareNumbers }));
    }
    /* knob names: switches (… ON) choose last, so GLIDE's name goes to the glide knob */
    const order = params.map((_, i) => i), isSwitch = (i) => /ON$/.test(want[i][0]) && want[i][0].length > 2 && /\bON$/.test(nameWords(params[i][1]).join(" "));
    order.sort((a, b) => (isSwitch(a) ? 1 : 0) - (isSwitch(b) ? 1 : 0) || a - b);
    for (const i of order) params[i][0] = pickShort(want[i], shorts);
    /* starting knobs: the usual suspects on the track's channel, then the first parameters */
    const knobs = [], own = params.filter((p) => typeof p[3] !== "number");
    for (const re of FAVOURITES) {
        const hit = own.find((p) => re.test(p[1]) && !knobs.includes(p[0]));
        if (hit && knobs.length < 8) knobs.push(hit[0]);
    }
    for (const p of [...own, ...params]) { if (knobs.length >= 8) break; if (!knobs.includes(p[0])) knobs.push(p[0]); }
    return { device: { name, params, knobs }, skipped, maker, model };
}

/* GitHub's file list for the repository -> [{ maker, model, path }] (the CSVs), sorted. */
export function midiguideIndex(treeJson) {
    let t;
    try { t = typeof treeJson === "string" ? JSON.parse(treeJson) : treeJson; } catch (_e) { return []; }
    const out = [];
    for (const e of (t && Array.isArray(t.tree) ? t.tree : [])) {
        if (e.type !== "blob" || !/\.csv$/i.test(e.path)) continue;
        const parts = e.path.split("/");
        if (parts.length !== 2 || /^template/i.test(parts[1])) continue;
        out.push({ maker: parts[0], model: parts[1].replace(/\.csv$/i, ""), path: e.path });
    }
    return out.sort((a, b) => a.maker.localeCompare(b.maker) || a.model.localeCompare(b.model));
}
export function midiguideUrl(path) { return MG_RAW + path.split("/").map(encodeURIComponent).join("/"); }
