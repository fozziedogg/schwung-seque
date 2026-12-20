/*
 * seque's built-in Moono, the UI side (moved out of ui.js, 2026-12-13): a MOONO
 * track's Moono screen (Sample on it hands the knobs and screen to Moono's own
 * interface), its sound kept with the project, and its per-step automation
 * (tr.mlocks, sent to the DSP as "mnl:<track>"). ui.js gives it what it needs
 * from the rest of seque through `ui` (below); the pure helpers are exported.
 */
import { PAGES as MOONO_PAGES, PARAMS as MOONO_PARAMS, engineValue as moonoEngineValue, enumPanel as moonoEnumPanel } from "./moono_pages.mjs";
import { createController as createMoonoController } from "./moono_controller.mjs";
import { knobColors as moonoKnobColors } from "./moono_leds.mjs";
import { MOONO_SUB, MOONO_POINTS, MOONO_LOCKS, OUT_MOONO, SPEEDS, STEPS } from "./model.mjs";
import { SAVE_DIR } from "./store.mjs";
import { clonePattern } from "./patterns.mjs";
import { MOT_KEYS, motLane, clearMotion, hasMotion, anyMotion } from "./motion.mjs";
import { C_DARKGREY, CC_KNOB1, CC_JOG, CC_JOG_CLICK, CC_LEFT, CC_RIGHT, CC_DELETE, CC_SHIFT, CC_BACK, CC_SAMPLE } from "./hw.mjs";

const FX_PAGE = MOONO_PAGES.findIndex((pg) => pg.id === "fx");

/* A control that can have automation (not Quality, not a macro's own assignment; a macro's knob value can) */
export function moonoLockable(k) { const p = MOONO_PARAMS[k]; return (!!p && k !== "quality" && !/^macro/.test(k)) || /^macro\d_v$/.test(k); }
/* a screen control's lane key: a macro's is its knob's ("macro1" -> "macro1_v"), kept in panel units */
export function moonoLockKey(k) { const p = MOONO_PARAMS[k]; return (p && p.io) || k; }
export function moonoEng(k, v) { const p = MOONO_PARAMS[k]; return p && !p.io ? moonoEngineValue(p, v) : v; }
export function moonoPanelValue(k, e) {                 /* engine units -> the panel's (moono_pages.mjs) */
    const p = MOONO_PARAMS[k];
    if (!p) return e;
    if (p.kind === "enum") return moonoEnumPanel(p, e);   /* (a wave: the knob's order) */
    if (p.kind === "bipolar") return Math.round((e - 0.5) * 10 * 10000) / 10000;
    if (p.kind === "semis") return Math.round((e - 0.5) * 48 * 100) / 100;
    return Math.round(e * 10 * 10000) / 10000;
}
export const moonoDelta = (v) => (v >= 1 && v <= 63 ? v : v >= 65 && v <= 127 ? v - 128 : 0);

/*
 * ui: { tracks, hold (the step hold), sel(), view(), heldSteps(), playheadStep(t), trackPul(t),
 *   history(), dsp(op, args), flushOutbox(), markDirty(), redraw(), paintLeds(), showToast(text, ms),
 *   leds(), tickCount(), menuOpen(), ccRecording(), ccRecSendMs, stopMoveLayer(),
 *   shiftHeld(), setShift(on), clearDelete() }
 */
export function createMoonoHost(ui) {
    const { tracks, hold } = ui;
    const MOONO_REDRAW_MS = 250;
    let moonoLayer = null;                                  /* { t, ctl, drawnAt } */
    const moonoPending = [];                                /* [track, state]: sounds to give once its route is sent */
    /* Moono's saved presets, on the Move: { over: { <factory index>: { name, state } }, user: [...] }.
     * MOONO_FACTORY_EDIT: the factory ones (INIT too) can be saved over, while they're being tuned
     * (user 2026-12-12); then they go into the plugin and this goes back to false. */
    const MOONO_PRESET_FILE = "moono-presets.json", MOONO_FACTORY_EDIT = false;   /* (locked 2026-12-12: the user's tuned ones are in the plugin) */
    const moonoPresetStore = {
        load() {
            try {
                const j = JSON.parse((typeof host_read_file === "function" && host_read_file(SAVE_DIR + "/" + MOONO_PRESET_FILE)) || "{}");
                const ok = (x) => x && typeof x.name === "string" && typeof x.state === "string";
                const over = {};
                if (MOONO_FACTORY_EDIT && j.over) for (const [k, v] of Object.entries(j.over)) if (ok(v) && /^\d+$/.test(k)) over[k] = v;
                return { over, user: Array.isArray(j.user) ? j.user.filter(ok) : [] };
            } catch (_e) { return { over: {}, user: [] }; }
        },
        save(p) {
            if (typeof host_write_file !== "function") return false;
            try { return !!host_write_file(SAVE_DIR + "/" + MOONO_PRESET_FILE, JSON.stringify({ over: p.over, user: p.user }, null, 1)); } catch (_e) { return false; }
        },
        factoryEditable: () => MOONO_FACTORY_EDIT,
    };
    function moonoIo(t) {
        return {
            presetStore: moonoPresetStore,
            fxApart: true,                                  /* (mode button 3's, not among the pages: user 2026-12-19) */
            toast: (text) => ui.showToast(text, 1500),
            get: (k) => {
                const h = moonoHeldStep(t), lane = h >= 0 && tracks[t].mlocks ? tracks[t].mlocks[k] : null;
                if (lane && lane[h * MOONO_SUB] !== null && lane[h * MOONO_SUB] !== undefined) return String(moonoPanelValue(k, lane[h * MOONO_SUB]));   /* a held step: its value */
                if (typeof host_module_get_param !== "function") return null;
                const v = host_module_get_param("mno:" + t + ":" + k);
                return v === undefined || v === null ? null : String(v);
            },
            set: (k, v) => {
                const lockable = moonoLockable(k);
                if (lockable && v === "default" && moonoHeldStep(t) < 0 && tracks[t].mlocks && tracks[t].mlocks[k]) {   /* Delete + touch, automated: its automation goes (as on Move), the knob stays */
                    mlockClear(t, k);
                    return;
                }
                if (lockable && moonoHeldStep(t) >= 0) {           /* steps held: their values, not the knob's */
                    hold.knobEdit();
                    for (const h of ui.heldSteps()) mlockWriteStep(t, k, h, v === "default" ? null : moonoEng(k, parseFloat(v)));
                    return;
                }
                if (typeof host_module_set_param === "function") host_module_set_param("mno:" + t + ":" + k, String(v));
                if (lockable && v !== "default" && ui.ccRecording()) mlockRecord(t, k, moonoEng(k, parseFloat(v)));   /* recording */
            },
        };
    }
    /* ---- a MOONO track's automation (Move's, for Moono's own controls). Kept per point: MOONO_SUB a
     * step (a 1/16's pulses). Recording: a touched knob writes every point the playhead passes, as it
     * moves (over whatever was there, a step's own values too), and plays back glided, as turned.
     * Steps held: a knob sets their whole steps (stepped: at once at the step). Delete + touch: its
     * automation goes. Where there is none, the knob's own value. Up to MOONO_LOCKS controls a track;
     * one undo a gesture. Engine units (tr.mlocks), sent as "mnl:<track>" (synth.c). */
    function moonoHeldStep(t) { return t === ui.sel() && ui.view() === "note" ? hold.held : -1; }
    function playheadPoint(t) {                             /* the playhead to the point: step * MOONO_SUB + its pulse */
        const s = ui.playheadStep(t);
        if (s < 0) return -1;
        const pps = SPEEDS[tracks[t].speed].pps;
        return s * MOONO_SUB + Math.floor((Math.max(0, ui.trackPul(t)) % pps) * MOONO_SUB / pps);
    }
    let mlRec = null;                                       /* { t, before, dirty, full, sentAt, last: { key: [point, value] }, lo, hi } */
    let mlFullAt = 0;
    function mlockLane(t, k, make) {
        const tr = tracks[t];
        if (!tr.mlocks) tr.mlocks = {};
        if (!mlRec || mlRec.t !== t) { mlockEnd(); mlRec = { t, before: clonePattern(tr.mlocks), dirty: false, full: false, sentAt: 0, last: {}, lo: {}, hi: {} }; }
        let lane = tr.mlocks[k];
        if (!lane && make) {
            if (Object.keys(tr.mlocks).length >= MOONO_LOCKS) {
                if (Date.now() - mlFullAt > 1500) { mlFullAt = Date.now(); ui.showToast(MOONO_LOCKS + " CONTROLS HAVE AUTOMATION ALREADY"); }
                return null;
            }
            lane = tr.mlocks[k] = new Array(MOONO_POINTS).fill(null);
        }
        return lane || null;
    }
    function mlockPut(t, k, from, to, ev0, ev1) {           /* points from..to: ev0 -> ev1 (null: none) */
        if (from < 0 || to >= MOONO_POINTS || to < from) return;
        const lane = mlockLane(t, k, ev1 !== null);
        if (!lane) return;
        let changed = false;
        for (let p = from; p <= to; p++) {
            const e = ev1 === null ? null : Math.round((ev0 + (ev1 - ev0) * (to > from ? (p - from) / (to - from) : 1)) * 100000) / 100000;
            if (lane[p] !== e) { lane[p] = e; changed = true; }
        }
        if (!changed) return;
        if (!lane.some((x) => x !== null)) { delete tracks[t].mlocks[k]; mlRec.full = true; }   /* (the slots move: all of it again) */
        mlRec.lo[k] = Math.min(mlRec.lo[k] ?? from, from); mlRec.hi[k] = Math.max(mlRec.hi[k] ?? to, to);
        mlRec.dirty = true;
        ui.markDirty(); ui.redraw();
        mlockFlush(false);
    }
    function mlockWriteStep(t, k, step, ev) { if (step >= 0 && step < STEPS) mlockPut(t, k, step * MOONO_SUB, step * MOONO_SUB + MOONO_SUB - 1, ev, ev); }
    function mlockRecord(t, k, ev) {                        /* recording: up to the playhead's point, from the last one written */
        const p = playheadPoint(t);
        if (p < 0) return;
        if (!mlRec || mlRec.t !== t) mlockLane(t, k, false);
        const last = mlRec.last[k];
        if (last && p > last[0] && p - last[0] <= 2 * MOONO_SUB) mlockPut(t, k, last[0] + 1, p, last[1], ev);   /* the points in between: on the way */
        else mlockPut(t, k, p, p, ev, ev);
        if (mlRec) mlRec.last[k] = [p, ev];
    }
    /* A MOONO track's CC lanes (recorded with CC knobs, before MOONO tracks lost them) become its
     * Moono automation, by Moono's own CC map (the DSP's "cc:<n>:<v>"), so they show and can be erased. */
    function moonoAdoptMotion(t) {
        const tr = tracks[t];
        if (!anyMotion(tr) || typeof host_module_get_param !== "function") return;
        if (!tr.mlocks) tr.mlocks = {};
        let made = 0;
        MOT_KEYS.forEach((mk, i) => {
            if (!hasMotion(tr, mk)) return;
            const num = tr.cc[i] ? tr.cc[i].num : -1;
            tr.motion[mk].forEach((v, s) => {
                if (v === null || num < 0) return;
                const r = host_module_get_param("mno:" + t + ":cc:" + num + ":" + Math.round(v));
                const m = r === undefined || r === null ? null : /^([a-z0-9_]+) (-?[0-9.]+)$/.exec(String(r));
                if (!m) return;
                if (!tr.mlocks[m[1]]) {
                    if (Object.keys(tr.mlocks).length >= MOONO_LOCKS) return;
                    tr.mlocks[m[1]] = new Array(MOONO_POINTS).fill(null);
                }
                const lane = tr.mlocks[m[1]], e = Math.round(parseFloat(m[2]) * 100000) / 100000;
                if (lane[s * MOONO_SUB] === null) { for (let q = 0; q < MOONO_SUB; q++) lane[s * MOONO_SUB + q] = e; made++; }
            });
            clearMotion(tr, mk); ui.dsp("mclr", [t, motLane(mk)]);
        });
        ui.markDirty(); ui.redraw();
        if (made) ui.showToast("T" + (t + 1) + ": CC LANES ARE MOONO AUTOMATION NOW");
    }
    function mlockClear(t, k) {
        mlockLane(t, k, false);                              /* (opens the gesture: one undo) */
        delete tracks[t].mlocks[k];
        mlRec.full = true; mlRec.dirty = true; ui.markDirty(); ui.redraw();
        mlockFlush(true);
        ui.showToast((MOONO_PARAMS[k] ? MOONO_PARAMS[k].name : k).toUpperCase() + " AUTOMATION CLEARED");
    }
    function mlockFlush(now) {
        if (!mlRec || !mlRec.dirty || (!now && Date.now() - mlRec.sentAt < ui.ccRecSendMs)) return;
        if (mlRec.full) sendMoonoLocks(mlRec.t);
        else for (const k of Object.keys(mlRec.lo)) sendMoonoLane(mlRec.t, k, mlRec.lo[k], mlRec.hi[k]);   /* only what changed */
        mlRec.dirty = false; mlRec.full = false; mlRec.lo = {}; mlRec.hi = {}; mlRec.sentAt = Date.now();
    }
    function mlockEnd() {
        if (!mlRec) return;
        mlockFlush(true);
        const t = mlRec.t, before = mlRec.before, after = clonePattern(tracks[t].mlocks || {});
        mlRec = null;
        if (JSON.stringify(before) === JSON.stringify(after)) return;
        const put = (m) => { tracks[t].mlocks = clonePattern(m); sendMoonoLocks(t); ui.markDirty(); ui.redraw(); };
        ui.history().custom(() => put(before), () => put(after));
    }
    const MNL_CHUNK = 96;                                   /* values a message */
    function sendMoonoLane(t, k, lo = 0, hi = MOONO_POINTS - 1) {   /* points lo..hi of one control ("x" none); its slot = its place in tr.mlocks */
        if (tracks[t].output !== OUT_MOONO || typeof host_module_set_param !== "function") return;
        const keys = Object.keys(tracks[t].mlocks || {}), slot = keys.indexOf(k), lane = slot >= 0 ? tracks[t].mlocks[k] : null;
        if (!lane) return;
        const val = (v) => (v === null || v === undefined ? "x" : String(v));
        let p = lo;
        while (p <= hi) {
            while (p <= hi && lane[p] === null) p++;          /* (the DSP's lane starts empty: runs of values only) */
            if (p > hi) break;
            let end = p;
            while (end <= hi && end - p < MNL_CHUNK && (lane[end] !== null || (end + 1 <= hi && lane[end + 1] !== null))) end++;
            const vals = [];
            for (let q = p; q < end; q++) vals.push(val(lane[q]));
            host_module_set_param("mnl:" + t, slot + " " + k + " " + p + " " + vals.join(" "));
            p = end;
        }
        if (lo > 0 || hi < MOONO_POINTS - 1) {                 /* a range: its emptied points too */
            let q = lo;
            while (q <= hi) {
                if (lane[q] !== null) { q++; continue; }
                let end = q;
                while (end <= hi && lane[end] === null && end - q < MNL_CHUNK) end++;
                host_module_set_param("mnl:" + t, slot + " " + k + " " + q + " " + new Array(end - q).fill("x").join(" "));
                q = end;
            }
        }
    }
    function sendMoonoLocks(t) {
        if (tracks[t].output !== OUT_MOONO || typeof host_module_set_param !== "function") return;
        ui.flushOutbox();                                       /* (its route first) */
        host_module_set_param("mnl:" + t, "all -");
        for (const k of Object.keys(tracks[t].mlocks || {})) sendMoonoLane(t, k);
    }
    const moonoPage = {};                                /* each track's Moono page, as it was left (this session) */
    function startMoonoLayer(t) {
        ui.stopMoveLayer();
        ui.flushOutbox();                                       /* its route first */
        const ctl = createMoonoController(moonoIo(t));
        ctl.open();
        if (moonoPage[t]) ctl.setPage(moonoPage[t]);         /* back where it was left */
        moonoLayer = { t, ctl, drawnAt: 0, touched: -1 };
        ctl.marked = (k) => !!(tracks[t].mlocks && tracks[t].mlocks[moonoLockKey(k)]);   /* automated: underlined, its knob blinks */
        ctl.stepHas = (k) => {                                /* a held step's own value (highlighted) */
            const h = moonoHeldStep(t), l = h >= 0 && tracks[t].mlocks ? tracks[t].mlocks[moonoLockKey(k)] : null;
            return !!l && l.slice(h * MOONO_SUB, h * MOONO_SUB + MOONO_SUB).some((x) => x !== null);
        };
        ctl.setShift(false);
        ui.redraw(); ui.paintLeds();
    }
    /* its presets from the track's own view (the jog click, as Dromo's; user 2026-12-19): loaded, saved or Back = back there */
    function openMoonoPresets(t) {
        startMoonoLayer(t);
        moonoLayer.ctl.jogClick();
        moonoLayer.visit = true;
    }
    function stopMoonoLayer() {
        moonoDel = null;
        if (!moonoLayer) return;
        const t = moonoLayer.t, fx = moonoLayer.fx;
        if (!fx || moonoLayer.ctl.state.page !== FX_PAGE) moonoPage[t] = moonoLayer.ctl.state.page;
        else if (fx.back >= 0) moonoPage[t] = fx.back;       /* (a visit to FX isn't where it was left) */
        moonoLayer = null;
        readMoonoSound(t); ui.markDirty();                      /* what was dialled in is saved with the project */
        ui.redraw(); ui.paintLeds();
    }
    /* Mode button 3 (user 2026-12-19, as Dromo's): the FX page on the knobs; again = back to the page it
     * came from, or off Moono's screen if that's where it was opened from. fxDown: whether it's on now */
    function fxShown() { return !!moonoLayer && moonoLayer.ctl.state.page === FX_PAGE && !moonoLayer.ctl.state.presets; }
    function fxDown(t) {
        if (fxShown()) { fxLeave(); return false; }
        let back = -1;
        if (!moonoLayer) startMoonoLayer(t);
        else {
            if (!moonoLayer.visit) back = moonoLayer.ctl.state.page;
            moonoLayer.visit = false;
            while (moonoLayer.ctl.back()) { /* out of its menu */ }
        }
        moonoLayer.ctl.setPage(FX_PAGE);
        moonoLayer.fx = { back: back === FX_PAGE ? -1 : back };
        ui.redraw(); ui.paintLeds();
        return true;
    }
    function fxLeave() {
        if (!fxShown()) return;
        const fx = moonoLayer.fx;
        if (!fx || fx.back < 0) { stopMoonoLayer(); return; }
        moonoLayer.fx = null;
        moonoLayer.ctl.setPage(fx.back);
        ui.redraw(); ui.paintLeds();
    }
    function readMoonoSound(t) {
        if (tracks[t].output !== OUT_MOONO || typeof host_module_get_param !== "function") return;
        if (moonoPending.some(([pt]) => pt === t)) return;      /* its saved sound not given yet: the voice's isn't it (2026-12-13: an autosave read the default over it) */
        const v = host_module_get_param("mno:" + t + ":state");
        if (typeof v === "string" && v.length) tracks[t].mstate = v;
    }
    function readMoonoSounds() { tracks.forEach((tr, t) => { if (tr.output === OUT_MOONO) readMoonoSound(t); }); }
    /* a project loaded (or a track's route sent): its saved sound to the voice, after the route */
    function giveMoonoSound(t) { if (tracks[t].output === OUT_MOONO) moonoPending.push([t, tracks[t].mstate || null]); }   /* (and its per-step values) */
    /* the track's Moono exists in the DSP: its route has landed (the route is resent until it does;
     * a sound sent before that is dropped, so it waits here) */
    function moonoReady(t) {
        if (typeof host_module_get_param !== "function") return true;
        const v = host_module_get_param("mno:" + t + ":preset");
        return typeof v === "string" && v.length > 0;
    }
    function moonoTick() {
        const wait = [];
        while (moonoPending.length) {
            const item = moonoPending.shift(), [t, st] = item;
            if (tracks[t].output !== OUT_MOONO || typeof host_module_set_param !== "function") continue;
            if (!moonoReady(t)) { wait.push(item); continue; }   /* not yet: next tick */
            if (st !== null) host_module_set_param("mno:" + t + ":state", st);
            host_module_set_param("mno:" + t + ":engine", tracks[t].dfam ? "dfam" : "moono");   /* (its sound says it too; a new track's doesn't) */
            if (ui.dfamGiven) ui.dfamGiven(t);
            moonoAdoptMotion(t);
            sendMoonoLocks(t);                               /* (bases taken from the sound just given) */
        }
        moonoPending.push(...wait);
        if (!moonoLayer) { if (mlRec) mlockEnd(); return; }
        if (tracks[moonoLayer.t].output !== OUT_MOONO) { stopMoonoLayer(); return; }   /* its track left MOONO */
        const now = Date.now(), ctl = moonoLayer.ctl;
        if (moonoLayer.touched >= 0 && ui.ccRecording() && moonoHeldStep(moonoLayer.t) < 0) {   /* recording: the touched knob, every point passed */
            const k0 = ctl.target(moonoLayer.touched), k = k0 && moonoLockKey(k0), v = k0 ? ctl.state.values[k0] : null;
            if (k && moonoLockable(k) && v !== null && v !== undefined) mlockRecord(moonoLayer.t, k, moonoEng(k, v));
        }
        if (mlRec && moonoLayer.touched < 0 && hold.held < 0) mlockEnd();   /* the gesture's over: one undo */
        {   /* a step held: the knobs show its values (and the pictures draw them); let go, the knobs' own */
            const h = moonoHeldStep(moonoLayer.t), n = ui.heldSteps().length;
            const label = h >= 0 ? "STEP " + (h + 1) + (n > 1 ? " +" + (n - 1) : "") : null;
            if (label !== ctl.state.heldLabel) { ctl.state.heldLabel = label; ctl.refresh(); }
        }
        mlockFlush(false);
        ctl.poll(now);
        if (!ui.menuOpen() && (ctl.state.dirty || now - moonoLayer.drawnAt >= MOONO_REDRAW_MS)) ui.redraw();
        if (ui.tickCount() % 4 === 0) {                           /* RATE pulses; an automated control's knob blinks */
            const want = moonoKnobColors(ctl), off = Math.floor(now / 300) % 2;
            for (let k = 0; k < 8; k++) ui.leds().button(CC_KNOB1 + k, off && ctl.marked(ctl.target(k)) ? C_DARKGREY : want[k]);
        }
    }
    /* Moono's screen has the knobs, their touches, the jog, the arrows, Delete, Shift and Back; Sample
     * comes back; the rest (pads, steps, transport, track select) is still seque's. A menu opened
     * over it has them all until it closes. */
    let moonoDel = null;
    function moonoInput(type, d1, d2) {
        if (ui.menuOpen()) return false;
        const ctl = moonoLayer.ctl, now = Date.now(), press = d2 > 0, wasFx = fxShown();
        if (moonoDel && d1 !== CC_DELETE && d1 !== CC_SHIFT && press && (type === 0x90 || type === 0xB0)) moonoDel.used = true;   /* Delete + something: not a clear */
        if (type === 0x90 || type === 0x80) {
            if (d1 > 7) return false;
            const on = type === 0x90 && d2 >= 64;
            ctl.knobTouch(d1, on, now);
            if (on) moonoLayer.touched = d1; else if (moonoLayer.touched === d1) moonoLayer.touched = -1;
            ui.redraw(); return true;
        }
        if (type !== 0xB0) return false;
        if (d1 >= CC_KNOB1 && d1 < CC_KNOB1 + 8) { ctl.setShift(ui.shiftHeld()); ctl.knobTurn(d1 - CC_KNOB1, moonoDelta(d2), now); ui.markDirty(); }
        else if (d1 === CC_JOG) ctl.jog(moonoDelta(d2), now);
        else if (d1 === CC_JOG_CLICK) { if (press) ctl.jogClick(); ui.markDirty(); }
        else if (d1 === CC_LEFT || d1 === CC_RIGHT) { if (press) ctl.arrow(d1 === CC_LEFT ? -1 : 1); }
        else if (d1 === CC_DELETE) {                        /* + a knob: that knob; + a mode button: as on seque's side */
            ui.clearDelete(); ctl.setDelete(press);
            if (press) moonoDel = { at: now, used: false };
            else { if (moonoDel && !moonoDel.used) ui.showToast("DELETE + MODE: CLEAR", 1200); moonoDel = null; }
        }
        else if (moonoDel && press && ui.deleteMode && ui.deleteMode(d1)) { /* Delete + a mode button: clear (Gen: a new line) */ }
        else if (d1 === CC_SHIFT) { ui.setShift(press); ctl.setShift(press); ui.paintLeds(); }
        else if (d1 === CC_BACK) { if (press && !ctl.back()) stopMoonoLayer(); }
        else if (d1 === CC_SAMPLE) { if (press) stopMoonoLayer(); }
        else return false;
        if (moonoLayer && moonoLayer.visit && !moonoLayer.ctl.state.presets) stopMoonoLayer();   /* (only here for the presets) */
        if (fxShown() !== wasFx) ui.paintLeds();                  /* (mode button 3 lit on FX) */
        ui.redraw();
        return true;
    }

    return {
        get layer() { return moonoLayer; },             /* { t, ctl, drawnAt, touched } while Moono has the screen */
        drop() { moonoLayer = null; },                   /* its screen failed: seque's back */
        start: startMoonoLayer, presets: openMoonoPresets, stop: stopMoonoLayer, tick: moonoTick, input: moonoInput,
        fxShown, fxDown, fxLeave,
        readSound: readMoonoSound, readSounds: readMoonoSounds, giveSound: giveMoonoSound,
        queueLocks(t) { moonoPending.push([t, null]); },  /* its per-step values (after its sound) */
        sendLocks: sendMoonoLocks,
    };
}
