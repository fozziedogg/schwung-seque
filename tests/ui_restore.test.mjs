/* Save from one UI instance, then open a fresh one and check it restores and tells the DSP. */
import { test } from "node:test";
import assert from "node:assert/strict";

const files = new Map();
const params = [];
let dspStatus = "ack=0";
Object.assign(globalThis, {
    clear_screen() {}, print() {}, fill_rect() {}, draw_rect() {}, draw_line() {},
    text_width: (s) => s.length * 5,
    move_midi_internal_send: () => true,
    move_midi_external_send: () => true,
    host_module_set_param: (k, v) => { params.push(v); },
    host_module_get_param: (k) => (k === "status" ? dspStatus : null),
    host_read_file: (p) => (files.has(p) ? files.get(p) : null),
    host_write_file: (p, t) => { files.set(p, t); return true; },
    host_ensure_dir: () => true,
    host_suspend_overtake: () => {},
});
const ticks = (n) => { for (let i = 0; i < n; i++) globalThis.tick(); };
/* Acknowledge what was actually sent: the last batch's sequence number. */
const lastSeq = () => { for (let i = params.length - 1; i >= 0; i--) { const m = /^(\d+)\|/.exec(params[i]); if (m) return Number(m[1]); } return 0; };
const sync = () => { for (let k = 0; k < 12; k++) { dspStatus = `ack=${lastSeq()}`; ticks(1); } };
const midi = (...b) => globalThis.onMidiMessageInternal(b);

test("edits are saved on going to Move (Shift+Step 13), and a fresh open restores them", async () => {
    await import("../src/ui.js?first");
    globalThis.init(); sync();
    midi(0x90, 68 + 2, 100); midi(0x80, 68 + 2, 0);       /* pad 2 = E3 */
    midi(0x90, 16 + 3, 127); midi(0x80, 16 + 3, 0);       /* tap: step 4 = E3 */
    midi(0x90, 16 + 3, 127); midi(0xB0, 74, 10); midi(0x80, 16 + 3, 0);  /* nudge +5 (2 detents each) */
    midi(0xB0, 88, 127); midi(0x90, 16 + 6, 127); midi(0x80, 16 + 6, 0); midi(0xB0, 88, 0);  /* mute track 7 */
    sync();
    assert.equal([...files.keys()].filter((k) => k.includes("state-")).length, 0, "not saved while still editing");
    midi(0xB0, 49, 127); midi(0x90, 16 + 12, 127); midi(0x80, 16 + 12, 0); midi(0xB0, 49, 0);  /* Shift+Step 13: save + go to Move */
    assert.ok([...files.keys()].some((k) => /p1\/state-/.test(k)), "saved into the open project");

    params.length = 0; dspStatus = "ack=0";
    await import("../src/ui.js?second");                  /* a fresh UI, as after Shift+Back */
    globalThis.init(); sync();
    const cmds = params.join(";");
    assert.match(cmds, /stp 0 3 100 1 5 0 100 1 0 0 0 64/);
    assert.match(cmds, /mute 6 1/);
});

test("Projects (Shift+Step 1): the open one on top, then New (straight to its name, a click: done); loading brings it back; rename by jog", async () => {
    params.length = 0; dspStatus = "ack=0";
    await import("../src/ui.js?projects");
    globalThis.init(); sync();
    const jog = (d) => midi(0xB0, 14, d < 0 ? 128 + d : d), click = () => { midi(0xB0, 3, 127); midi(0xB0, 3, 0); };
    const projectsPage = () => { midi(0xB0, 49, 127); midi(0x90, 16, 127); midi(0x80, 16, 0); midi(0xB0, 49, 0); sync(); };
    const index = () => ["a", "b"].map((x) => files.get("/data/UserData/schwung/seque/projects-" + x + ".json")).filter(Boolean).map(JSON.parse).sort((x, y) => y.counter - x.counter)[0];

    projectsPage();
    let at = params.length;
    jog(1); click(); sync();                              /* row 2: New project (row 1: the open one) */
    assert.match(params.slice(at).join(";"), /panic/, "the tracks are wiped");
    jog(1); midi(0xB0, 62 + 1, 127); jog(1); click(); sync();   /* straight to its name: P -> Q, Right, R -> S; click: done */
    assert.deepEqual(index().list.map((p) => p.name), ["PROJECT 01", "QSOJECT 02"]);
    assert.equal(index().cur, 2);

    projectsPage();
    jog(2); click(); sync();                              /* QSOJECT 02 (open), New, PROJECT 01 > */
    at = params.length;
    click(); for (let k = 0; k < 30; k++) sync();         /* Load (a lot to send) */
    const out = params.slice(at).join(";");
    assert.match(out, /stp 0 3 100 1 5 0 100 1 0 0 0 64/, "its steps are back");
    assert.match(out, /mute 6 1/);
    assert.equal(index().cur, 1);

    projectsPage();
    click(); sync();                                      /* row 1: PROJECT 01 (open): Rename, Duplicate */
    click();                                              /* Rename */
    jog(1);                                               /* P -> Q */
    midi(0xB0, 51, 127); midi(0xB0, 51, 0);              /* Back: done */
    assert.equal(index().list[0].name, "QROJECT 01");
});

test("a reopen keeps FOLLOW, the keyboard lock and EVOL's variation (its seed)", async () => {
    params.length = 0; dspStatus = "ack=0";
    await import("../src/ui.js?keep1");
    globalThis.init(); sync();
    for (const k of [0, 1, 2, 3]) { midi(0x90, 68 + k, 100); midi(0x80, 68 + k, 0); midi(0x90, 16 + k, 127); midi(0x80, 16 + k, 0); }
    midi(0xB0, 49, 127); midi(0x90, 16 + 12, 127); midi(0x80, 16 + 12, 0); midi(0xB0, 49, 0);   /* save + to Move */
    for (const [k, v] of files) if (/state-/.test(k) && v) {
        const o = JSON.parse(v);
        o.settings.chordSrc = 5; o.settings.kbLock = o.settings.kbLock || []; o.settings.kbLock[0] = 4;
        o.tracks[0].follow = 1; o.tracks[0].mutAmt = 60; o.tracks[0].evolv = 1; o.tracks[0].evoSeed = 12345;
        files.set(k, JSON.stringify(o));
    }
    const reopen = async (tag) => {
        params.length = 0; dspStatus = "ack=0";
        await import("../src/ui.js?" + tag);
        globalThis.init(); sync();
        return params.join(";");
    };
    const a = await reopen("keep2"), b = await reopen("keep3");
    assert.match(a, /csrc 5/); assert.match(a, /fol 0 1 /); assert.match(a, /ktr 0 4/);
    const steps = (c) => (c.match(/stp 0 \d [^;]*/g) || []).join("|");
    assert.ok(steps(a).length > 0);
    assert.equal(steps(a), steps(b), "the same EVOL variation each reopen");
});
