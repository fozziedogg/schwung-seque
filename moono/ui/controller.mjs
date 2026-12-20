/*
 * Moono's screen: state and gestures. Pure: the synth is reached through io, which on the Move is
 * host_module_get_param / host_module_set_param (scoped to this slot's synth by the shadow UI).
 *
 *   io.get(key) -> string | null      io.set(key, string)
 *
 * Gestures (UI_PLAN.md):
 *   knob touch       highlights it
 *   knob turn        the control under it (MACRO page: its target), 0.5% of its range a detent
 *                    (Shift: 0.05%); its screen while the knob is held, gone when it is let go
 *   jog turn, < >    previous / next page (stops at Play and at Macro)
 *   Osc 2 Tune       a turn steps semitones (4 detents each, the cents kept); Shift + turn, cents
 *   jog click        MENU: Settings (a click: its list; jog picks, a click steps the setting on,
 *                    Shift + click back; Back: MENU), then the presets (jog picks, click loads); Back closes
 *   Macros: BRIT LEN on MAIN, VEL> KEY> on MISC (fixed). Shift + turn on VEL>, KEY> or MOD>
 *                picks the control it pushes; on BRIT, LEN it is momentary (full speed;
 *                letting go of Shift puts them back where they were)
 *   Delete + touch   that control back to its default (MACRO page: the macro to centre)
 */
import { PAGES, PARAMS, MACRO_PAGE, NMACROS, GRAPH_KEYS, SHIFT_KEYS, SYNCED, SETTINGS, range, wire, lfoRateStep } from "./pages.mjs";
import { parseMacro, formatMacro, registerMacro, VEL_DESTS } from "./macros.mjs";

export const OVERLAY_LINGER_MS = 500;   /* a turn with no touch (none on the Move's knobs, mostly) */
const ENUM_DETENTS = 4;            /* knob detents per option: Schwung's ENUM_DELTA_DIV */
/* Schwung's knob feel (shared/knob_engine.mjs): 0.5% of the range a detent, no speed-up,
 * so a whole sweep is 200 detents; Shift is ten times finer */
const STEP_FRAC = 0.005, FINE = 0.1;
const POLL_MS = 120;               /* one visible value re-read per this (changes from elsewhere) */
const CPU_MS = 1000;
const LFO_MS = 60;                 /* the RATE ring's pulse: the LFO read this often while it shows */

export function createController(io) {
    const s = {
        page: 0,
        fxApart: !!io.fxApart,      /* a host with its own button for FX (seque): not among the pages */
        values: {},                 /* key -> panel number */
        macros: Array.from({ length: NMACROS }, () => parseMacro("")),   /* parsed (macros.mjs) */
        mvals: new Array(NMACROS).fill(0),      /* each macro's knob, panel units */
        touched: new Array(8).fill(false),
        lastTurn: new Array(8).fill(0),
        enumAcc: new Array(8).fill(0),
        overlay: null,              /* { knob, until } */
        presets: null,              /* MENU: { cursor, names, rows }; row 0 is Settings, then the presets */
        settings: null,             /* MENU > Settings: { cursor } */
        del: false, shift: false,
        held: new Map(),      /* Shift + BRIT / LEN: momentary; key -> its value before, put back on Shift's release */
        presetName: "", cpu: "",
        pollAt: 0, pollIdx: 0, cpuAt: 0,
        dirty: true,
    };

    const num = (str) => { const f = parseFloat(str); return isFinite(f) ? f : null; };
    const ioKey = (key) => (PARAMS[key] && PARAMS[key].io) || key;
    function read(key) {
        const v = num(io.get(ioKey(key)));
        if (v !== null) { s.values[key] = v; if (PARAMS[key] && PARAMS[key].macro !== undefined) s.mvals[PARAMS[key].macro] = v; }
        return v;
    }
    function readMacro(i) {
        s.macros[i] = parseMacro(io.get("macro" + (i + 1)) || "");
        registerMacro(i, s.macros[i]);
        if (s.macros[i].mode) read("macro" + (i + 1)); else s.mvals[i] = 0;
        for (const t of s.macros[i].targets) read(t.key);     /* (their pictures, and the live values) */
    }
    function readMacros() { for (let i = 0; i < NMACROS; i++) readMacro(i); }
    function writeMacro(i) {
        io.set("macro" + (i + 1), formatMacro(s.macros[i]));
        registerMacro(i, s.macros[i]);
        s.dirty = true;
    }
    function readPreset() { s.presetName = io.get("preset_name") || ""; }

    /* "macroN" -> its slot (0..7), else -1: the MACRO page mixes macros and controls */
    const macroOf = (key) => { const m = /^macro([1-8])$/.exec(key || ""); return m ? +m[1] - 1 : -1; };
    /* the control knob i drives on the current page ("" = none) */
    function target(i) {
        const key = PAGES[s.page].keys[i] || "", mi = macroOf(key);
        return mi >= 0 && !s.macros[mi].mode ? "" : key;
    }
    /* the page's controls, and every other control their pictures draw from */
    function refreshPage() {
        const keys = new Set();
        for (let i = 0; i < 8; i++) {
            const k0 = target(i);
            if (!k0) continue;
            const ks = [k0, SHIFT_KEYS[k0]];                            /* and its Shift layer: Shift shows it */
            if (PARAMS[k0] && PARAMS[k0].def) for (const t of PARAMS[k0].def.targets) ks.push(t.key);   /* a macro's controls */
            for (const k of ks) {
                if (!k) continue;
                keys.add(k);
                const gr = PARAMS[k] && PARAMS[k].graph;
                if (gr && GRAPH_KEYS[gr]) for (const d of GRAPH_KEYS[gr]) keys.add(d);
            }
        }
        for (const k of keys) read(k);
        s.dirty = true;
    }
    function open() {
        readMacros(); readPreset(); refreshPage();
        s.cpu = io.get("cpu") || "";
    }

    function setPage(p) {
        p = Math.min(PAGES.length - 1, Math.max(0, p));   /* the ends are hard stops */
        if (p === s.page) return;
        s.page = p;
        s.overlay = null; s.enumAcc.fill(0);
        refreshPage();
    }

    /* the next page along; FX apart: passed over, and nothing beside it */
    const isFx = (p) => s.fxApart && !!PAGES[p] && PAGES[p].id === "fx";
    function stepPage(dir) {
        if (isFx(s.page)) return;
        setPage(s.page + (isFx(s.page + dir) ? 2 * dir : dir));
    }

    function knobTurn(i, delta, now) {
        if (i < 0 || i > 7 || !delta) return;
        let key = target(i);
        if (s.shift && key && SHIFT_KEYS[key]) key = SHIFT_KEYS[key];   /* the knob's Shift layer (BRIT, LEN: momentary, below) */
        /* VEL>, KEY>: Shift + turn picks what it pushes (4 detents a control) */
        if (s.shift && key && PARAMS[key] && PARAMS[key].dest) {
            s.overlay = { knob: i, key, until: s.touched[i] ? Infinity : now + OVERLAY_LINGER_MS };
            s.dirty = true;
            s.enumAcc[i] += delta;
            const n = Math.trunc(s.enumAcc[i] / ENUM_DETENTS);
            if (!n) return;
            s.enumAcc[i] -= n * ENUM_DETENTS;
            const m = PARAMS[key].def, cur = m.targets[0] ? VEL_DESTS.indexOf(m.targets[0].key) : -1;
            const d = VEL_DESTS[Math.min(VEL_DESTS.length - 1, Math.max(0, cur + n))];
            if (d === m.targets[0].key) return;
            m.targets = [{ key: d, a: 0, b: 0, up: false }];
            writeMacro(PARAMS[key].macro);
            read(d);
            return;
        }
        /* turning takes the screen; it stays while the knob is held, then lingers */
        s.overlay = { knob: i, key, until: s.touched[i] ? Infinity : now + OVERLAY_LINGER_MS };
        s.dirty = true;
        if (!key) return;
        const prm = PARAMS[key];
        const [lo, hi] = range(prm);
        let v = s.values[key];
        if (v === undefined || v === null) v = read(key);
        if (v === null) return;
        /* Shift + a delta macro (BRIT, LEN): momentary, at full speed; Shift's release puts it back */
        const momentary = s.shift && prm.macro !== undefined && prm.def && prm.def.mode === "d";
        if (momentary && !s.held.has(key)) s.held.set(key, v);
        if (prm.kind === "semis") {
            if (s.shift && key === target(i)) v = v + delta / 100;  /* a cent a detent (Shift on its own knob) */
            else {
                s.enumAcc[i] += delta;
                const steps = Math.trunc(s.enumAcc[i] / ENUM_DETENTS);
                if (!steps) return;
                s.enumAcc[i] -= steps * ENUM_DETENTS;
                v = v + steps;                                      /* a semitone, the cents kept */
            }
            v = Math.min(hi, Math.max(lo, Math.round(v * 100) / 100));
        } else if (SYNCED[key] && s.values[SYNCED[key][0]] >= 0.5) {
            /* Sync = Tempo (LFO Rate, Delay Time): a division, 4 detents each, landing in the middle of one */
            s.enumAcc[i] += delta;
            const steps = Math.trunc(s.enumAcc[i] / ENUM_DETENTS);
            if (!steps) return;
            s.enumAcc[i] -= steps * ENUM_DETENTS;
            const n = SYNCED[key][1], at = Math.min(n - 1, Math.max(0, Math.floor(v / 10 * n)));
            const d = Math.min(n - 1, Math.max(0, at + steps));
            v = Math.round((d + 0.5) / n * 10 * 10000) / 10000;
        } else if (prm.kind === "enum") {
            s.enumAcc[i] += delta;
            const steps = Math.trunc(s.enumAcc[i] / ENUM_DETENTS);
            if (!steps) return;
            s.enumAcc[i] -= steps * ENUM_DETENTS;
            v = Math.min(hi, Math.max(lo, Math.round(v) + steps));
        } else {
            const fine = s.shift && key === target(i) && !momentary;  /* a Shift layer (and a momentary macro) turns at full speed */
            const step = (hi - lo) * STEP_FRAC * (fine ? FINE : 1);
            v = Math.min(hi, Math.max(lo, v + (key === "lfo_rate" ? (hi - lo) * lfoRateStep(delta) : delta * step)));
            v = Math.round(v * 10000) / 10000;
        }
        if (v === s.values[key]) return;
        s.values[key] = v;
        io.set(ioKey(key), wire(prm, v));
        if (prm.macro !== undefined) {                  /* a macro's knob */
            s.mvals[prm.macro] = v;
            if (prm.def.mode === "a") for (const t of prm.def.targets) {   /* the plugin writes them; so does the picture */
                const tp = PARAMS[t.key], x = t.a + (t.b - t.a) * v / 10;
                s.values[t.key] = tp.kind === "enum" ? Math.round(x) : Math.round(x * 10000) / 10000;
            }
        }
    }

    function knobTouch(i, on, now) {
        if (i < 0 || i > 7) return;
        s.touched[i] = on;
        s.dirty = true;
        if (on) {                                         /* a touch only highlights the knob */
            s.enumAcc[i] = 0;
            if (s.del) clearKnob(i);
            return;
        }
        if (s.overlay && s.overlay.knob === i) s.overlay = null;     /* let go: the page, at once */
    }

    function clearKnob(i) {
        const mi = macroOf(PAGES[s.page].keys[i]);
        if (mi >= 0) {                                  /* a macro's knob to centre */
            if (!s.macros[mi].mode) return;
            io.set("macro" + (mi + 1) + "_v", "default");
            readMacro(mi);
            return;
        }
        const key = target(i);
        if (!key) return;
        io.set(key, "default");
        read(key);
    }

    function jog(delta, now) {
        if (!delta) return;
        s.dirty = true;
        if (s.settings) {
            s.settings.cursor = Math.min(SETTINGS.length - 1, Math.max(0, s.settings.cursor + Math.sign(delta)));
            return;
        }
        if (s.presets) {
            const n = s.presets.names.length;
            if (n) s.presets.cursor = Math.min(n - 1, Math.max(0, s.presets.cursor + Math.sign(delta)));
            return;
        }
        stepPage(Math.sign(delta));
    }

    /* The presets: the synth's own, then (a host with io.presetStore) the ones saved on the device:
     * { over: { <index>: { name, state } } (a factory preset saved over: while the factory ones are
     * being tuned), user: [{ name, state }] }. Jog click loads; Shift + jog click saves the sound
     * over the one highlighted; "+ NEW" saves it as a new one. */
    const store = io.presetStore || null;
    const withName = (state, name) => state.replace(/;pname=[^;]*/g, "") + ";pname=" + name.replace(/[;|]/g, "");
    function openPresets() {
        const n = parseInt(io.get("preset_count") || "0", 10) || 0;
        const list = (io.get("preset_names") || "").split("|");
        const saved = store ? store.load() : { over: {}, user: [] };
        const rows = [{ kind: "settings", name: "SETTINGS >" }];
        for (let i = 0; i < n; i++) rows.push({ kind: "f", i, name: (saved.over[i] && saved.over[i].name) || list[i] || "PRESET " + (i + 1) });
        saved.user.forEach((u, j) => rows.push({ kind: "u", j, name: u.name }));
        if (store) rows.push({ kind: "new", name: "+ NEW" });
        const cur = parseInt(io.get("preset") || "0", 10) || 0, nm = io.get("preset_name") || "";
        const uj = rows.findIndex((r) => r.kind === "u" && r.name === nm);   /* a saved one's name: that row */
        s.presets = { cursor: uj >= 0 ? uj : 1 + Math.min(Math.max(0, cur), Math.max(0, n - 1)), names: rows.map((r) => r.name), rows, saved };
        s.dirty = true;
    }
    function loaded() { s.presets = null; s.settings = null; readMacros(); readPreset(); refreshPage(); }
    /* MENU > Settings: a click steps the highlighted one on (Shift: back), wrapping round */
    function openSettings() { for (const k of SETTINGS) read(k); s.settings = { cursor: 0 }; s.dirty = true; }
    function stepSetting(dir) {
        const key = SETTINGS[s.settings.cursor], prm = PARAMS[key], n = prm.opts.length;
        const v = ((Math.round(s.values[key] || 0) + dir) % n + n) % n;
        s.values[key] = v;
        io.set(ioKey(key), wire(prm, v));
        read(key);
        s.dirty = true;
    }
    function savePreset(r) {
        const saved = s.presets.saved, state = io.get("state") || "";
        if (!state) return;
        if (r.kind === "f") {
            if (!(store.factoryEditable && store.factoryEditable())) { if (io.toast) io.toast("FACTORY PRESET: SAVE AS + NEW"); return; }
            saved.over[r.i] = { name: r.name, state: withName(state.replace(/(^|;)preset=\d+/, "$1preset=" + r.i), r.name) };
        } else if (r.kind === "u") saved.user[r.j] = { name: r.name, state: withName(state, r.name) };
        else {
            let k = saved.user.length + 1;
            while (saved.user.some((u) => u.name === "USER " + k)) k++;
            r = { kind: "u", j: saved.user.length, name: "USER " + k };
            saved.user.push({ name: r.name, state: withName(state, r.name) });
        }
        if (!store.save(saved)) { if (io.toast) io.toast("COULDN'T SAVE"); return; }
        io.set("state", saved.user[r.j] ? saved.user[r.j].state : saved.over[r.i].state);   /* (its name on the screen) */
        if (io.toast) io.toast("SAVED " + r.name);
        loaded();
    }
    function jogClick() {
        if (s.settings) { stepSetting(s.shift ? -1 : 1); return; }
        if (!s.presets) { openPresets(); return; }
        const r = s.presets.rows ? s.presets.rows[s.presets.cursor] : { kind: "f", i: s.presets.cursor };
        if (r.kind === "settings") { openSettings(); return; }
        if (store && (s.shift || r.kind === "new")) { savePreset(r); return; }
        const saved = s.presets.saved || { over: {}, user: [] };
        if (r.kind === "u") io.set("state", saved.user[r.j].state);
        else if (saved.over[r.i]) io.set("state", saved.over[r.i].state);
        else io.set("preset", String(r.i));
        loaded();
    }

    function arrow(dir) {
        if (s.presets) return;
        stepPage(dir);
    }

    /* Back: true when the screen used it (the host then stays) */
    function back() {
        if (s.settings) { s.settings = null; s.dirty = true; return true; }   /* back to MENU */
        if (s.presets) { s.presets = null; s.dirty = true; return true; }
        return false;
    }

    function setDelete(on) { s.del = on; }
    function setShift(on) {
        on = !!on;
        if (on === s.shift) return;
        s.shift = on; s.dirty = true;
        if (!on) {                                        /* the momentary macros back where they were */
            for (const [key, v] of s.held) {
                const prm = PARAMS[key];
                if (!prm) continue;
                s.values[key] = v;
                io.set(ioKey(key), wire(prm, v));
                if (prm.macro !== undefined) s.mvals[prm.macro] = v;
            }
            s.held.clear();
        }
    }

    /* call every frame */
    function poll(now) {
        if (s.overlay && s.overlay.until !== Infinity && now >= s.overlay.until) { s.overlay = null; s.dirty = true; }
        if (now >= s.pollAt && !s.presets) {
            s.pollAt = now + POLL_MS;
            const k = target(s.pollIdx++ % 8);
            if (k && !s.touched.some((t) => t)) {
                const before = s.values[k];
                if (read(k) !== before) s.dirty = true;
            }
        }
        /* RATE on a knob: its ring pulses with the LFO (ui/leds.mjs) */
        let rateShown = false;
        for (let i = 0; i < 8; i++) if (target(i) === "lfo_rate") rateShown = true;
        if (rateShown && now >= (s.lfoAt || 0)) {
            s.lfoAt = now + LFO_MS;
            const v = parseFloat(io.get("lfo_value"));
            s.lfoValue = isFinite(v) ? v : null;
        } else if (!rateShown) s.lfoValue = null;
        if (PAGES[s.page].id === "misc" && now >= s.cpuAt) {
            s.cpuAt = now + CPU_MS;
            const c = io.get("cpu") || "";
            if (c !== s.cpu) { s.cpu = c; s.dirty = true; }
        }
    }

    return { state: s, open, knobTurn, knobTouch, jog, jogClick, arrow, back, setDelete, setShift, poll, target, setPage, refresh: refreshPage };
}
