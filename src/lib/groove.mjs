/* GROOVE (user 2026-12-04): a timing / velocity feel per 16th, up to 2 bars,
 * that plays instead of Swing on steps (Notes, Chords, Drum kits). The engine
 * applies it (engine.c groove_apply), scaled by the amount and each drum's
 * ROLE (TIGHT never moves).
 *
 * A groove: { name, len (16ths, 1..32), nud[len] (24ths of a 16th, either
 * way), vel[len] (velocity offset, 0 or less: the accents) }.
 *
 * Where they come from: grooves.json beside the projects on the Move, made on
 * a computer from your own Ableton Live grooves (scripts/grooves.mjs reads the
 * XML .agr files). seque's own, below, are made for it and always listed
 * too (user 2026-12-05: more techno). Theirs only move notes late (or not
 * at all), so Arp / Euclid / Gen / GEARS, which can't play early, get all of it. */

export const GROOVE_LEN = 32;
export const GROOVE_MAX = 16;              /* grooves.json's, at most (seque's own come on top) */
export const GROOVE_FILE = "grooves.json";
const NUDGE_MAX = 23;
export const NAME_MAX = 18;
/* SWING: one of the grooves (user 2026-12-04), the engine's classic swing:
 * every second 16th late, its Amount the swing itself (50..75%), on every track (Arp, Euclid, Gen, GEARS too). */
export const SWING_GROOVE = "SWING";

/* A groove from a function of the 16th (0..len-1): [nudge, velocity offset]. */
function made(name, f, len = 16) {
    const nud = [], vel = [];
    for (let i = 0; i < len; i++) { const [n, v] = f(i); nud.push(n); vel.push(v); }
    return { name, len, nud, vel };
}
const odd = (i) => i & 1, offbeat8 = (i) => i % 4 === 2;
/* A 16th's place in its beat: 0 the beat, 1 "e", 2 "and", 3 "a". Each groove: [beat, e, and, a]. */
const per = (nud, vel) => (i) => [nud[i % 4], vel[i % 4]];
/* GHOST 2-STEP: two bars, each beat (b, 0..7) a little different, as if placed
 * by hand. Beats 2 and 4 (the snare) a touch late and full; beat 3 softer (the
 * 2-step kick skips it); "e" and "a" well late (about 62-66%) and quiet,
 * ghosts; the "and" just behind. Late only. */
function ghost2step(i) {
    const b = i >> 2, q = i % 4;
    const E = [8, 9, 7, 10, 8, 10, 7, 9], A = [9, 11, 8, 10, 10, 8, 11, 9], N = [1, 2, 3, 1, 2, 1, 3, 2];
    const EV = [-42, -36, -46, -38, -44, -34, -40, -48], AV = [-30, -24, -34, -26, -32, -22, -36, -28], NV = [-14, -20, -10, -18, -12, -22, -16, -10];
    if (q === 0) return b & 1 ? [b < 4 ? 2 : 3, 0] : [0, b % 4 === 2 ? -10 : 0];
    return q === 1 ? [E[b], EV[b]] : q === 2 ? [N[b], NV[b]] : [A[b], AV[b]];
}
export const BUILTIN_GROOVES = [
    /* ---- techno (user 2026-12-05; the list slimmed and names cut the same day). Nudges: 24ths of a 16th, about 5 ms at 125 BPM ---- */
    made("DRIVE", per([0, 0, 0, 0], [0, -20, -4, -14])),                 /* straight; 16th hats with weight on the beat and the "and" */
    made("ROLL", per([0, 2, 0, 2], [0, -24, -8, -16])),                  /* the in-between 16ths a hair late: rolling */
    made("OFFBEAT", per([0, 0, 0, 0], [-10, -30, 0, -30])),              /* the "and" on top: open-hat pump */
    made("GALLOP", per([0, 0, 0, 1], [0, -36, -4, -10])),                /* x.xx: the galloping hat / bass */
    made("SHUFFLE", per([0, 5, 1, 5], [0, -22, -6, -16])),               /* a light shuffle, about 58% */
    made("TECH HOUSE", per([0, 7, 0, 7], [-4, -30, 0, -20])),            /* deeper swing, the "and" accented, about 61% */
    made("DUB DRAG", (i) => [[0, 3, 2, 4][i % 4] + (i >= 16 && i % 4 ? 1 : 0), [0, -20, -10, -16][i % 4]], 32),   /* everything off the beat sits back, more in bar 2 */
    made("HYPNO 3", (i) => [i % 3 === 2 ? 1 : 0, i % 3 ? -24 : 0], 3),    /* an accent every 3 16ths: it rolls across the bar */
    made("HYPNO 5", (i) => [0, i % 5 ? -22 : 0], 5),                      /* every 5: a longer cycle */
    made("GHOST 2-STEP", ghost2step, 32),                                 /* dusty UK garage: a deep uneven shuffle, ghosts, late snares (user 2026-12-05) */
];

/* Names a saved project may still have (user 2026-12-05: the list slimmed, names cut): what they are now.
 * Your own grooves.json's too (the Ableton ones, renamed there). Gone ones not here: OFF. */
export const GROOVE_RENAMED = {
    "TECHNO DRIVE": "DRIVE", "TECHNO ROLL": "ROLL", "OFFBEAT HAT": "OFFBEAT", "MINIMAL SHUFFLE": "SHUFFLE",
    "TECH HOUSE SWING": "TECH HOUSE", "DUB TECHNO DRAG": "DUB DRAG", "HYPNO 3S": "HYPNO 3", "HYPNO 5S": "HYPNO 5",
    "HOUSE SUBTLE SWUNG": "HOUSE", "UK GARAGE": "GARAGE", "HIP HOP BOOM BAP": "BOOM BAP", "HIP HOP WONKY": "WONKY",
    "FUNK LATE ON THE": "FUNK", "SWING MPC 3000 61": "SWING", "SWING SP 1200 63": "SWING",
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* A groove as written in grooves.json: kept only if it makes sense. */
export function validGroove(g) {
    if (!g || typeof g.name !== "string" || !g.name) return null;
    const len = Math.trunc(Number(g.len));
    if (!(len >= 1 && len <= GROOVE_LEN) || !Array.isArray(g.nud) || !Array.isArray(g.vel)) return null;
    const num = (a, i, lo, hi) => clamp(Math.round(Number(a[i]) || 0), lo, hi);
    const nud = [], vel = [];
    for (let i = 0; i < len; i++) { nud.push(num(g.nud, i, -NUDGE_MAX, NUDGE_MAX)); vel.push(num(g.vel, i, -127, 0)); }
    return { name: g.name.slice(0, NAME_MAX).toUpperCase(), len, nud, vel };
}

/* The grooves to choose from, A-Z: grooves.json's (up to GROOVE_MAX) and seque's own (user 2026-12-05: always; a name in both: yours). */
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
export function grooveList(text) {
    let got = [];
    try { const j = JSON.parse(text); got = (Array.isArray(j) ? j : j && j.grooves) || []; } catch (_e) { got = []; }
    const list = got.map(validGroove).filter(Boolean).slice(0, GROOVE_MAX);
    const names = new Set(list.map((g) => g.name));
    return list.concat(BUILTIN_GROOVES.filter((g) => !names.has(g.name))).sort(byName);
}

/* The engine's commands for a groove (null: none) at an amount (0..100); mel: MEL tracks too (else drums only). */
export function grooveCommands(g, amount, mel = 1) {
    if (!g) return [["grv", [0, amount, 16, mel ? 1 : 0]]];
    const pad = (a) => Array.from({ length: GROOVE_LEN }, (_, i) => a[i] || 0);
    const nud = pad(g.nud), vel = pad(g.vel);
    return [
        ["grn", [0, ...nud.slice(0, 16)]], ["grn", [16, ...nud.slice(16)]],
        ["grl", [0, ...vel.slice(0, 16)]], ["grl", [16, ...vel.slice(16)]],
        ["grv", [1, amount, g.len, mel ? 1 : 0]],
    ];
}

/* ---- Ableton Live grooves (.agr, the XML ones) ---- */

/* The grid a groove's notes sit on, in beats, from its name ("... 16ths",
 * "8th", "4ths"); null for triplets and 32nds (no 16th steps to move). */
export function grooveGrid(name) {
    const m = /(\d+)(st|nd|rd|th)s?\b(?!.*\d+(st|nd|rd|th)s?\b)/i.exec(name || "");
    if (!m) return null;
    return { 16: 0.25, 8: 0.5, 4: 1 }[m[1]] || null;
}

const attr = (tag, name) => { const m = new RegExp("\\b" + name + '="([^"]*)"').exec(tag); return m ? Number(m[1]) : NaN; };

/* An .agr's text (and its file name, for the grid) as a groove, or { error }.
 * Each groove note moves the 16th it belongs to: its time off the grid is the
 * nudge, its velocity below the loudest the accent. Live's own amounts in the
 * file (timing, velocity) scale them, as Live plays it by default. Velocity 1
 * notes are placeholders: no accent. */
export function parseAgr(text, fileName, opts = {}) {   /* opts: { timing, velocity } %, on top of the file's; name */
    if (typeof text !== "string" || !/^\s*<\?xml/.test(text)) return { error: "not XML (Live's binary format)" };
    const base = String(fileName || "").replace(/^.*[\\/]/, "").replace(/\.agr$/i, "");
    const grid = grooveGrid(base);
    if (!grid) return { error: "not on 16ths / 8ths / 4ths" };
    const tail = text.slice(text.lastIndexOf("</Clip>") + 1);
    const amt = (n, d) => { const m = new RegExp("<" + n + ' Value="([^"]*)"').exec(tail); return m ? clamp(Number(m[1]) || 0, 0, 100) / 100 : d; };
    const pct = (v) => (v === undefined ? 1 : clamp(Number(v) || 0, 0, 200) / 100);
    const timing = amt("TimingAmount", 1) * pct(opts.timing), velAmt = amt("VelocityAmount", 1) * pct(opts.velocity);
    const endM = /<CurrentEnd Value="([^"]*)"/.exec(text);
    const len = clamp(Math.round((endM ? Number(endM[1]) : 4) * 4), 1, GROOVE_LEN);
    const notes = (text.match(/<MidiNoteEvent\s[^>]*>/g) || []).map((t) => ({ t: attr(t, "Time"), v: attr(t, "Velocity") }))
        .filter((n) => Number.isFinite(n.t) && Number.isFinite(n.v));
    if (!notes.length) return { error: "no notes" };
    const loud = Math.max(...notes.map((n) => n.v));
    const nud = new Array(len).fill(0), vel = new Array(len).fill(0), seen = new Array(len).fill(false);
    for (const n of notes) {
        const slot = Math.round(n.t / grid), i = Math.round((slot * grid) / 0.25);
        if (i < 0 || i >= len || seen[i]) continue;
        seen[i] = true;
        nud[i] = clamp(Math.round(((n.t - slot * grid) / 0.25) * 24 * timing), -NUDGE_MAX, NUDGE_MAX);
        vel[i] = n.v > 1 ? clamp(Math.round((n.v - loud) * velAmt), -127, 0) || 0 : 0;   /* (no -0) */
    }
    const used = seen.lastIndexOf(true) + 1;               /* a 2-bar clip with notes in bar 1 only: 1 bar, repeated */
    const n = Math.min(len, Math.ceil(used / 16) * 16 || len);
    return { name: opts.name ? String(opts.name).slice(0, NAME_MAX).toUpperCase() : shortName(base), len: n, nud: nud.slice(0, n), vel: vel.slice(0, n) };
}

/* A groove file's name for the screen: no tempo, grid or "Utility". */
export function shortName(base) {
    const n = String(base).replace(/\b\d+ ?bpm\b/gi, "").replace(/\b\d+(st|nd|rd|th)s?\b/gi, "").replace(/^Utility /i, "")
        .replace(/\s+/g, " ").trim().toUpperCase();
    return n.length <= NAME_MAX ? n : n.slice(0, NAME_MAX + 1).replace(/\s+\S*$/, "") || n.slice(0, NAME_MAX);   /* whole words */
}
