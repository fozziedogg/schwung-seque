/*
 * Projects (Shift + Step 1): several songs, each saved on its own as you
 * work (autosave goes to the open one). An index file lists them, says which
 * is open and holds the settings that belong to the rig, not a song (Clock,
 * Clock out, Setup / Workflow, repeat rates): they stay when you switch.
 *
 *   <dir>/projects-a.json, projects-b.json   the index, two alternating copies
 *   <dir>/p<id>/state-a.json, state-b.json   one project (createStore)
 *
 * The host can't list or delete files: the index is the list, and a deleted
 * project's copies are blanked. Before projects, the one save lived in <dir>
 * itself: it becomes the first project (the old files are left as they are).
 *
 * Pure apart from the injected io (as createStore). Unit-tested.
 */

import { createStore, restoreSettings } from "./store.mjs";

export const NAME_MAX = 12;
export const NAME_CHARS = " ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-";
/* Settings kept by the rig, not the project. */
export const GLOBAL_KEYS = ["src", "clockOut", "fullVel", "quant", "metro", "metroLevel", "countIn", "recMode", "patQuant", "linkSwitch", "linkCopy", "mutMode", "repRates"];
const INDEX = ["projects-a.json", "projects-b.json"];
const PROJECTS_MAX = 64;              /* read from the index (older versions allowed 64) */
export const PROJECTS_NEW_MAX = 32;   /* new / duplicate stop here (user 2026-12-13) */

export const autoName = (n) => "PROJECT " + String(n).padStart(2, "0");

/* A name, cleaned: the characters the jog can pick, trimmed, never empty. */
export function cleanName(s, dflt = "PROJECT") {
    const t = String(s == null ? "" : s).toUpperCase().split("").filter((c) => NAME_CHARS.includes(c)).join("").slice(0, NAME_MAX).trim();
    return t || dflt;
}

/* Renaming with the jog: turn the character at pos by delta (wrapping through
 * NAME_CHARS); a position past the end adds a character. -> the new name. */
export function nameTurn(name, pos, delta) {
    const chars = name.padEnd(pos + 1, " ").split("");
    const i = NAME_CHARS.indexOf(chars[pos]);
    const n = NAME_CHARS.length;
    chars[pos] = NAME_CHARS[(((i < 0 ? 0 : i) + delta) % n + n) % n];
    return chars.join("").slice(0, NAME_MAX);
}
/* "MY SONG" -> "MY SONG 2", "MY SONG 2" -> "MY SONG 3", kept unique in names. */
export function copyName(name, names) {
    const m = /^(.*?)(?: ([1-9]\d*))?$/.exec(name);   /* "PROJECT 01": 01 is a name, not a copy number */
    const base = m[1] || name;
    for (let k = m[2] ? +m[2] + 1 : 2; ; k++) {
        const suffix = " " + k;
        const n = base.slice(0, NAME_MAX - suffix.length).trimEnd() + suffix;
        if (!names.includes(n)) return n;
    }
}

export function createProjects(io, dir) {
    let index = null;                     /* { cur, nextNum, nextId, list: [{ id, name }], global } */
    let counter = 0, slot = 0;            /* the index copies, as createStore */
    const stores = new Map();
    const storeOf = (id) => { if (!stores.has(id)) stores.set(id, createStore(io, dir + "/p" + id)); return stores.get(id); };

    function readIndex() {
        let best = null;
        INDEX.forEach((name, i) => {
            let o = null;
            try { o = JSON.parse(io.read(dir + "/" + name) || "null"); } catch (_e) { o = null; }
            if (!o || !Array.isArray(o.list) || !Number.isInteger(o.counter)) return;
            if (!best || o.counter > best.o.counter) best = { o, i };
        });
        if (!best) return null;
        counter = best.o.counter; slot = 1 - best.i;
        const seen = new Set();
        const list = best.o.list.filter((p) => p && Number.isInteger(p.id) && p.id > 0 && !seen.has(p.id) && seen.add(p.id))
            .slice(0, PROJECTS_MAX).map((p) => ({ id: p.id, name: cleanName(p.name) }));
        if (!list.length) return null;
        const maxId = Math.max(...list.map((p) => p.id));
        return {
            cur: list.some((p) => p.id === best.o.cur) ? best.o.cur : list[0].id,
            nextId: Math.max(maxId + 1, Number.isInteger(best.o.nextId) ? best.o.nextId : 0),
            nextNum: Number.isInteger(best.o.nextNum) && best.o.nextNum > 0 ? best.o.nextNum : list.length + 1,
            list, global: best.o.global && typeof best.o.global === "object" ? best.o.global : null,
        };
    }
    function writeIndex() {
        io.ensureDir(dir);
        const ok = io.write(dir + "/" + INDEX[slot], JSON.stringify({ ...index, counter: ++counter }));
        if (ok) slot = 1 - slot;
        return ok;
    }
    const pickGlobal = (s) => Object.fromEntries(GLOBAL_KEYS.filter((k) => k in s).map((k) => [k, Array.isArray(s[k]) ? s[k].slice() : s[k]]));
    const entry = (id) => index.list.find((p) => p.id === id) || null;

    /* A project's save with the rig's settings on top. */
    function loadProject(id, defaults) {
        const got = storeOf(id).load(defaults);
        if (!got) return null;
        if (index.global) Object.assign(got.settings, pickGlobal(restoreSettings(index.global, got.settings)));
        return got;
    }

    return {
        get current() { return index ? index.cur : 0; },
        get name() { const p = index && entry(index.cur); return p ? p.name : ""; },
        list() { return index ? index.list.map((p) => ({ ...p })) : []; },
        names() { return index ? index.list.map((p) => p.name) : []; },
        /* Start up: the open project -> { settings, tracks, pats } or null (a
         * fresh project, nothing saved yet). Makes the index on a first start. */
        load(defaults) {
            index = readIndex();
            if (!index) {
                /* first start with projects: the old single save becomes PROJECT 01 */
                let old = null;
                try { old = createStore(io, dir).load(defaults); } catch (_e) { old = null; }
                index = { cur: 1, nextId: 2, nextNum: 2, list: [{ id: 1, name: autoName(1) }], global: null };
                if (old) storeOf(1).save(old.settings, old.tracks, old.pats);
                writeIndex();
                return old;
            }
            return loadProject(index.cur, defaults);
        },
        /* Autosave: the open project, and the rig's settings in the index. */
        save(settings, tracks, pats) {
            if (!index) return false;
            const ok = storeOf(index.cur).save(settings, tracks, pats);
            const g = pickGlobal(settings);
            if (JSON.stringify(g) !== JSON.stringify(index.global)) { index.global = g; writeIndex(); }
            return ok;
        },
        /* Switch to project id (save the open one first). -> its save or null (empty). */
        open(id, defaults) {
            if (!index || !entry(id)) return null;
            index.cur = id;
            writeIndex();
            return loadProject(id, defaults);
        },
        /* A new project, open (the caller empties the tracks and saves). -> its id. */
        create(name) {
            if (!index || index.list.length >= PROJECTS_NEW_MAX) return 0;
            const id = index.nextId++;
            const n = name ? cleanName(name) : autoName(index.nextNum++);
            index.list.push({ id, name: n });
            index.cur = id;
            writeIndex();
            return id;
        },
        /* A copy of the open project, open (the caller saves into it). -> its id. */
        duplicate() {
            if (!index) return 0;
            return this.create(copyName(this.name, this.names()));
        },
        rename(id, name) {
            const p = index && entry(id);
            if (!p) return false;
            p.name = cleanName(name, p.name);
            return writeIndex();
        },
        /* Not the open one (load another first). */
        remove(id) {
            if (!index || id === index.cur || !entry(id)) return false;
            index.list = index.list.filter((p) => p.id !== id);
            writeIndex();
            for (const f of ["state-a.json", "state-b.json"]) io.write(dir + "/p" + id + "/" + f, "");
            stores.delete(id);
            return true;
        },
        /* Reorder: project id to position to (0 = first), the others closing up. */
        move(id, to) {
            const p = index && entry(id);
            if (!p || !Number.isInteger(to)) return false;
            const rest = index.list.filter((x) => x !== p), at = Math.max(0, Math.min(rest.length, to));
            if (index.list[at] === p) return true;
            rest.splice(at, 0, p);
            index.list = rest;
            return writeIndex();
        },
        get full() { return !!index && index.list.length >= PROJECTS_NEW_MAX; },
    };
}
