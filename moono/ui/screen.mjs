/*
 * Moono's screen, drawn the way Seque draws its own (seque/src/ui.js): the Move's default font,
 * a badge for where you are on the top line, the page's picture in the middle, a rule at y=40
 * and the knob labels under it, knobs 1-4 over 5-8, each centred in its 32 px column.
 *
 *   touch a knob   its label becomes its value
 *   turn it        Seque's knob overlay: the page top left, the name centred, then the
 *                  control's picture with the value under it, or the value large with a bar
 *
 * g = the host's drawing calls, so the Mac preview (tools/screen/gfx.mjs) draws exactly what
 * the Move does.
 */
import { PAGES, PARAMS, MACRO_PAGE, SHIFT_KEYS, SETTINGS, frac, valueText, cellText, engineValue, isOff, shiftOf, momentary } from "./pages.mjs";
import { drawGraph, drawEnvelope } from "./graphs.mjs";
import { liveEv } from "./macros.mjs";

export const FONT_DEFAULT = "/data/UserData/schwung/host/font.png";
export const FONT_MID = "/data/UserData/schwung/host/fonts/tamzen-14.png";
export const FONT_BIG = "/data/UserData/schwung/host/fonts/tamzen-20.png";

const RULE_Y = 40, ROW_Y = [44, 55], MENU_ROWS = 5;

function fit(g, text, w) {
    let t = String(text);
    while (t.length > 1 && g.text_width(t) > w) t = t.slice(0, -1);
    return t;
}
function centre(g, text, y, c = 1, x = 0, w = 128) {
    const t = fit(g, text, w);
    g.print(x + Math.max(0, Math.floor((w - g.text_width(t)) / 2)), y, t, c);
}
/* Seque's badge: the text inverted, top left */
function badge(g, text) {
    const w = g.text_width(text) + 4;
    g.fill_rect(0, 0, w, 9, 1);
    g.print(2, 1, text, 0);
    return w + 4;
}

/* a knob's label: 4 characters (pages.mjs) */
export function shortFor(key) {
    if (!key) return "";
    return PARAMS[key] ? PARAMS[key].label : key.slice(0, 4).toUpperCase();
}

/* a value squeezed into a knob's 32 px column: no space, then no unit, then fewer decimals */
export function shortValue(g, text) {
    let t = String(text).toUpperCase().replace(/ /g, "");
    if (g.text_width(t) > 32) t = t.replace(/[A-Z%]+$/, "");
    if (g.text_width(t) > 32) t = t.replace(/\.\d+/, "");
    return t;
}

/* the pictures show what the engine plays: the sound with the delta macros on it */
const evOf = liveEv;

/* ---- the page: top line, the picture, the knob labels ------------------------------------ */
function topLine(g, st) {
    const pg = PAGES[st.page];
    const x = badge(g, pg.name.toUpperCase());
    const own = PAGES.filter((p) => !(st.fxApart && p.id === "fx")), at = own.indexOf(pg);   /* (FX apart: no number) */
    const right = at < 0 ? "" : `${at + 1}/${own.length}`;
    g.print(128 - g.text_width(right), 1, right, 1);
    const info = st.heldLabel ? st.heldLabel : pg.id === "misc" && st.cpu ? `CPU ${st.cpu}%` : st.presetName || "";   /* (a host's held step: seque) */
    g.print(x, 1, fit(g, info, 128 - g.text_width(right) - 6 - x), 1);
}

function middle(g, ctl) {
    const st = ctl.state, pg = PAGES[st.page], ev = evOf(st);
    /* the picture, inset: 16 px each side, clear of the top line and the rule */
    const x0 = 16, w = 96, y0 = 15, h = 20;
    switch (pg.id) {
    case "play": case "filter": drawGraph(g, "filter", ev, "", x0, y0, w, h); break;
    case "osc": drawGraph(g, "osc", ev, "", x0, y0, w, h); break;
    case "env":
        g.print(8, 13, "AMP", 1);
        g.print(70, 13, "FILTER", 1);
        drawEnvelope(g, ev, "", "a", 8, 23, 50, 13);
        drawEnvelope(g, ev, "", "f", 70, 23, 50, 13);
        break;
    case "mod": drawGraph(g, "lfo", ev, "", x0, y0, w, h); break;
    case "fx": {                                            /* as the DFAM's (user): the three, each struck through when off */
        const fx = [["DELAY", "dly_mix"], ["COMP", "comp"], ["SPRING", "spr_mix"]], gap = g.text_width("  ");
        let x = 64 - Math.floor((fx.reduce((a, [t]) => a + g.text_width(t), 0) + gap * 2) / 2);
        for (const [t, key] of fx) {
            const tw = g.text_width(t);
            g.print(x, 22, t, 1);
            if (isOff(PARAMS[key], st.values[key])) g.draw_line(x - 1, 25, x + tw, 25, 1);
            x += tw + gap;
        }
        break;
    }
    case "misc":
        centre(g, "HOW YOU PLAY MOVES IT", 18);
        centre(g, "SHIFT + TURN >: WHERE", 28);
        break;
    }
}

function knobLabels(g, ctl) {
    const st = ctl.state, pg = PAGES[st.page];
    g.draw_line(0, RULE_Y, 127, RULE_Y, 1);
    for (let k = 0; k < 8; k++) {
        const own0 = ctl.target(k);
        /* Shift held: every knob shows its Shift layer, or ---- where it has none */
        const layers = st.shift;
        const picks = own0 && PARAMS[own0] && PARAMS[own0].dest;   /* VEL>, KEY>: Shift picks what they push */
        const key = layers && own0 ? (shiftOf(own0) || (momentary(own0) || picks ? own0 : null)) : own0;   /* (BRIT, LEN: themselves) */
        const cx = (k % 4) * 32 + 16, y = ROW_Y[k < 4 ? 0 : 1];
        if (layers && own0 && !key) { const t = "----"; g.print(cx - Math.floor(g.text_width(t) / 2), y, t, 1); continue; }
        const own = !!(st.heldLabel && key && ctl.stepHas && ctl.stepHas(key));
        const hot = st.touched[k] || own;              /* a held step's own value: shown as a touched one */
        const vdest = key && PARAMS[key] && PARAMS[key].dest;   /* VEL>: Shift shows what it pushes */
        const label = !key ? (pg.id === "misc" ? "--" : "")
            : st.shift && vdest && !hot ? shortFor(vdest)
            : layers && PARAMS[key].showValue && !hot ? cellText(PARAMS[key], st.values[key], st.values)   /* LFO> / MOD>: what it pushes */
            : hot || st.heldLabel ? (cellText(PARAMS[key], st.values[key], st.values) || shortValue(g, valueText(PARAMS[key], st.values[key], st.values))) : shortFor(key);
        if (!label) continue;
        const t = fit(g, label, hot ? 32 : 30), w = g.text_width(t);
        if (hot) g.fill_rect(cx - Math.ceil(w / 2) - 1, y - 1, w + 2, 9, 1);
        g.print(cx - Math.floor(w / 2), y, t, hot ? 0 : 1);
        if (!hot && !(st.shift && vdest) && isOff(PARAMS[key], st.values[key]))            /* that route is off: struck through */
            g.draw_line(cx - Math.floor(w / 2) - 1, y + 3, cx - Math.floor(w / 2) + w, y + 3, 1);
        if (!hot && !st.shift && (SHIFT_KEYS[key] || vdest || momentary(key)))         /* a Shift layer: a dot, top right */
            g.fill_rect(cx - Math.floor(w / 2) + w + 1, y, 2, 2, 1);
        if (!hot && ctl.marked && ctl.marked(key))               /* a host's automation on it (seque): underlined */
            g.draw_line(cx - Math.floor(w / 2) - 1, y + 8, cx - Math.floor(w / 2) + w, y + 8, 1);
    }
}

/* ---- Seque's knob overlay, with the control's picture ------------------------------------ */
function knobOverlay(g, ctl) {
    const st = ctl.state, i = st.overlay.knob, key = st.overlay.key !== undefined ? st.overlay.key : ctl.target(i), pg = PAGES[st.page];
    const scope = pg.name.toUpperCase();
    g.print(0, 0, scope, 1);
    if (!key) {
        centre(g, "NOT ASSIGNED", 24);
        centre(g, "HOLD KNOB + TURN JOG", 54);
        return;
    }
    const prm = PARAMS[key], v = st.values[key];
    const text = prm.kind === "enum" ? valueText(prm, v, st.values).toUpperCase() : valueText(prm, v, st.values);
    const tag = shortFor(key);
    g.print(128 - g.text_width(tag), 0, tag, 1);
    centre(g, prm.name.toUpperCase(), 12);
    if (prm.graph === "macro") {                    /* a macro: its first pictured control, as played */
        macroPicture(g, st, prm.def, 20, 24, 88, 25);
        centre(g, text, 55);
        return;
    }
    if (prm.graph) {
        drawGraph(g, prm.graph, evOf(st), key, 20, 24, 88, 25);
        centre(g, text, 55);
        return;
    }
    g.set_font(FONT_BIG);
    if (g.text_width(text) > 126) g.set_font(FONT_DEFAULT);   /* (too long for large: MOD> "LFO Amt -5.0 (Wheel)") */
    centre(g, text, 24);
    g.set_font(FONT_DEFAULT);
    if (prm.kind === "enum") {
        const strip = enumStrip(g, prm, Math.round(v));
        for (const it of strip) {
            if (it.sel) { g.fill_rect(it.x - 1, 53, it.w + 2, 9, 1); g.print(it.x, 54, it.text, 0); }
            else g.print(it.x, 54, it.text, 1);
        }
        return;
    }
    /* Seque's bar: an outline, filled from the left, or from the middle for a bipolar control */
    const x0 = 8, x1 = 120, y = 53, h = 7, mid = 64, f = frac(prm, v);
    g.draw_rect(x0, y, x1 - x0, h, 1);
    if (prm.kind === "bipolar") {
        g.draw_line(mid, y - 2, mid, y + h + 1, 1);
        const b = (f - 0.5) * 2, fw = Math.round((x1 - x0 - 4) / 2 * Math.abs(b));
        if (fw > 0) g.fill_rect(b > 0 ? mid + 1 : mid - fw, y + 2, fw, h - 4, 1);
    } else {
        const fw = Math.round((x1 - x0 - 4) * f);
        if (fw > 0) g.fill_rect(x0 + 2, y + 2, fw, h - 4, 1);
    }
}

/* a macro's picture: its first control that has one, live; both envelopes when it moves both */
function macroPicture(g, st, def, x0, y0, w, h) {
    const keys = def.targets.map((t) => t.key);
    const first = keys.find((k) => PARAMS[k].graph);
    const gr = PARAMS[first].graph, ev = evOf(st);
    const envs = ["env-a", "env-f"].filter((e) => keys.some((k) => PARAMS[k].graph === e));
    if (envs.length === 2) {
        const half = Math.floor((w - 8) / 2);
        drawEnvelope(g, ev, "", "a", x0, y0 + 2, half, h - 2);
        drawEnvelope(g, ev, "", "f", x0 + half + 8, y0 + 2, half, h - 2);
        return;
    }
    drawGraph(g, gr, ev, first, x0, y0, w, h);
}

/* ---- lists: Seque's menu (title, rule at y=9, rows of 10 px) ------------------------------ */
function menuRows(g, title, rows, cursor, right = "", nrows = MENU_ROWS) {
    g.print(0, 0, title, 1);
    if (right) g.print(128 - g.text_width(right), 0, right, 1);
    g.draw_line(0, 9, 127, 9, 1);
    const top = Math.min(Math.max(0, cursor - nrows + 1), Math.max(0, rows.length - nrows));
    for (let r = 0; r < nrows && top + r < rows.length; r++) {
        const y = 12 + r * 10, on = top + r === cursor;
        if (on) g.fill_rect(0, y - 1, 128, 9, 1);
        g.print(2, y, fit(g, rows[top + r], 124), on ? 0 : 1);
    }
}

function presetList(g, ctl) {
    const p = ctl.state.presets;
    menuRows(g, "MENU", p.names, p.cursor, p.cursor ? `${p.cursor}/${p.names.length - 1}` : "");
}
/* MENU > Settings: each row its name, its value on the right */
function settingsList(g, ctl) {
    const st = ctl.state, cur = st.settings.cursor;
    g.print(0, 0, "SETTINGS", 1);
    g.draw_line(0, 9, 127, 9, 1);
    const top = Math.min(Math.max(0, cur - MENU_ROWS + 1), Math.max(0, SETTINGS.length - MENU_ROWS));
    for (let r = 0; r < MENU_ROWS && top + r < SETTINGS.length; r++) {
        const key = SETTINGS[top + r], prm = PARAMS[key], y = 12 + r * 10, on = top + r === cur;
        const val = valueText(prm, st.values[key], st.values), vw = g.text_width(val);
        if (on) g.fill_rect(0, y - 1, 128, 9, 1);
        g.print(2, y, fit(g, prm.name, 122 - vw - 4), on ? 0 : 1);
        g.print(126 - vw, y, val, on ? 0 : 1);
    }
}

export function draw(g, ctl) {
    const st = ctl.state;
    g.clear_screen();
    g.set_font(FONT_DEFAULT);
    if (st.settings) settingsList(g, ctl);
    else if (st.presets) presetList(g, ctl);
    else if (st.overlay) knobOverlay(g, ctl);
    else { topLine(g, st); middle(g, ctl); knobLabels(g, ctl); }
    g.set_font(FONT_DEFAULT);          /* the font is shared with Schwung's own screens */
    st.dirty = false;
}

/* An enum's choices along the bottom, the selected one inverted. Too wide for the screen: the short
 * names (the knob cells), and if those don't fit either, a window round the selected one, scrolling
 * as it moves, with < > where more lie off the edge. Returns [{ x, w, text, sel }]. */
export function enumStrip(g, prm, sel, width = 128) {
    const n = prm.opts.length, gap = 6, mark = 6;
    const fits = (ws) => ws.reduce((a, b) => a + b, 0) + gap * (ws.length - 1) <= width - 4;
    let texts = prm.opts.map((o) => o.toUpperCase());
    let ws = texts.map((t) => g.text_width(t));
    if (!fits(ws) && prm.cell) {
        const short = prm.opts.map((_, k) => String(prm.cell(k)).toUpperCase());
        const sw = short.map((t) => g.text_width(t));
        if (fits(sw) || sw.reduce((a, b) => a + b, 0) < ws.reduce((a, b) => a + b, 0)) { texts = short; ws = sw; }
    }
    let lo = 0, hi = n - 1;
    if (!fits(ws)) {                        /* a window: grow round the selected one while it fits */
        const room = width - 4 - 2 * (mark + gap);
        const span = (a, b) => ws.slice(a, b + 1).reduce((x, y) => x + y, 0) + gap * (b - a);
        lo = hi = Math.max(0, Math.min(n - 1, sel));
        for (let grew = true; grew;) {
            grew = false;
            if (hi < n - 1 && span(lo, hi + 1) <= room) { hi++; grew = true; }
            if (lo > 0 && span(lo - 1, hi) <= room) { lo--; grew = true; }
        }
    }
    const items = [];
    for (let k = lo; k <= hi; k++) items.push({ w: ws[k], text: texts[k], sel: k === sel });
    const total = items.reduce((a, it) => a + it.w, 0) + gap * (items.length - 1);
    let x = Math.floor((width - total) / 2);
    const out = [];
    if (lo > 0) out.push({ x: 1, w: g.text_width("<"), text: "<", sel: false });
    for (const it of items) { out.push({ ...it, x }); x += it.w + gap; }
    if (hi < n - 1) out.push({ x: width - 1 - g.text_width(">"), w: g.text_width(">"), text: ">", sel: false });
    return out;
}
