/*
 * Macros on Moono's screen. The plugin owns them (src/plugin.c, "macro"); this reads and writes
 * their definitions and draws them. Pure.
 *
 *   macroN     "d|NAME|key:depth[:u]|..."   Delta: the knob is centred; each target is offset by up
 *                                           to +-depth on top of the sound (u: right half only)
 *              "v|VEL>|key", "k|KEY>|key"   each note's velocity / its distance from middle C pushes
 *                                           one control (VEL_DESTS) by up to its whole range
 *              (the set is fixed: 1-2 BRIT LEN, 3-4 none, 5-6 VEL>, 7-8 KEY>; only VEL> and
 *              KEY>'s control changes, by Shift + turn)
 *   macroN_v   the knob, -5..5 (centre: none)
 *
 * Depths are in panel units (pages.mjs). ("a|NAME|key:from:to|..": absolute, 0..10, not used now.)
 */
import { PARAMS, range, engineValue, PITCH_KEYS, pitchAmount } from "./pages.mjs";

export const MACRO_T = 6;           /* (most controls a delta macro moves) */
export const FACTORY_LABELS = ["BRIT", "LEN", "", "", "VEL>", "VEL>", "KEY>", "KEY>"];   /* (THIK gone 2026-12-14: Drive does it) */
const LONG = { BRIT: "Brightness", LEN: "Length", THIK: "Thickness", MOVE: "Movement" };
/* what VEL> and KEY> may push (the plugin's VEL_DESTS): not the filter's cutoff or the amp (VELF, VELA, KTRK) */
export const VEL_DESTS = ["contour", "emphasis", "pitch", "osc2_tune", "pw", "osc2_lvl", "noise_lvl", "drive", "glide", "lfo_rate", "lfo_pitch", "osc2_ffm", "f_decay", "a_decay"];
const EMPTY = { mode: "", name: "", targets: [] };

export function parseMacro(str) {
    if (!str) return { ...EMPTY, targets: [] };
    if (!str.includes("|")) {                          /* a bare key (0.6): its whole range */
        const prm = PARAMS[str];
        if (!prm) return { ...EMPTY, targets: [] };
        const [lo, hi] = range(prm);
        return { mode: "a", name: "", targets: [{ key: str, a: lo, b: hi, up: false }] };
    }
    const [m, name, ...ts] = str.split("|");
    const mode = m === "d" || m === "a" || m === "v" || m === "k" ? m : "";
    if (!mode) return { ...EMPTY, targets: [] };
    const targets = [];
    if (mode === "v" || mode === "k") {                /* one control, from the list */
        const key = ts.find((k) => VEL_DESTS.includes(k));
        return { mode, name: name || "", targets: key ? [{ key, a: 0, b: 0, up: false }] : [] };
    }
    for (const t of ts) {
        const [key, a, b] = t.split(":");
        if (!PARAMS[key]) continue;
        targets.push(mode === "d" ? { key, a: Number(a) || 0, b: 0, up: b === "u" } : { key, a: Number(a) || 0, b: Number(b) || 0, up: false });
    }
    return { mode, name: name || "", targets };
}

const num = (x) => String(Math.round(x * 1000) / 1000);
export function formatMacro(m) {
    if (!m || !m.mode) return "";
    if (m.mode === "v" || m.mode === "k") return [m.mode, m.name, ...m.targets.slice(0, 1).map((t) => t.key)].join("|");
    const ts = m.targets.map((t) => m.mode === "d" ? `${t.key}:${num(t.a)}${t.up ? ":u" : ""}` : `${t.key}:${num(t.a)}:${num(t.b)}`);
    return [m.mode, m.name, ...ts].join("|");
}

/* the label under the knob, and the name its screen shows */
export function macroLabel(m) {
    if (!m.mode) return "";
    if (m.name) return m.name.slice(0, 4);
    return m.targets.length ? PARAMS[m.targets[0].key].label : "--";
}
function macroName(m, i) {
    if (m.mode === "v" || m.mode === "k") {
        const w = m.mode === "v" ? "Vel" : "Key";
        return m.targets.length ? `${w} > ${PARAMS[m.targets[0].key].name}` : `${w} > --`;
    }
    if (LONG[m.name]) return LONG[m.name];
    if (m.name) return m.name;
    return m.targets.length === 1 ? PARAMS[m.targets[0].key].name : `Macro ${i + 1}`;
}

const signed = (x, d) => { const t = Math.abs(x).toFixed(d); return `${Number(t) === 0 ? "" : x > 0 ? "+" : "-"}${t}`; };

/* Each macro as a control the screen knows (PARAMS.macro1..8): kind, value text, colour, picture.
 * io is the key its knob reads and writes. */
export function registerMacro(i, m) {
    const key = `macro${i + 1}`;
    if (!m.mode) { delete PARAMS[key]; return; }
    const pick = m.mode === "v" || m.mode === "k";
    const first = !pick && m.targets.find((t) => PARAMS[t.key].graph);
    PARAMS[key] = {
        key, io: `${key}_v`, macro: i, def: m,
        label: macroLabel(m), name: macroName(m, i),
        kind: m.mode === "a" ? "dial" : "bipolar",
        fmt: pick ? (e) => (m.targets[0] && PITCH_KEYS.includes(m.targets[0].key) && Math.abs((e - 0.5) * 10) >= 0.05
                             ? pitchAmount((e - 0.5) * 10) : signed((e - 0.5) * 10, 1) || "0")   /* (a pitch: what it moves) */
            : m.mode !== "a" ? (e) => signed((e - 0.5) * 10, 1) || "0" : (e) => (e * 10).toFixed(1),
        opts: null, graph: first ? "macro" : null, color: "key",   /* every macro purple (BRIT and LEN too, user 2026-12-18) */
        offAtZero: true,                            /* at centre (or 0): crossed out */
        dest: pick && m.targets[0] ? m.targets[0].key : null,   /* VEL>, KEY>: Shift shows / turns it */
    };
}

/* A control's value as the engine plays it: the sound as set plus every delta macro (panel units). */
export function liveValue(key, values, macros, mvals) {
    let v = values[key];
    if (v === undefined || v === null || !isFinite(v)) return v;
    const prm = PARAMS[key];
    for (let j = 0; j < macros.length; j++) {
        const m = macros[j], amt = (mvals[j] || 0) / 5;
        if (m.mode !== "d" || !amt) continue;
        for (const t of m.targets) if (t.key === key && !(t.up && amt < 0)) v += t.a * amt;
    }
    if (!prm) return v;
    const [lo, hi] = range(prm);
    v = Math.min(hi, Math.max(lo, v));
    return prm.kind === "enum" ? Math.round(v) : v;
}

/* ev(key) for the pictures: engine units of the live value */
export function liveEv(st) {
    return (k) => {
        const p = PARAMS[k];
        const v = liveValue(k, st.values, st.macros || [], st.mvals || []);
        return p && v !== undefined && v !== null && isFinite(v) ? engineValue(p, v) : 0;
    };
}

