/* Load the real ui.js against a fake Schwung host and drive its lifecycle. */
import { transposeInScale } from "../src/lib/scales.mjs";
import { test, after } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { trackDim } from "../src/lib/model.mjs";
import { voicePattern } from "../src/lib/euclid.mjs";

const sent = { internal: [], external: [], params: [], printed: [], font: null, injected: [] };
let dspStatus = "ver=3,ack=0,play=0,pos=-1,bpm=1200";
let dspRec = "n=0";
let dspPass = "";

/* A fake clock: the UI reads time only through Date.now(), so tests move it
 * forward instantly (wait(ms)) instead of sleeping. */
let fakeNow = Date.UTC(2026, 10, 24, 12);
Date.now = () => fakeNow;
const wait = (ms) => { fakeNow += ms; };

Object.assign(globalThis, {
    clear_screen() {}, fill_rect() {}, draw_rect() {}, draw_line() {},
    print: (x, y, t) => { sent.printed.push(String(t)); },
    set_font: (p) => { sent.font = p; return true; },
    text_width: (s) => s.length * 5,
    move_midi_internal_send: (p) => (sent.internal.push(p), true),
    move_midi_external_send: (p) => (sent.external.push(p), true),
    host_module_set_param: (k, v) => { sent.params.push([k, v]); },
    host_module_get_param: (k) => (k === "status" ? dspStatus : k === "rec" ? dspRec : k.startsWith("pass:") ? dspPass : k.startsWith("mno:") ? "0.5" : null),   /* a MOONO track's synth: every value 0.5 */
    host_suspend_overtake: () => { sent.suspends = (sent.suspends || 0) + 1; },
    shadow_set_overtake_suppress_master_volume: (v) => { sent.suppressVol = v; },
    move_midi_inject_to_move: (p) => { sent.injected.push(p); },
    host_exit_module: () => { sent.exits = (sent.exits || 0) + 1; },
    shadow_set_overtake_suppress_sysex: (v) => { sent.suppressSysex = v; },
    /* a devices.json (the user's own gear): two made-up devices */
    host_read_file: (p) => (p.endsWith("/devices.json") ? JSON.stringify({ devices: [
        { name: "SYNTH A", params: [["FREQ", "FILT FREQ", 74], ["RES", "RESONANCE", 75], ["FENV", "FILT ENV", 77], ["AATK", "AMP ATTACK", 79],
            ["ADEC", "AMP DECAY", 81], ["AREL", "AMP RELEASE", 83], ["DLY", "DELAY SEND", 84], ["REV", "REVERB SEND", 85]],
          knobs: ["FREQ", "RES", "FENV", "AATK", "ADEC", "AREL", "DLY", "REV"] },
        { name: "SYNTH B", params: [["SPD", "SPEED", 46], ["STRT", "START", 48], ["MAC1", "MACRO 1", 46, 15]], knobs: ["SPD", "STRT"],
          drums: [["BD", "KICK", 35], ["SD", "SNARE", 40]] },
        { name: "SLOTSYN", on: "move", params: [["CUT", "CUTOFF", 20]] },   /* lives in a Move track's slot */
    ] }) : null),
    /* Move's Set: C Major at 98 BPM (an unknown scale name would keep Major) */
    host_get_move_info: () => ({ valid: true, rootNote: 0, scale: "Major", tempo: 98 }),
});

await import("../src/ui.js");
const cmds = () => sent.params.map(([, v]) => v).join(";");
const needsRedraw = () => { cc(49, 127); };   /* Shift again: forces a redraw */
/* Gen's line as last sent: the steps from the last gen command, the notes from the gl pieces */
const genLineNow = () => {
    const cs = cmds().split(";").map((x) => x.replace(/^\d+\|/, ""));
    const g = cs.filter((c) => c.startsWith("gen 9 ")).pop().split(" ").map(Number);
    const steps = g[6], line = new Array(64).fill(-1);
    for (const c of cs) if (c.startsWith("gl 9 ")) { const a = c.split(" ").map(Number); a.slice(3).forEach((n, k) => { line[a[2] + k] = n; }); }
    return line.slice(0, steps);
};
const ticks = (n) => { for (let i = 0; i < n; i++) globalThis.tick(); };
const midi = (...b) => globalThis.onMidiMessageInternal(b);
const pad = (i, on = true) => midi(on ? 0x90 : 0x80, 68 + i, on ? 100 : 0);
const step = (i, on = true) => midi(on ? 0x90 : 0x80, 16 + i, on ? 127 : 0);
const cc = (n, v) => midi(0xB0, n, v);
let ack = 0;
/* Like the real DSP: acknowledge whatever has been sent so far, every tick. */
const lastSeq = () => { const p = sent.params[sent.params.length - 1]; return p ? parseInt(p[1], 10) : 0; };
const sync = (n = 12) => {
    for (let i = 0; i < n; i++) { ack = lastSeq(); dspStatus = `ver=3,ack=${ack},play=0,pos=-1,bpm=1200`; globalThis.tick(); }
};

/* Shift + mode button 2 (Arp -> Euclid -> Gen -> POLY) until `name` (arp / euc / gen / poly) comes on, on the selected track. */
const goMode = (name) => {
    for (let k = 0; k < 5; k++) {
        const at = sent.params.length;
        cc(49, 127); cc(42, 127); cc(42, 0); cc(49, 0); sync();
        if (new RegExp("[|;]" + name + " \\d+ 1( |;|$)").test(";" + sent.params.slice(at).map(([, v]) => v).join(";"))) return;
    }
    assert.fail("no " + name);
};
/* The same, unless it's on already, for track 10: where the last press's commands start. */
const toMode3 = (name) => {
    let at = sent.params.length;                         /* where the last press's commands start */
    for (let k = 0; k < 5; k++) {
        const last = cmds().split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => c.startsWith(name + " 9 ")).pop();
        if (last && last.startsWith(name + " 9 1 ")) return at;
        at = sent.params.length;
        cc(49, 127); cc(42, 127); cc(42, 0); cc(49, 0); sync();
    }
    return at;
};

test("init: key, scale and tempo from the Move Set; pads in 4ths from C3", () => {
    globalThis.init();
    ticks(12);
    assert.ok(sent.internal.length > 0, "LEDs painted");
    for (const c of ["ping 1", "pads 0 0", "src 0", "bpm 980", "clko 0"]) assert.ok(cmds().includes(c), c);
    assert.ok(cmds().includes("pmap 0 60 62 64 65 67 69 71 72"), cmds());
    assert.ok(cmds().includes("pmap 8 65 67 69 71 72 74 76 77"));
});

test("tap a step: toggles with the last chord (pads held together)", () => {
    pad(0); pad(2); pad(4); pad(0, false); pad(2, false); pad(4, false);   /* C3 E3 G3 */
    step(2); step(2, false);
    sync();
    assert.match(cmds(), /stp 0 2 100 1 0 0 100 1 0 0 0 60 64 67/);
    step(2); step(2, false);
    sync();
    assert.match(cmds(), /stp 0 2 100 1 0 0 100 1 0 0 0(;|$)/);
});

test("hold a step + pads sets its notes", () => {
    step(5); pad(12); pad(15); step(5, false);
    sync();
    assert.match(cmds(), /stp 0 5 100 1 0 0 100 1 0 0 0 72(;|$)/);         /* pad 12 = C4 */
    assert.match(cmds(), /stp 0 5 100 1 0 0 100 1 0 0 0 72 77/);           /* + pad 15 = F4 */
});

test("Session view: pads select tracks, Mute + pad mutes, pads stop playing notes", () => {
    cc(50, 127);                         /* Note/Session */
    sync();
    assert.match(cmds(), /pads -1 0/);
    pad(1); pad(1, false);               /* lower row -> track 10 */
    cc(88, 127); pad(11); pad(11, false); cc(88, 0); /* upper row -> mute track 4 */
    cc(50, 127);                         /* back to Note view */
    sync();
    assert.match(cmds(), /mute 3 1/);
    assert.match(cmds(), /pads 9 0/);    /* pads now play track 10 */
    step(0); step(0, false);
    sync();
    assert.match(cmds(), /stp 9 0 100/);
});

test("Mute + step N mutes track N; Mute + mode button mutes the selected track", () => {
    cc(88, 127); step(11); step(11, false); cc(43, 127); cc(88, 0);
    sync();
    assert.match(cmds(), /mute 11 1/);
    assert.match(cmds(), /mute 9 1/);
});

test("knobs 1 and 2 set velocity and length for NEW steps only", () => {
    step(6); step(6, false);                             /* a step made before */
    cc(71, 127); cc(71, 127); cc(72, 1);                 /* velocity 98, length 0.125 -> 0.25 */
    step(7); step(7, false);
    sync();
    assert.match(cmds(), /stp 9 6 100 1 0 0 100 1 0 0 0 /);
    assert.match(cmds(), /stp 9 7 98 2 0 0 100 1 0 0 0 /);
    assert.doesNotMatch(cmds(), /stp 9 6 98/, "the old step keeps its values");
});

test("hold a step + knobs edits that step, and release does not toggle it", () => {
    const before = sent.params.length;
    step(7);
    cc(71, 5);                                           /* knob 1: velocity 98 -> 103 */
    cc(72, 1);                                           /* knob 2: length 0.25 -> 0.5 */
    cc(73, 2);                                           /* knob 3: tune one scale degree up */
    cc(77, 127);                                         /* knob 7: spare, does nothing */
    step(7, false);
    sync();
    const after = sent.params.slice(before).map(([, v]) => v).join(";");
    assert.match(after, /stp 9 7 103 2 0 0 100 1 0 0 0 /);
    assert.match(after, /stp 9 7 103 4 0 0 100 1 0 0 0 /);
    const last = [...after.matchAll(/stp 9 7 (\d+) (\d+) (-?\d+) \d+ \d+ ([\d ]+)/g)].pop();
    assert.equal(last[1], "103"); assert.equal(last[2], "4");
    assert.doesNotMatch(after, /stp 9 7 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+(;|$)/, "never cleared");
});
test("LEN past the longest = INF (a drone: the DSP's 255); back down again", () => {
    step(7); for (let k = 0; k < 80; k++) { cc(72, 1); sync(); } step(7, false); sync();
    assert.match(cmds(), /stp 9 7 103 255 /);
    step(7); for (let k = 0; k < 80; k++) { cc(72, 127); sync(); } cc(72, 1); sync(); cc(72, 1); sync(); step(7, false); sync();
    assert.match(cmds(), /stp 9 7 103 4 /);
});

test("hold a step + knob 4 nudges it early or late", () => {
    const before = sent.params.length;
    step(7); cc(74, 6); cc(74, 126); step(7, false);     /* +3, then -1 -> +2 (2 detents per value) */
    step(6); cc(74, 112); step(6, false);                /* -8 */
    sync();
    const after = sent.params.slice(before).map(([, v]) => v).join(";");
    assert.match(after, /stp 9 7 103 4 2 0 100 1 0 0 0 /);
    assert.match(after, /stp 9 6 100 1 -8 0 100 1 0 0 0 /);
});

test("hold a step + knobs 5-8: probability, condition, ratchets, ratchet velocity", () => {
    const before = sent.params.length;
    step(7);
    cc(75, 106);                                         /* knob 5: probability 100 -> 11 stops down -> 50% */
    cc(76, 2);                                           /* knob 6: condition ALWAYS -> PRE */
    cc(77, 12);                                          /* knob 7: ratchets 1 -> 4 */
    cc(78, 10);                                          /* knob 8: ratchet velocity +50 (2 detents per 10) */
    step(7, false);
    sync();
    const after = sent.params.slice(before).map(([, v]) => v).join(";");
    assert.match(after, /stp 9 7 103 4 2 1 50 4 50 0 0 /);
    step(7); for (const k of [4, 5, 6, 7]) { cc(119, 127); midi(0x90, k, 127); midi(0x80, k, 0); cc(119, 0); } step(7, false);
    sync();
    assert.match(sent.params.slice(before).map(([, v]) => v).join(";"), /stp 9 7 103 4 2 0 100 1 0 0 0 /, "Delete + touch resets each");
});
test("knobs on an empty held step do nothing; release still toggles it", () => {
    const before = sent.params.length;
    step(12); cc(71, 5); step(12, false);
    sync();
    const after = sent.params.slice(before).map(([, v]) => v).join(";");
    assert.match(after, /stp 9 12 98 2 0 0 100 1 0 0 0 /);               /* filled with the defaults */
});

test("Up/Down shift the octave and remap the pads", () => {
    cc(55, 127); cc(55, 0);
    sync();
    assert.ok(cmds().includes("pmap 0 72 74 76 77 79 81 83 84"));   /* C4 */
    cc(54, 127); cc(54, 0); cc(54, 127); cc(54, 0);
    sync();
    assert.ok(cmds().includes("pmap 0 48 50 52 53 55 57 59 60"));   /* C2 */
});

test("Move's Shift + step pages: 2 Setup (clock, clock out), 5 Tempo, 7 Groove; Play then runs the clock", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const shiftStep = (i) => { cc(49, 127); step(i); step(i, false); cc(49, 0); };
    shiftStep(4);                                        /* Shift + Step 5: Tempo */
    jog(2);                                              /* one setting: the jog changes it; following Move: not changed */
    shiftStep(4);
    sync();
    assert.doesNotMatch(cmds(), /bpm 1000/);
    shiftStep(1);                                        /* Shift + Step 2: Setup */
    click(); jog(1); click();                            /* Clock -> Internal */
    jog(1); click(); jog(1); click();                    /* Clock out -> On */
    shiftStep(1);
    shiftStep(4); jog(2); shiftStep(4);                  /* Tempo +2.0 */
    shiftStep(6); sync();                                /* Shift + Step 7: the Groove page, OFF to start */
    click(); jog(1); click(); sync();                    /* Groove OFF -> SWING, one step on (its own 62%) */
    assert.match(cmds(), /swg 62/);
    jog(1); click(); jog(4); click(); sync();            /* Amount: the swing itself, 62 -> 66% */
    assert.match(cmds(), /swg 66/);
    jog(-1);                                             /* back up to Groove */
    click(); jog(1); click(); sync();                    /* -> the first groove (swing straight under it) */
    jog(1); click(); jog(-6); click(); sync();           /* its Amount down to 70% (5% a click) */
    assert.match(cmds(), /grv 1 70 /);
    jog(-1); click(); jog(1); click(); sync();           /* the next groove: back at 100% */
    const grvs = cmds().split(";").filter((c) => /^(\d+\|)?grv /.test(c)); assert.match(grvs.pop(), /grv 1 100 /, grvs.slice(-4).join(" / "));
    jog(-1); click(); jog(-1); click();                  /* and the first again */
    shiftStep(6);                                        /* Shift + Step 7 again: done */
    cc(85, 127);
    sync();
    for (const c of ["src 1", "bpm 1000", "swg 50", "grv 1 100 16 1", "clko 1", "play 1"]) assert.ok(cmds().includes(c), c);
});

test("Shift + Volume = tempo (Move's volume held back while Shift is down)", () => {
    const at = sent.params.length;
    cc(49, 127);
    assert.equal(sent.suppressVol, 1, "Move's volume held back");
    cc(79, 3);                                           /* Shift + Volume: +3 BPM */
    cc(49, 0);
    assert.equal(sent.suppressVol, 0);
    cc(79, 3);                                           /* Volume alone: nothing for seque */
    sync();
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /bpm 1030/);
    assert.doesNotMatch(out, /bpm 1060/);
    wait(850);                                           /* (its screen gone; no tick more: a recording test further on counts them) */
});

test("Shift+Step 9 Keys & Scales: layout change remaps", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    cc(49, 127); step(8); step(8, false); cc(49, 0);
    jog(2); click(); jog(2); click();                    /* Layout -> Chromatic */
    sync();
    assert.ok(cmds().includes("pmap 0 45 46 47 48 49 50 51 52"), "chromatic, C2 on the 4th pad");
    click(); jog(-2); click();                           /* back to In Key, 4ths */
    cc(49, 127); step(8); step(8, false); cc(49, 0);     /* close */
    sync();
});

test("Back closes a menu one level at a time and never leaves seque", () => {
    cc(49, 127); step(1); step(1, false); cc(49, 0);     /* open settings */
    cc(3, 127);                                          /* edit a row */
    cc(51, 127); cc(51, 0);                              /* stop editing */
    cc(51, 127); cc(51, 0);                              /* close */
    const before = sent.suspends || 0;
    cc(51, 127); cc(51, 0);                              /* nothing open: stays in seque */
    assert.equal(sent.suspends || 0, before);
});

test("Shift + Step 6 metronome (icon stays lit); Record: count-in, then recording; Record again punches out; during count-in cancels", () => {
    const icon = (i) => { const m = sent.internal.filter((p) => p[1] === 0xB0 && p[2] === 16 + i).pop(); return m ? m[3] : 0; };
    const recLed = () => { const m = sent.internal.filter((p) => p[1] === 0xB0 && p[2] === 86).pop(); return m && m[3]; };
    let at = sent.params.length;
    cc(49, 127); step(5); step(5, false); cc(49, 0); ticks(10); sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /met 1 50/);
    assert.equal(icon(5), 0x40, "metronome icon stays lit");
    cc(49, 127); step(5); step(5, false); cc(49, 0); ticks(10); sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /met 0 50/);
    assert.equal(recLed(), 0, "not recording: off");
    /* following Move: count in, then Move's Play is pressed */
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    cc(49, 127); step(1); step(1, false); cc(49, 0);
    jog(-5); click(); jog(-1); click();                  /* Setup: Clock -> Move */
    cc(49, 127); step(1); step(1, false); cc(49, 0);
    at = sent.params.length;
    const inj = sent.injected.length;
    cc(86, 127); cc(86, 0); sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /cin 1/);
    dspStatus = `ver=24,ack=${sent.params.length},play=1,pos=-1,pul=-1,bpm=1200,cin=90`;   /* Move playing, counting in */
    ticks(12);
    cc(86, 127); cc(86, 0); sync();                      /* Record again during the count-in: cancel, and stop Move */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /cin 0/);
    assert.deepEqual(sent.injected.slice(inj).filter((p) => p[2] === 85).map((p) => p[3]), [127, 0, 127, 0]);
    dspStatus = `ver=24,ack=${sent.params.length},play=0,pos=-1,pul=-1,bpm=1200,cin=0`;
    ticks(12);
    const inj1 = sent.injected.length;
    assert.equal(recLed(), 0);
    cc(86, 127); cc(86, 0); sync();                      /* count in again: Move starts now, its first bar counts in */
    assert.deepEqual(sent.injected.slice(inj1).filter((p) => p[2] === 85).map((p) => p[3]), [127, 0], "Move's Play pressed at once");
    dspStatus = `ver=23,ack=${sent.params.length},play=1,pos=0,pul=0,bpm=1200,cin=0`;
    ticks(12);
    assert.equal(recLed(), 1, "recording: red");
    cc(86, 127); cc(86, 0); ticks(5);
    assert.equal(recLed(), 0, "punched out");
    cc(86, 127); cc(86, 0); ticks(5);
    assert.equal(recLed(), 1, "punched in");
    dspStatus = `ver=23,ack=${sent.params.length},play=0,pos=-1,pul=-1,bpm=1200,cin=0`;
    ticks(12);
    assert.equal(recLed(), 0, "stopping ends recording");
    cc(49, 127); step(1); step(1, false); cc(49, 0);
    jog(-5); click(); jog(1); click();                   /* Clock back to Internal */
    cc(49, 127); step(1); step(1, false); cc(49, 0);
    /* Internal: the DSP counts in and starts itself; seque doesn't press Move's Play */
    at = sent.params.length;
    const inj2 = sent.injected.length;
    cc(86, 127); cc(86, 0); sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /cin 1/);
    dspStatus = `ver=23,ack=${sent.params.length},play=1,pos=0,pul=0,bpm=1200,cin=0`;
    ticks(12);
    assert.equal(recLed(), 1);
    assert.equal(sent.injected.slice(inj2).length, 0);
    cc(86, 127); cc(86, 0);
    dspStatus = `ver=23,ack=${sent.params.length},play=0,pos=-1,pul=-1,bpm=1200,cin=0`;
    ticks(12);
});

test("Setup: Quit seque asks on the whole screen; Back stays; a second jog click quits", async () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    sent.exits = 0;
    cc(49, 127); step(1); step(1, false); cc(49, 0);
    jog(20);                                             /* last row: Quit seque */
    click();
    assert.equal(sent.exits, 0, "first click only asks");
    wait(50);
    sent.printed.length = 0; ticks(5);
    assert.ok(sent.printed.includes("QUIT SEQUE?"), sent.printed.join("|"));
    assert.ok(!sent.printed.includes("Quit seque"), "the whole screen: no menu rows");
    jog(3); cc(51, 127); cc(51, 0);                      /* a turn is ignored; Back stays */
    click();                                             /* the menu again: this click asks again */
    assert.equal(sent.exits, 0);
    click();
    assert.equal(sent.exits, 1, "second click quits");
});

test("touching a knob takes over the screen with its name and value, then hands it back", async () => {
    step(7);                                             /* hold a filled step */
    midi(0x90, 4, 127);                                  /* touch knob 5 */
    sent.printed.length = 0;
    globalThis.onMidiMessageInternal([0xB0, 75, 1]);     /* turn it */
    wait(50);
    ticks(2);
    assert.ok(sent.printed.includes("PROBABILITY"), sent.printed.join("|"));
    assert.ok(sent.printed.includes("STEP 8"));
    assert.ok(sent.font.endsWith("font.png"), "always ends on the default font");
    midi(0x80, 4, 0);                                    /* release */
    step(7, false);
    wait(450);
    sent.printed.length = 0;
    ticks(2);
    wait(50);
    ticks(2);
    assert.ok(!sent.printed.includes("PROBABILITY"), "back to the main screen");
});

test("knob 4 transposes the track's sequence through the scale, live, steps keep their notes", () => {
    step(14); step(14, false);                           /* a fresh step with the last chord */
    sync();
    const m = cmds().match(/stp 9 14 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+ ([\d ]+)/);
    const orig = m[1].trim().split(" ").map(Number);
    const before = sent.params.length;
    cc(73, 4);                                           /* knob 3: +2 degrees */
    sync();
    const after = sent.params.slice(before).map(([, v]) => v).join(";");
    const moved = after.match(/stp 9 14 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+ ([\d ]+)/)[1].trim().split(" ").map(Number);
    assert.equal(moved.length, orig.length);
    assert.ok(moved.every((n, k) => n > orig[k] && n - orig[k] <= 4), moved + " vs " + orig);   /* 2 scale steps up */
    const n2 = sent.params.length;
    cc(73, 124);                                         /* -2: back to the original */
    sync();
    const back = sent.params.slice(n2).map(([, v]) => v).join(";").match(/stp 9 14 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+ ([\d ]+)/)[1];
    assert.equal(back.trim(), orig.join(" "));
});

test("Shift + knob 3 moves the transpose an octave of the scale at a time: one number", () => {
    step(14); step(14, false); step(14); step(14, false);   /* make sure step 15 holds the last chord */
    sync();
    const orig = [...cmds().matchAll(/stp 9 14 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+ ([\d ]+)/g)].pop()[1].trim().split(" ").map(Number);
    const before = sent.params.length;
    cc(49, 127); cc(73, 4); cc(49, 0);                   /* Shift + knob 3: +1 octave (+7 scale steps) */
    sync();
    const up = sent.params.slice(before).map(([, v]) => v).join(";").match(/stp 9 14 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+ ([\d ]+)/)[1];
    assert.equal(up.trim(), orig.map((n) => n + 12).join(" "));
    cc(49, 127); cc(73, 124); cc(49, 0);                 /* back to 0 */
    sync();
});
test("Delete + touch knob 3 resets the transpose; no panic", () => {
    cc(73, 6); cc(49, 127); cc(73, 4); cc(49, 0);        /* +3 steps, then +1 octave: one number */
    sync();
    const before = sent.params.length;
    cc(119, 127); midi(0x90, 2, 127); midi(0x80, 2, 0);  /* Delete + touch knob 3: transpose back to 0 */
    cc(119, 0);
    sync();
    const after = sent.params.slice(before).map(([, v]) => v).join(";");
    assert.doesNotMatch(after, /panic/);
    const last = [...after.matchAll(/stp 9 14 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+ ([\d ]+)/g)].pop()[1].trim();
    cc(49, 127); cc(119, 127); cc(119, 0); cc(49, 0);    /* Shift + Delete: panic */
    sync();
    assert.match(sent.params.slice(-3).map(([, v]) => v).join(";"), /panic/);
    /* back where it started: the same notes as with no transpose */
    step(14); step(14, false); step(14); step(14, false);
    sync();
    const plain = [...cmds().matchAll(/stp 9 14 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+ ([\d ]+)/g)].pop()[1].trim();
    assert.equal(last, plain);
});

test("button LEDs: working buttons lit, held ones bright, unused off", () => {
    const ccLed = (n) => { const m = sent.internal.filter((p) => p[1] === 0xB0 && p[2] === n).pop(); return m && m[3]; };
    globalThis.onResume(); ticks(30);
    assert.equal(ccLed(49), 0x40, "Shift lit");
    assert.equal(ccLed(51), 0x40, "Back lit");
    assert.equal(ccLed(119), 0x40, "Delete lit");
    assert.equal(ccLed(52), 0x40, "Capture lit");
    assert.equal(ccLed(60), 0x40, "Copy lit");
    assert.equal(ccLed(58), 0x40, "Loop lit");
    cc(49, 127); ticks(10);
    assert.equal(ccLed(49), 0x7c, "Shift bright while held");
    cc(49, 0); ticks(10);
    assert.equal(ccLed(49), 0x40);
});

test("Delete + step clears it; Undo brings it back; Shift+Undo redoes", () => {
    step(3); step(3, false);                             /* fill step 4 */
    sync();
    const filled = [...cmds().matchAll(/stp 9 3 (\d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+ [\d ]+)/g)].pop()[1].trim();
    const at = sent.params.length;
    cc(119, 127); step(3); step(3, false); cc(119, 0);   /* Delete + step 4 */
    sync();
    let out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /stp 9 3 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+(;|$)/, "cleared");
    assert.doesNotMatch(out, /panic/, "Delete was used: no panic");
    const at2 = sent.params.length;
    cc(56, 127); cc(56, 0);                              /* Undo */
    sync();
    out = sent.params.slice(at2).map(([, v]) => v).join(";");
    assert.ok(out.includes("stp 9 3 " + filled), "undo restores the step exactly");
    const at3 = sent.params.length;
    cc(49, 127); cc(56, 127); cc(56, 0); cc(49, 0);      /* Shift+Undo = redo */
    sync();
    out = sent.params.slice(at3).map(([, v]) => v).join(";");
    assert.match(out, /stp 9 3 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+(;|$)/, "redo clears it again");
    cc(56, 127); cc(56, 0); sync();                      /* undo again: refilled */
});

test("a cleared step re-tapped is fresh: last freely played notes, default values", () => {
    const stepCmd = (out, i) => [...out.matchAll(new RegExp("stp 9 " + i + " ([\\d -]+?)(;|$)", "g"))].pop()[1].trim();
    pad(0); pad(0, false);                               /* play one note freely */
    cc(119, 127); step(10); step(10, false); cc(119, 0); /* make sure step 11 is empty */
    let at = sent.params.length;
    step(10); step(10, false);                           /* a fresh tap: the reference */
    sync();
    const fresh = stepCmd(sent.params.slice(at).map(([, v]) => v).join(";"), 10);
    step(9); pad(20); pad(22); cc(71, 10); cc(72, 3); step(9, false);   /* build step 10 differently */
    cc(119, 127); step(9); step(9, false); cc(119, 0);   /* Delete + step 10 */
    at = sent.params.length;
    step(9); step(9, false);                             /* re-tap */
    sync();
    const again = stepCmd(sent.params.slice(at).map(([, v]) => v).join(";"), 9);
    assert.equal(again, fresh, "same as a fresh step: the step-edit pads and values are gone");
});

test("Delete + mode button clears the track; Delete + a pad held in Session view clears that track; one Undo each", () => {
    const at = sent.params.length;
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0);    /* Delete + mode button: track 10 */
    sync();
    let out = sent.params.slice(at).map(([, v]) => v).join(";");
    const sent10 = [...out.matchAll(/stp 9 (\d+) /g)].length;
    assert.ok(sent10 > 0, "the filled steps re-sent, empty");
    assert.doesNotMatch(out, /stp 9 \d+ \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+ \d/, "all empty");
    const at2 = sent.params.length;
    cc(56, 127); cc(56, 0); sync();                      /* one undo restores the whole track */
    out = sent.params.slice(at2).map(([, v]) => v).join(";");
    assert.match(out, /stp 9 \d+ \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+ \d/, "notes are back");
    cc(50, 127);                                         /* Session view */
    const at3 = sent.params.length;
    cc(119, 127); pad(1); wait(700); ticks(2); pad(1, false); cc(119, 0);   /* Delete + hold a pad: track 10 (lower row, 2nd) */
    sync();
    out = sent.params.slice(at3).map(([, v]) => v).join(";");
    assert.equal([...out.matchAll(/stp 9 (\d+) /g)].length, sent10);
    cc(56, 127); cc(56, 0); sync();
    cc(50, 127);                                         /* back to Note view */
    sync();
});

test("Loop: tap to latch; step buttons 9-16 are pages: two set the loop, double-tap = one page, jog = pages, Shift+jog = steps", async () => {
    const at = sent.params.length;
    cc(58, 127); cc(58, 0);                              /* tap Loop: latched */
    step(9); step(9, false); step(8); step(8, false);    /* pages 2 then 1 */
    sync();
    let out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /loop 9 0 32/);
    assert.doesNotMatch(out, /stp 9 (0|1) /, "steps are not edited in Loop mode");
    step(5); step(5, false); sync();                     /* buttons 1-8 do nothing */
    cc(14, 127);                                         /* jog -1: a page shorter */
    sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /loop 9 0 16;?.*$/);
    cc(49, 127); cc(14, 126); cc(49, 0);                 /* Shift + jog -2: two steps */
    sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /loop 9 0 14/);
    wait(350);        /* no accidental double-tap */
    step(10); step(10, false); step(10); step(10, false);    /* double-tap page 3 */
    sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /loop 9 32 16/);
    wait(350);
    step(8); step(8, false); step(8); step(8, false);    /* back to page 1 */
    sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /loop 9 0 16$/);
    const sus = sent.suspends || 0;
    cc(51, 127); cc(51, 0);                              /* Back leaves Loop mode */
    assert.equal(sent.suspends || 0, sus, "Back never leaves seque");
    const at2 = sent.params.length;
    step(5); step(5, false);                             /* normal step editing again */
    sync();
    assert.match(sent.params.slice(at2).map(([, v]) => v).join(";"), /stp 9 5 /);
    step(5); step(5, false); sync();                     /* put it back */
});

test("Loop held: momentary; releasing after using it leaves Loop mode", () => {
    const at = sent.params.length;
    cc(58, 127); step(8); step(9); cc(58, 0);            /* hold Loop, pages 1-2, release */
    step(2); step(2, false);                             /* now a normal step tap */
    sync();
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /loop 9 0 32/);
    assert.match(out, /stp 9 2 /);
    cc(58, 127); cc(58, 0); step(8); step(8, false); step(8); step(8, false); cc(58, 127); cc(58, 0);  /* back to page 1 */
    step(2); step(2, false); sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /loop 9 0 16/);
});

test("pages: Right goes to the + page; a step there grows the loop; Shift+Step 15 doubles; Left/Right page", () => {
    const at = sent.params.length;
    cc(63, 127); cc(63, 0);                              /* Right: page 2, the + page */
    step(4); step(4, false);                             /* a step there: step 21 */
    sync();
    let out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /stp 9 20 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+ \d/, "step 21 filled");
    assert.match(out, /loop 9 0 32/, "the loop grew to two pages");
    cc(63, 127); cc(63, 0); cc(63, 127); cc(63, 0);      /* page 3 (+), then not past it */
    const at2 = sent.params.length;
    step(0); step(0, false); sync();                     /* step 33 */
    assert.match(sent.params.slice(at2).map(([, v]) => v).join(";"), /stp 9 32 /);
    assert.match(sent.params.slice(at2).map(([, v]) => v).join(";"), /loop 9 0 48/);
    cc(56, 127); cc(56, 0); sync();                      /* undo: step and loop both back */
    assert.match(sent.params.slice(at2).map(([, v]) => v).join(";"), /loop 9 0 32/);
    cc(62, 127); cc(62, 0); cc(62, 127); cc(62, 0); cc(62, 127); cc(62, 0);  /* Left to page 1 */
    const at3 = sent.params.length;
    cc(49, 127); step(14); step(14, false); cc(49, 0);   /* Shift + Step 15: double */
    sync();
    out = sent.params.slice(at3).map(([, v]) => v).join(";");
    assert.match(out, /loop 9 0 64/);
    assert.match(out, /stp 9 52 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+ \d/, "step 21 copied to 53");
    cc(49, 127); step(14); step(14, false); cc(49, 0);   /* again: 8 pages */
    sync();
    assert.match(sent.params.slice(at3).map(([, v]) => v).join(";"), /loop 9 0 128/);
    assert.match(sent.params.slice(at3).map(([, v]) => v).join(";"), /stp 9 84 /, "step 21 copied to 85 too");
    const at4 = sent.params.length;
    cc(49, 127); step(14); step(14, false); cc(49, 0);   /* can't double past 8 pages */
    sync();
    assert.doesNotMatch(sent.params.slice(at4).map(([, v]) => v).join(";"), /loop 9 /);
    cc(56, 127); cc(56, 0); cc(56, 127); cc(56, 0); sync();   /* undo both doubles */
    assert.match(sent.params.slice(at3).map(([, v]) => v).join(";"), /loop 9 0 128.*loop 9 0 64.*loop 9 0 32/);
    cc(63, 127); cc(63, 0);                              /* page 2: clear step 21 */
    cc(119, 127); step(4); step(4, false); cc(119, 0);
    cc(62, 127); cc(62, 0);
    cc(58, 127); step(8); step(8, false); step(8); step(8, false); cc(58, 0);   /* loop back to page 1 */
    sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /loop 9 0 16(;[^l]*)?$/);
});

test("Copy: copy a step, paste it to others; Copy + pad copies a whole track in Session view", () => {
    step(1); pad(5); cc(71, 9); step(1, false);          /* step 2: a note, velocity changed */
    sync();
    const src = [...cmds().matchAll(/stp 9 1 ([\d -]+?)(;|$)/g)].pop()[1].trim();
    const at = sent.params.length;
    cc(60, 127); step(1); step(1, false); step(6); step(6, false); step(13); step(13, false); cc(60, 0);
    sync();
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.ok(out.includes("stp 9 6 " + src) && out.includes("stp 9 13 " + src), out);
    cc(56, 127); cc(56, 0); sync();                      /* undo the second paste only */
    let after = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(after, /stp 9 13 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+(;|$)/, "step 14 back to empty");
    cc(50, 127);                                         /* Session view */
    const at2 = sent.params.length;
    cc(60, 127); pad(1); pad(1, false); pad(4); pad(4, false); cc(60, 0);   /* copy T10 -> T13 */
    sync();
    after = sent.params.slice(at2).map(([, v]) => v).join(";");
    assert.ok(after.includes("stp 12 1 " + src), "track 13 got track 10's steps");
    assert.ok(new Set([...after.matchAll(/stp 12 (\d+) /g)].map((m) => m[1])).size >= 1, "track 13's filled steps sent");
    cc(50, 127); sync();                                 /* back to Note view */
});

test("Session view: track pads dim at rest, bright when their track plays a note", async () => {
    const padLed = (i) => { const m = sent.internal.filter((p) => p[1] === 0x90 && p[2] === 68 + i).pop(); return m && m[3]; };
    cc(50, 127);                                         /* Session view */
    ticks(20);
    const rest = padLed(12);                             /* track 5 (upper row) */
    assert.equal(rest, 63 + 2 * 11, "track 5 dim");
    dspStatus = `ver=10,ack=${sent.params.length},play=1,pos=0,pul=0,bpm=1200,trig=${1 << 4}`;
    ticks(12);
    assert.equal(padLed(12), 11, "track 5 bright: it just played");
    dspStatus = `ver=10,ack=${sent.params.length},play=1,pos=0,pul=1,bpm=1200,trig=0`;
    wait(120);
    ticks(12);
    assert.equal(padLed(12), 63 + 2 * 11, "dim again");
    dspStatus = `ver=10,ack=${sent.params.length},play=0,pos=-1,bpm=1200`;
    cc(50, 127); sync();                                 /* back to Note view */
});

test("Chords: button 1 again, pads play diatonic chords, step taps store them", () => {
    const at = sent.params.length;
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0);                              /* button 1 again: the Chords layout */
    sync();
    let out = sent.params.slice(at).map(([, v]) => v).join(";");
    /* track 10 is at octave C2 in C major: pad 0 = C2 triad, pad 1 = Dm */
    assert.match(out, /pchd 0 48 52 55(;|$)/);
    assert.match(out, /pchd 1 50 53 57(;|$)/);
    cc(119, 127); step(12); step(12, false); cc(119, 0); /* make sure step 13 is empty */
    const at2 = sent.params.length;
    pad(1); pad(1, false);                               /* play Dm */
    step(12); step(12, false);                           /* tap: stores Dm */
    sync();
    out = sent.params.slice(at2).map(([, v]) => v).join(";");
    assert.match(out, /stp 9 12 \d+ \d+ 0 0 100 1 0 0 0 50 53 57/);
    cc(119, 127); step(12); step(12, false); cc(119, 0); sync();   /* clear it again */
});

test("Chords mode: plain triads; knob 6 STRUM; 1-4 as in Notes", () => {
    const newStepVel = () => {                           /* tap empty step 13, read its velocity, clear it */
        const at = sent.params.length;
        step(12); step(12, false); sync();
        const v = Number(sent.params.slice(at).map(([, x]) => x).join(";").match(/stp 9 12 (\d+) /)[1]);
        cc(119, 127); step(12); step(12, false); cc(119, 0); sync();
        return v;
    };
    const v0 = newStepVel();
    const at = sent.params.length;
    cc(76, 8);                                           /* knob 6: strum 20 ms (2 detents per 5 ms) */
    cc(71, 127);                                         /* knob 1: velocity -1, same as Notes mode */
    sync(40);
    const out = sent.params.slice(at).map(([, v]) => v).join(";") + ";" + sent.params.map(([, v]) => v).join(";");
    assert.match(out, /pchd 0 48 52 55(;|$)/, "C major: a plain triad");
    assert.match(out, /pchd 23 \d/, "three rows of chords");
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /pchd (2[4-9]|3[01]) \d/, "the top row plays nothing");
    assert.match(out, /pstr 20/, "the pads strum");
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /sstm 9 /, "steps already there keep theirs");
    assert.equal(newStepVel(), v0 - 1, "knob 1 is new-step velocity in Chords mode too");
});

test("Chords mode: chord types while held, BORROW, voice leading; LEAD pad; knobs 5 BASS, 7 HOLD", () => {
    const outOf = (at) => sent.params.slice(at).map(([, v]) => v).join(";");
    let at = sent.params.length;
    pad(24 + 3); sync();                                 /* hold 7 */
    assert.match(outOf(at), /pchd 4 /, "the chord pads change while it's held");
    pad(24 + 3, false); sync();
    at = sent.params.length;
    pad(24 + 6); pad(1); pad(1, false); pad(24 + 6, false); sync();   /* BORROW + the 2nd degree */
    const d7 = outOf(at).match(/pchd 1 ([\d ]+)(;|$)/)[1].split(" ").map((x) => Number(x) % 12).sort((a, b) => a - b);
    assert.deepEqual(d7, [0, 2, 6, 9], "D7 (D F# A C): a secondary dominant");
    at = sent.params.length;
    pad(4); pad(4, false); sync();                       /* then G: the pads revoice from it */
    assert.match(outOf(at), /pchd \d+ /);
    at = sent.params.length;
    cc(77, 4); sync(40);                                 /* knob 7: HOLD on, off */
    assert.match(outOf(at), /phold 1/);
    cc(77, 124); sync(40);
    assert.match(outOf(at), /phold 0/);
    at = sent.params.length;
    cc(75, 4); sync(40);                                 /* knob 5: BASS 1 OCT DOWN */
    assert.match(outOf(at), /pchd 0 (3[6-9]|4[0-7]) /, "a bass note under each chord");
    cc(75, 124); sync(40);
    at = sent.params.length;
    pad(31); pad(31, false); sync();                     /* LEAD off: root position */
    assert.match(outOf(at), /pchd 0 48 52 55(;|$)/, "root position again");
    pad(31); pad(31, false); sync();                     /* LEAD on again */
    at = sent.params.length;
    cc(78, 4); sync(40);                                 /* knob 8: SPREAD OPEN */
    assert.match(outOf(at), /pchd \d+ /, "the chords open up");
    cc(78, 124); sync(40);
});

test("Chords mode: back to Notes keeps the notes on the steps", () => {
    const at1 = sent.params.length;
    pad(0); pad(0, false);
    step(13); step(13, false);                           /* a chord on step 14 */
    sync();
    assert.match(sent.params.slice(at1).map(([, v]) => v).join(";"), /stp 9 13 [^;]*;sstm 9 13 20/, "a new step takes STRM's 20 ms");
    const at3 = sent.params.length;
    step(13); cc(78, 2); step(13, false); sync();        /* hold step 14 + knob 8: its own strum, +5 */
    assert.match(sent.params.slice(at3).map(([, v]) => v).join(";"), /sstm 9 13 25/, "the held step's strum");
    step(13); cc(78, 126); step(13, false); sync();      /* back to 20 */
    const at2 = sent.params.length;
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0);                              /* back to Notes */
    sync();
    const out = sent.params.slice(at2).map(([, v]) => v).join(";");
    assert.match(out, /pmap 0 /, "pads are single notes again");
    assert.doesNotMatch(out, /stp 9 13 /, "the step is untouched: it keeps its own strum");
    cc(119, 127); step(13); step(13, false); cc(119, 0); sync();
});
test("knob 4 = speed; Shift + knob 3 on a held step moves it an octave", () => {
    const at = sent.params.length;
    cc(74, 8);                                           /* +2 speeds: 1/16 -> 1/8T -> 1/8 */
    sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /spd 9 12/);
    cc(119, 127); midi(0x90, 3, 127); midi(0x80, 3, 0); cc(119, 0);   /* Delete + touch: back to 1/16 */
    sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /spd 9 6/);
    pad(0); pad(0, false);
    cc(119, 127); step(4); step(4, false); cc(119, 0);
    step(4); step(4, false); sync();                     /* step 5: one note */
    const n0 = Number([...cmds().matchAll(/stp 9 4 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+ (\d+)/g)].pop()[1]);
    const at2 = sent.params.length;
    step(4); cc(49, 127); cc(73, 4); cc(49, 0); step(4, false);   /* Shift + tune: +1 octave */
    sync();
    const n1 = Number([...sent.params.slice(at2).map(([, v]) => v).join(";").matchAll(/stp 9 4 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+ (\d+)/g)].pop()[1]);
    assert.equal(n1, n0 + 12);
    cc(119, 127); step(4); step(4, false); cc(119, 0); sync();
});

test("track settings: Output routes the track to USB, Move's instruments or the built-in MOONO (no both)", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const at = sent.params.length;
    cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0);      /* track settings */
    click(); jog(-13); click();                          /* Output (row 1: Move T1-T4, USB 1-16, MOONO, DFAM): USB 10 -> MOVE T1 */
    click(); jog(30); click();                           /* then DFAM, the last (a MOONO track on the DFAM engine) */
    click(); jog(1); click();                            /* past the end: stays DFAM */
    click(); jog(-8); click();                           /* back to USB 10 */
    cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0);      /* close */
    sync();
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /rout 9 2/);
    assert.match(out, /rout 9 4/, "DFAM: the built-in synth");
    assert.doesNotMatch(out, /rout 9 [3567]/, "never two at once");
    assert.match(out, /rout 9 1$|rout 9 1;/);
});

test("hold Note/Session, press a pad, let go: back in Note view on that track; a tap still toggles", () => {
    cc(50, 127); pad(9); pad(9, false); cc(50, 0);       /* hold, pick track 2 (upper row, 2nd pad), release */
    sync();
    assert.match(cmds(), /pads 1 0/, "Note view, pads play track 2");
    cc(50, 127); cc(50, 0);                              /* quick tap: Session view stays */
    sync();
    const at = sent.params.length;
    pad(1); pad(1, false);                               /* back to track 10 from Session view */
    cc(50, 127); cc(50, 0);                              /* tap: Note view */
    sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /pads 9 0/);
});

test("track settings: Output carries the channel (USB 1-16); MOVE T1-T4 = that Move track; the track's own notes on it", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const at = sent.params.length;
    cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0);      /* track settings */
    click(); jog(-8); click();                           /* Output (row 1): USB 10 -> USB 2 */
    cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0);      /* close */
    sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /och 9 1(;|$)/);
    cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0);
    click(); jog(8); click();                            /* back to USB 10 */
    cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /och 9 9(;|$)/);
});

test("Move knob layer: a MOVE track on Move T1-T4, Shift + Sample (any page) hands knobs / screen to Move's editor for that track; Sample comes back; Sample alone = the CC knobs", () => {
    sync(40);
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const corun = { begins: [], ends: 0, live: false };
    let volHeld = 0;
    globalThis.shadow_set_overtake_suppress_master_volume = (on) => { volHeld = on; };
    Object.assign(globalThis, {
        shadow_corun_begin_cede: (target, id, cede, flags) => { corun.begins.push({ target, id, cede, flags }); corun.live = true; },
        shadow_corun_end: () => { corun.ends++; corun.live = false; },
        shadow_corun_state: () => (corun.live ? { target: 2, id: 0 } : null),
        shadow_corun_set_led_cede_mask: (m) => { corun.led = m; },
    });
    const settings = (fn) => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); fn(); cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); sync(); };
    const dbl = () => { cc(118, 127); cc(118, 0); sync(); };   /* Sample: a MOVE track's own editor */
    cc(40, 127); cc(40, 0); sync();                      /* USB track: Sample = CC mode, not Move's */
    dbl();
    assert.equal(corun.begins.length, 0, "USB: no Move layer");
    dbl();                                               /* (CC mode off again) */
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
    settings(() => { click(); jog(-12); click(); });   /* Output: USB 10 -> MOVE T2 */
    cc(40, 127); cc(40, 0); sync();                      /* Performance */
    const inj0 = sent.injected.length;
    dbl();
    assert.equal(corun.begins.length, 1);
    const b = corun.begins[0];
    assert.equal(b.target, 2); assert.equal(b.id, 1, "Move track 2");
    assert.ok(b.cede & (1 << 6) && b.cede & 1 && b.cede & (1 << 4) && b.cede & (1 << 9), "knobs, screen, jog, Back ceded");
    assert.ok(!(b.cede & (1 << 1)) && !(b.cede & (1 << 2)), "pads and steps stay with seque");
    assert.equal(corun.led, b.cede, "their lights go to Move too (knob rings)");
    assert.equal(volHeld, 0, "the volume knob works in Move's screen (Shift + Sample's Shift held it back)");
    ticks(18);
    const inj = sent.injected.slice(inj0).map((p) => p.join(","));
    assert.deepEqual(inj, ["11,176,49,0", "11,176,41,127", "11,176,41,0", "11,176,42,127", "11,176,42,0"],
        "Shift up, Move's track 3 (so Move repaints), then its track 2 button");
    cc(118, 127); cc(118, 0); sync();                    /* Sample: back */
    assert.equal(corun.ends, 1);
    assert.match(cmds().split(";").filter((c) => /pads /.test(c)).pop(), /pads -1 0/, "still Performance");
    cc(40, 127); cc(40, 0); sync();                      /* leave Performance */
    dbl();                                               /* Sample from the note page too */
    assert.equal(corun.begins.length, 2, "any page");
    cc(118, 127); cc(118, 0); sync();
    assert.equal(corun.ends, 2);
    cc(40, 127); cc(40, 0); sync();                      /* Performance again */
    dbl(); cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();               /* again, then change track: ended too */
    assert.equal(corun.ends, 3);
    settings(() => { click(); jog(2); click(); });     /* MOVE T2 -> MOVE T4 */
    assert.match(cmds().split(";").filter((c) => /och 9 /.test(c)).pop(), /och 9 3$/, "MOVE T4: channel 4");
    const at = sent.params.length;
    settings(() => { click(); jog(10); click(); });    /* back to USB 10 */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /och 9 9(;|$)/);
    for (const k of ["shadow_corun_begin_cede", "shadow_corun_end", "shadow_corun_state", "shadow_corun_set_led_cede_mask", "shadow_set_overtake_suppress_master_volume"]) delete globalThis[k];
    wait(4000); sync();                                  /* let the layer flash and the warning go */
});

test("a menu closes when anything but the jog, Back or Shift is pressed", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0);      /* track settings, cursor on Layout */
    jog(1); jog(-1);                                     /* jog: stays open */
    step(3); step(3, false);                             /* a step press: closes, and still toggles the step */
    const at = sent.params.length;
    click(); jog(1); click();                            /* would change Layout if the menu were open */
    sync();
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /pmap/, "menu was closed by the step press");
    step(3); step(3, false); sync();                     /* undo the toggle */
});

test("Shift + Step 13 goes to Move (seque keeps playing)", () => {
    const before = sent.suspends || 0;
    cc(49, 127); step(12); step(12, false); cc(49, 0);
    assert.equal(sent.suspends, before + 1);
});

test("knob rings: knobs 1-4 lit in the track colour, unused 5-8 off in Notes mode", () => {
    const ring = (k) => { const m = sent.internal.filter((p) => p[1] === 0xB0 && p[2] === 71 + k).pop(); return m && m[3]; };
    globalThis.onResume(); ticks(30);
    const c = 19;                                        /* track 10's colour (TRACK_COLORS[9]) */
    assert.ok([c, 63 + 2 * c, 64 + 2 * c].includes(ring(0)), "knob 1: track colour, " + ring(0));
    assert.equal(ring(5), 0, "knob 6 does nothing in Notes mode: off");
    cc(119, 127); step(2); step(2, false); cc(119, 0);   /* make step 3 empty */
    step(2); step(2, false);                             /* fill it */
    step(2); ticks(30);                                  /* hold it: white ramp */
    assert.ok([124, 118, 120].includes(ring(0)), "held step: white, " + ring(0));
    step(2, false);
    cc(119, 127); step(2); step(2, false); cc(119, 0); sync();
});

test("mode buttons: only the active mode lit (track colour); muted = all off; Performance only while on it", () => {
    const btn = (cc) => { const m = sent.internal.filter((p) => p[1] === 0xB0 && p[2] === cc).pop(); return m && m[3]; };
    globalThis.onResume(); ticks(30);                    /* track 10 was muted by an earlier test */
    for (const cc of [43, 42, 41]) assert.equal(btn(cc), 0, "muted: off");
    assert.equal(btn(40), 0, "Performance: dark until you're on it");
    cc(88, 127); cc(43, 127); cc(43, 0); cc(88, 0); ticks(30);   /* unmute */
    assert.equal(btn(43), 19, "Notes: track 10 colour");
    assert.equal(btn(42), 0, "Chords off");
    assert.equal(btn(41), 0, "FX off");
    assert.equal(btn(40), 0);
    cc(88, 127); cc(43, 127); cc(43, 0); cc(88, 0); sync();      /* mute again, as before */
});

test("hold a step + Play: that step plays once, the transport isn't touched, the step stays", () => {
    cc(119, 127); step(6); step(6, false); cc(119, 0);
    step(6); step(6, false); sync();                     /* fill step 7: no preview on add */
    assert.doesNotMatch(cmds(), /prev 9 6/, "adding a step doesn't play it");
    const at = sent.params.length, injAt = sent.injected.length;
    step(6); cc(85, 127); cc(85, 0); step(6, false);     /* hold + Play */
    sync();
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /prev 9 6/);
    assert.doesNotMatch(out, /play /);
    assert.equal(sent.injected.length, injAt, "nothing sent to Move's transport");
    assert.doesNotMatch(out, /stp 9 6 /, "the quick release after Play didn't toggle it off");
    cc(119, 127); step(6); step(6, false); cc(119, 0); sync();
});

test("hold a step long: after 0.9 s the grid shows its values; releasing leaves it on", async () => {
    cc(119, 127); step(6); step(6, false); cc(119, 0);
    step(6); step(6, false); sync();                     /* fill step 7 */
    step(6);
    wait(450);
    sent.printed.length = 0; ticks(3);
    wait(50); ticks(3);
    assert.ok(sent.printed.includes("VELO"), "at 0.5 s still names");
    wait(450);
    sent.printed.length = 0;
    ticks(3);
    wait(50);
    ticks(3);
    assert.ok(sent.printed.some((t) => /^\d+$/.test(t)), "a velocity number in the grid: " + sent.printed.join("|"));
    assert.ok(!sent.printed.includes("VELO"), "values, not names");
    const at = sent.params.length;
    step(6, false); sync();
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /stp 9 6 /, "long hold: not toggled off");
    cc(119, 127); step(6); step(6, false); cc(119, 0); sync();
});

test("releasing a knob returns to the main screen at once", async () => {
    midi(0x90, 0, 127); cc(71, 1);                       /* touch + turn knob 1 */
    wait(50); ticks(2);
    midi(0x80, 0, 0);                                    /* let go */
    wait(50);
    sent.printed.length = 0; ticks(2);
    assert.ok(!sent.printed.includes("VELOCITY"), "knob screen gone: " + sent.printed.join("|"));
    cc(71, 127); sync();
});

test("Play: Internal clock toggles seque; Following Move it is forwarded to Move", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    cc(49, 127); step(1); step(1, false); cc(49, 0);     /* settings */
    jog(-5); click(); jog(-1); click();                  /* Clock (row 1) -> Move */
    cc(49, 127); step(1); step(1, false); cc(49, 0);
    const injAt = sent.injected.length;
    cc(85, 127); cc(85, 0);
    assert.deepEqual(sent.injected.slice(injAt), [[0x0B, 0xB0, 85, 127], [0x0B, 0xB0, 85, 0]], "press and release forwarded");
    cc(49, 127); step(1); step(1, false); cc(49, 0);
    jog(-5); click(); jog(1); click();                   /* back to Internal */
    cc(49, 127); step(1); step(1, false); cc(49, 0);
    sync();
});

test("hold a step + jog: its length, one value per detent (as on Move)", () => {
    cc(119, 127); step(6); step(6, false); cc(119, 0);
    step(6); step(6, false); sync();                     /* fill step 7 */
    const len0 = Number([...cmds().matchAll(/stp 9 6 \d+ (\d+) /g)].pop()[1]);
    const at = sent.params.length;
    step(6); cc(14, 1); cc(14, 1); step(6, false);       /* two jog detents */
    sync();
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    const len1 = Number([...out.matchAll(/stp 9 6 \d+ (\d+) /g)].pop()[1]);
    const L = [1, ...Array.from({ length: 64 }, (_, k) => 2 * (k + 1))];
    assert.equal(L.indexOf(len1), L.indexOf(len0) + 2);
    assert.doesNotMatch(out, /stp 9 6 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+(;|$)/, "not toggled off on release");
    cc(119, 127); step(6); step(6, false); cc(119, 0); sync();
});

test("on first open the LEDs are painted again after Move's own repaint", async () => {
    sent.internal.length = 0;
    globalThis.init();
    ticks(40);
    const before = sent.internal.length;
    wait(170);
    ticks(40);
    const modeButtons = sent.internal.slice(before).filter((p) => p[1] === 0xB0 && p[2] >= 40 && p[2] <= 43);
    assert.equal(modeButtons.length, 4, "all four mode buttons repainted");
});

test("Copy a range: hold Copy, hold a step and press another, then paste the range", () => {
    for (const i of [3, 4, 5, 9, 10, 11]) { cc(119, 127); step(i); step(i, false); cc(119, 0); }
    step(3); step(3, false); step(5); step(5, false); sync();   /* steps 4 and 6 filled, 5 empty */
    const at = sent.params.length;
    cc(60, 127);
    step(3); step(5); step(5, false); step(3, false);   /* hold 4, press 6: range 4-6 */
    step(9); step(9, false);                             /* paste at 10: 10-12 */
    cc(60, 0);
    sync();
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /stp 9 9 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+ \d/, "10 = copy of 4 (filled)");
    assert.doesNotMatch(out, /stp 9 10 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+ \d/, "11 = copy of 5 (empty)");
    assert.match(out, /stp 9 11 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+ \d/, "12 = copy of 6 (filled)");
    cc(56, 127); cc(56, 0); sync();                      /* one undo takes the whole paste back */
    const undo = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(undo, /stp 9 9 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+(;|$)/);
    for (const i of [3, 5]) { cc(119, 127); step(i); step(i, false); cc(119, 0); }
    sync();
});

test("track settings: Direction sends the play direction", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const at = sent.params.length;
    cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0);
    jog(6); click(); jog(2); click();                    /* Direction (row 7, under NoPerf): PING */
    click(); jog(-2); click();                           /* back to FWD */
    cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0);
    sync();
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /dir 9 2/);
    assert.match(out, /dir 9 0/);
});

test("mode buttons are put back when the transport starts or stops", async () => {
    sent.internal.length = 0;
    dspStatus = `ver=15,ack=${lastSeq()},play=1,pos=0,pul=0,bpm=1200`;
    ticks(12);
    wait(120); ticks(20);
    assert.ok(sent.internal.filter((p) => p[1] === 0xB0 && p[2] >= 40 && p[2] <= 43).length >= 4, "re-sent");
    dspStatus = `ver=15,ack=${lastSeq()},play=0,pos=-1,bpm=1200`;
    ticks(12);
});

test("hold Copy (ALL): a knob changes every filled step, keeping their differences; one undo", () => {
    for (let i = 0; i < 16; i++) { cc(119, 127); step(i); step(i, false); cc(119, 0); }
    step(1); step(1, false); step(5); step(5, false);    /* two steps */
    step(5); cc(71, 10); step(5, false);                 /* step 6 louder by 10 */
    sync();
    const vel = (out, i) => Number([...out.matchAll(new RegExp("stp 9 " + i + " (\\d+) ", "g"))].pop()[1]);
    const v1 = vel(cmds(), 1), v5 = vel(cmds(), 5);
    const at = sent.params.length;
    cc(60, 127); cc(71, 5); cc(60, 0);                 /* ALL + knob 1: velocity +5 on both */
    sync();
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.equal(vel(out, 1), v1 + 5);
    assert.equal(vel(out, 5), v5 + 5);
    assert.doesNotMatch(out, /stp 9 (0|2|3|4|6) /, "empty steps untouched");
    cc(56, 127); cc(56, 0); sync();                      /* one undo restores both */
    const und = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.equal(vel(und, 1), v1); assert.equal(vel(und, 5), v5);
    for (const i of [1, 5]) { cc(119, 127); step(i); step(i, false); cc(119, 0); }
    sync();
});

test("seque asks Schwung to keep Move's RGB LED repaints off its buttons, on open and resume", () => {
    sent.suppressSysex = 0;
    globalThis.onResume();
    assert.equal(sent.suppressSysex, 1);
});

test("hold a step + jog: the LENGTH screen stays until the step is let go", async () => {
    cc(119, 127); step(6); step(6, false); cc(119, 0);
    step(6); step(6, false); sync();                     /* fill step 7 */
    step(6); cc(14, 1);
    wait(600);        /* longer than a knob's linger */
    sent.printed.length = 0; ticks(3);
    assert.ok(sent.printed.includes("LENGTH (BEATS)"), "still up while held: " + sent.printed.join("|"));
    step(6, false);
    wait(50);
    sent.printed.length = 0; ticks(3);
    assert.ok(!sent.printed.includes("LENGTH (BEATS)"), "gone when let go");
    cc(119, 127); step(6); step(6, false); cc(119, 0); sync();
});

test("hold a step + arrows: Left/Right nudge, Up/Down tune through the scale; Copy: all steps", () => {
    for (let i = 0; i < 16; i++) { cc(119, 127); step(i); step(i, false); cc(119, 0); }
    step(2); step(2, false); step(9); step(9, false); sync();
    const get = (out, i) => [...out.matchAll(new RegExp("stp 9 " + i + " \\d+ \\d+ (-?\\d+) \\d+ \\d+ \\d+ \\d+ \\d+ \\d+ ([\\d ]+)", "g"))].pop();
    const n0 = get(cmds(), 2)[2].trim().split(" ").map(Number);
    let at = sent.params.length;
    step(2); cc(63, 127); cc(63, 0); cc(63, 127); cc(63, 0); cc(55, 127); cc(55, 0); step(2, false);   /* nudge +2, tune up */
    sync();
    let out = sent.params.slice(at).map(([, v]) => v).join(";");
    const g = get(out, 2);
    assert.equal(g[1], "2", "nudged +2");
    const n1 = g[2].trim().split(" ").map(Number);
    assert.ok(n1.every((n, k) => n > n0[k] && n - n0[k] <= 2), "one scale step up: " + n1 + " vs " + n0);
    assert.doesNotMatch(out, /stp 9 2 \d+ \d+ -?\d+ \d+ \d+ \d+ \d+ \d+ \d+(;|$)/, "not toggled off");
    at = sent.params.length;
    cc(60, 127); cc(62, 127); cc(62, 0); cc(60, 0);    /* Copy + Left: nudge every step -1 */
    sync();
    out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.equal(get(out, 2)[1], "1");
    assert.equal(get(out, 9)[1], "-1");
    for (const i of [2, 9]) { cc(119, 127); step(i); step(i, false); cc(119, 0); }
    sync();
});

test("holding an arrow on a held step keeps nudging until it is let go", async () => {
    cc(119, 127); step(4); step(4, false); cc(119, 0);
    step(4); step(4, false); sync();
    step(4); cc(63, 127);                                /* hold Right */
    wait(700);        /* 0.4 s delay + ~3 repeats */
    ticks(3);
    cc(63, 0); step(4, false);
    sync();
    const nud = Number([...cmds().matchAll(/stp 9 4 \d+ \d+ (-?\d+) /g)].pop()[1]);
    assert.ok(nud >= 3, "repeated: nudge " + nud);
    cc(119, 127); step(4); step(4, false); cc(119, 0); sync();
});

test("pads light while the sequence plays their note", () => {
    const padLed = (i) => { const m = sent.internal.filter((p) => p[1] === 0x90 && p[2] === 68 + i).pop(); return m && m[3]; };
    cc(50, 127); cc(50, 0); cc(50, 127); cc(50, 0);      /* make sure we're in Note view */
    globalThis.onResume(); ticks(30);
    const base = padLed(0);
    /* pad 0's note is playing: bit for it in snd words */
    const note = Number(cmds().match(/pmap 0 (\d+)/g).pop().split(" ")[2]);
    const w = { snd0: 0, snd1: 0, snd2: 0, snd3: 0 }; w["snd" + (note >> 5)] = (1 << (note & 31)) >>> 0;
    dspStatus = `ver=19,ack=${lastSeq()},play=1,pos=0,pul=0,bpm=1200,snd0=${w.snd0},snd1=${w.snd1},snd2=${w.snd2},snd3=${w.snd3}`;
    ticks(20);
    assert.equal(padLed(0), 120, "white while sounding");
    dspStatus = `ver=19,ack=${lastSeq()},play=1,pos=0,pul=1,bpm=1200,snd0=0,snd1=0,snd2=0,snd3=0`;
    ticks(20);
    assert.equal(padLed(0), base, "back when it stops");
    dspStatus = `ver=19,ack=${lastSeq()},play=0,pos=-1,bpm=1200`;
    ticks(12);
});

test("mode buttons: 1 Notes (again: Chords), 2 Arp, Euclid, Gen, GEARS (from Notes: the one last used), 3 nothing on a USB track; Chords and Gen light dim", () => {
    const btn = (cc) => { const m = sent.internal.filter((p) => p[1] === 0xB0 && p[2] === cc).pop(); return m && m[3]; };
    const on = () => ["arp", "euc", "gen", "poly"].filter((n) => new RegExp("^" + n + " 9 1").test(cmds().split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => c.startsWith(n + " 9 ")).pop() || "")).join();
    const press = (b) => { cc(49, 127); cc(b, 127); cc(b, 0); cc(49, 0); sync(30); };
    cc(88, 127); cc(43, 127); cc(43, 0); cc(88, 0);      /* make sure track 10 is unmuted */
    globalThis.onResume(); ticks(30);
    if (btn(43) !== 19) { cc(88, 127); cc(43, 127); cc(43, 0); cc(88, 0); ticks(30); }
    for (const [name, led] of [["arp", 19], ["euc", 19], ["gen", trackDim(9)], ["poly", 19], ["arp", 19], ["euc", 19], ["gen", trackDim(9)]]) {
        press(42);
        assert.equal(on(), name);
        assert.equal(btn(42), led, name + ": button 2 lit"); assert.equal(btn(43), 0); assert.equal(btn(41), 0, "button 3 dark");
    }
    press(43);                                           /* button 1: Notes */
    assert.equal(btn(43), 19); assert.equal(btn(42), 0); assert.equal(on(), "");
    press(41); cc(41, 127); cc(41, 0); sync();           /* button 3: nothing on a USB track */
    assert.equal(on(), ""); assert.equal(btn(43), 19); assert.equal(btn(41), 0);
    press(42);                                           /* button 2 from Notes: the one last used (Gen) */
    assert.equal(on(), "gen");
    press(43); press(43);                                /* Notes; again: Chords (dim) */
    assert.equal(btn(43), trackDim(9));
    press(43);                                           /* leave in Notes */
});

test("Euclid: a tap of mode button 2 = voice A / B (big on screen); a Shift tap does nothing; knobs edit the current voice, BOOL shared; steps mute its hits; pads set its chord; TUNE moves it; clearing zeroes hits", () => {
    const evs = (out) => out.split(";").map((x) => x.replace(/^\d+\|/, "")).filter((x) => x.startsWith("ev 9 "));
    /* ev 9 <v> hits steps rot vel len pps mute notes... */
    const lastEv = (k) => evs(cmds()).filter((x) => x.startsWith("ev 9 " + k + " ")).pop().split(" ").slice(3).map(Number);
    const notesOf = (k) => lastEv(k).slice(10);       /* after hits steps rot vel len pps + 4 mute pieces */
    sync(80);
    let at = sent.params.length;
    at = toMode3("euc");                                 /* Euclid (button 2) */
    let out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /euc 9 1 0/, "Euclid on, OR");
    assert.equal(evs(out).length, 2, "both voices sent");
    midi(0x90, 4, 127); cc(75, 2); midi(0x80, 4, 0); sync();   /* voice A: knob 5 hits 4 -> 5 */
    assert.equal(lastEv(0)[0], 5);
    /* Shift with something else isn't a tap: Shift + knob 4 */
    cc(49, 127); cc(74, 2); cc(49, 0); sync();
    sent.printed.length = 0;
    wait(500); cc(49, 127); cc(49, 0); wait(50); ticks(5);   /* a Shift tap: no voice change any more */
    assert.ok(!sent.printed.includes("VOICE B"), sent.printed.join("|"));
    wait(500);
    cc(42, 127); cc(42, 0);                        /* Euclid's button tapped: voice B */
    wait(50); ticks(5);
    assert.ok(sent.printed.includes("VOICE B"), sent.printed.join("|"));
    midi(0x90, 4, 127); cc(75, 6); midi(0x80, 4, 0);     /* B: hits 0 -> 3 */
    cc(76, 120); cc(74, 8); sync();                      /* knob 6 steps 16 -> 12, rate 1/16 -> 1/8 */
    let [hits, steps, , , , pps] = lastEv(1);
    assert.equal(hits, 3); assert.equal(steps, 12); assert.equal(pps, 12);
    assert.equal(lastEv(0)[0], 5, "A untouched");
    cc(77, 8); sync();                                   /* knob 7 BOOL (shared): OR -> AND */
    assert.match(cmds(), /euc 9 1 2(;|$)/);
    const b = voicePattern({ hits: 3, steps: 12, rot: 0 }).indexOf(true);
    step(b); step(b, false); sync();                     /* the steps show B: a tap mutes its hit */
    assert.equal(lastEv(1)[6], 1 << b);
    step(b); step(b, false); sync();
    assert.equal(lastEv(1)[6], 0);
    /* pads held together: B's chord */
    pad(0); pad(2); pad(4); pad(0, false); pad(2, false); pad(4, false); sync();
    const chordNotes = notesOf(1);
    assert.equal(chordNotes.length, 3);
    midi(0x90, 2, 127); cc(73, 2); midi(0x80, 2, 0); sync();   /* TUNE +1 scale step: the chord moves up */
    assert.ok(notesOf(1).every((n, i) => n > chordNotes[i]));
    pad(5); pad(5, false); sync();                       /* a new pad after TUNE: exactly that note plays */
    assert.deepEqual(notesOf(1), [Number(/pmap 0 ((\d+ ){5})(\d+)/.exec(cmds().split(";").filter((c) => /pmap 0 /.test(c)).pop())[3])]);
    wait(800); ticks(5);
    cc(42, 127); cc(42, 0); ticks(5);             /* and back to A */
    assert.equal(lastEv(0)[0], 5);
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();                    /* clearing: both voices' hits to zero */
    assert.equal(lastEv(0)[0], 0); assert.equal(lastEv(1)[0], 0);
    cc(77, 120); sync();                                 /* BOOL back to OR */
    wait(800);
    at = sent.params.length;
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();                      /* back to Notes: Euclid off */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /euc 9 0 /);
});

test("Gen: a live line (gen command); DENS / VARY change it, VARY back returns it; pads set the lowest note or a pool; steps mute; Delete + mode = a new line", () => {
    sync(80);
    const gens = () => cmds().split(";").map((x) => x.replace(/^\d+\|/, "")).filter((x) => x.startsWith("gen 9 "));
    /* gen 9 on vel len pps steps m0 m1 m2 m3; the line comes in gl pieces */
    const last = () => gens().pop().split(" ").slice(2).map(Number);
    const line = () => genLineNow();
    goMode("euc"); sync();                      /* Euclid */
    toMode3("euc");
    goMode("gen"); sync();                      /* again: Gen */
    assert.equal(last()[0], 1, "Gen on");
    assert.equal(line().length, 16);
    midi(0x90, 4, 127); cc(75, 6); midi(0x80, 4, 0); sync();   /* DENS 50 -> 80% */
    const first = line().join();
    assert.ok(line().filter((n) => n >= 0).length >= 6, first);
    midi(0x90, 7, 127); cc(78, 2); midi(0x80, 7, 0); sync();   /* VARY: next */
    assert.notEqual(line().join(), first);
    midi(0x90, 7, 127); cc(78, 126); midi(0x80, 7, 0); sync(); /* VARY back */
    assert.equal(line().join(), first, "the earlier line came back");
    /* STEPS 16 -> 5 */
    cc(77, 106); sync();                                 /* 22 detents down (2 per value) */
    assert.equal(line().length, 5);
    cc(77, 22); sync();
    /* one pad: the lowest note; several: only those notes */
    pad(8); pad(8, false); sync();
    const low = Math.min(...line().filter((n) => n >= 0));
    pad(0); pad(2); pad(4); pad(0, false); pad(2, false); pad(4, false); sync();
    const pool = new Set(line().filter((n) => n >= 0).map((n) => n % 12));
    assert.ok(pool.size <= 3, "only the held notes' pitch classes: " + [...pool]);
    assert.ok(low > 0);
    /* steps mute notes of the line */
    const i = line().findIndex((n) => n >= 0);
    step(i); step(i, false); sync();
    assert.equal(last()[5 + (i >> 4)], 1 << (i & 15));
    step(i); step(i, false); sync();
    /* Delete + a mode button: a new line (a new VARY), still playing (user 2026-12-14) */
    const was = line().join(" ");
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
    assert.ok(line().some((n) => n >= 0), "still plays");
    assert.notEqual(line().join(" "), was, "a new line");
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();                      /* back to Notes: Gen off */
    assert.equal(last()[0], 0);
});

test("Arp: button 2; knobs 5-8 pattern, speed, octaves, distance; button 2 again = latch", () => {
    for (let i = 0; i < 16; i++) { cc(119, 127); step(i); step(i, false); cc(119, 0); }
    let at = sent.params.length;
    goMode("arp"); sync();                      /* button 2: Arp */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /arp 9 1 0 6 1 0 4 50/, "Arp on: Up, 1/16, 1 octave, no distance, 4 repeats, 50% gate");
    at = sent.params.length;
    cc(75, 8);                                           /* knob 5: pattern Up -> Up-Down (4 detents each) */
    cc(76, 124);                                         /* knob 6: speed 1/16 -> 1/8T */
    cc(77, 4);                                           /* knob 7: 2 octaves */
    cc(78, 4);                                           /* knob 8: distance +2 */
    sync();
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /arp 9 1 2 8 2 2 4 50/);
    at = sent.params.length;
    cc(42, 127); cc(42, 0); sync();                      /* button 2 again: latch */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /latch 9 1/);
    cc(42, 127); cc(42, 0); sync();                      /* and off */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /latch 9 0/);
    /* held step: knobs 7-8 are this step's pattern and octaves */
    step(2); step(2, false);
    at = sent.params.length;
    step(2); cc(77, 4); cc(78, 8); step(2, false);
    sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /stp 9 2 \d+ \d+ -?\d+ \d+ \d+ \d+ -?\d+ 1 2 /, "step pattern UP, 2 octaves");
    cc(119, 127); step(2); step(2, false); cc(119, 0);
    for (const k of [4, 5, 6, 7]) { cc(119, 127); midi(0x90, k, 127); midi(0x80, k, 0); cc(119, 0); }   /* reset knobs */
    at = sent.params.length;
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();                      /* back to Notes: Arp off */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /arp 9 0 /);
});

test("Arp: a new step is as long as one pass through its notes, and keeps fitting until you set it", () => {
    for (let i = 0; i < 16; i++) { cc(119, 127); step(i); step(i, false); cc(119, 0); }
    let at = sent.params.length;
    goMode("arp"); sync();                      /* button 2: Arp */
    const lenOf = (i) => Number([...cmds().matchAll(new RegExp("stp 9 " + i + " \\d+ (\\d+) ", "g"))].pop()[1]);
    pad(0); pad(2); pad(4); pad(0, false); pad(2, false); pad(4, false);   /* a 3-note chord */
    step(3); step(3, false); sync();                     /* plant it: Up at 1/16 = 3 x 1/16 = 6/32 */
    assert.equal(lenOf(3), 6);
    step(3); for (const k of [0, 2, 4, 7]) pad(k);       /* hold it: the first pad replaces, then 3 more: 4 notes */
    for (const k of [0, 2, 4, 7]) pad(k, false);
    step(3, false); sync();                              /* 4 x 1/16 = 8/32 */
    assert.equal(lenOf(3), 8);
    step(3); cc(72, 4); step(3, false); sync();          /* set its length by hand */
    const mine = lenOf(3);
    step(3); pad(9); step(3, false); sync();             /* another note: the length stays yours */
    assert.equal(lenOf(3), mine);
    cc(119, 127); step(3); step(3, false); cc(119, 0);
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();                      /* back to Notes */
});

test("Arp: steps on their auto length follow SPD / pattern changes; hand-set ones stay", () => {
    for (let i = 0; i < 16; i++) { cc(119, 127); step(i); step(i, false); cc(119, 0); }
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const shiftStep = (i) => { cc(49, 127); step(i); step(i, false); cc(49, 0); };
    { const at0 = sent.params.length;                    /* Arp on */
      goMode("arp"); sync(); }                  /* button 2: Arp */
    const lenOf = (i) => Number([...cmds().matchAll(new RegExp("stp 9 " + i + " \\d+ (\\d+) ", "g"))].pop()[1]);
    pad(0); pad(2); pad(4); pad(0, false); pad(2, false); pad(4, false);
    step(3); step(3, false); step(6); step(6, false); sync();
    assert.equal(lenOf(3), 6);
    step(6); cc(72, 8); step(6, false); sync();          /* step 7: its length set by hand */
    const mine = lenOf(6);
    cc(76, 124); sync();                                 /* SPD 1/16 -> 1/8T: 3 x 8 pulses = 8/32 */
    assert.equal(lenOf(3), 8, "auto step refits");
    assert.equal(lenOf(6), mine, "hand-set step stays");
    cc(75, 8); sync();                                   /* pattern Up -> Up-Down: 4 notes a pass = 32/3 -> 10 */
    assert.equal(lenOf(3), 10);
    cc(76, 4); cc(75, 120); sync();                      /* back */
    assert.equal(lenOf(3), 6);
    for (const i of [3, 6]) { cc(119, 127); step(i); step(i, false); cc(119, 0); }
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0);                              /* back to Notes */
    sync();
});

test("Arp: hold an empty step, press three pads: the step fits three notes", () => {
    for (let i = 0; i < 16; i++) { cc(119, 127); step(i); step(i, false); cc(119, 0); }
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const shiftStep = (i) => { cc(49, 127); step(i); step(i, false); cc(49, 0); };
    { const at0 = sent.params.length;                    /* Arp on */
      goMode("arp"); sync(); }                  /* button 2: Arp */
    const sends = (i) => [...cmds().matchAll(new RegExp("stp 9 " + i + " \\d+ (\\d+) [^;]*", "g"))].map((m) => m[0]);
    step(0); pad(0); pad(2); pad(4); pad(0, false); pad(2, false); pad(4, false); step(0, false);
    sync();
    const last = sends(0).pop();
    console.log("SENT", sends(0).slice(-4));
    assert.match(last, /stp 9 0 \d+ 6 /, last);
    cc(119, 127); step(0); step(0, false); cc(119, 0);
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0);                              /* back to Notes */
    sync();
});

test("Shift held: the icon LEDs under Move's Shift + step buttons light (1 2 3 5 6 7 9 10 13 15 16); Groove / Full Velocity stay lit while on; an open page's icon stays lit", async () => {
    const icon = (i) => { const m = sent.internal.filter((p) => p[1] === 0xB0 && p[2] === 16 + i).pop(); return m ? m[3] : 0; };
    const stepLed = (i) => { const m = sent.internal.filter((p) => p[1] === 0x90 && p[2] === 16 + i).pop(); return m && m[3]; };
    cc(49, 127);
    ticks(20);
    for (const i of [0, 1, 2, 4, 5, 6, 8, 9, 12, 14, 15]) assert.equal(icon(i), 0x7c, "icon " + (i + 1) + " lit");
    for (const i of [3, 7, 10, 11, 13]) assert.equal(icon(i), 0, "icon " + (i + 1) + " dark");
    assert.equal(stepLed(14), 120, "and the step button itself");
    cc(49, 0);
    ticks(20);
    for (const i of [0, 1, 8, 14]) assert.equal(icon(i), 0, "Shift up: icons off");
    cc(49, 127); step(9); step(9, false); cc(49, 0); ticks(20);   /* Full Velocity on */
    assert.equal(icon(9), 0x40, "Full Velocity icon stays lit");
    cc(49, 127); step(9); step(9, false); cc(49, 0); ticks(20);
    assert.equal(icon(9), 0);
    cc(49, 127); step(8); step(8, false); cc(49, 0); ticks(20);   /* Keys & Scales open */
    assert.equal(icon(8), 0x7c, "the open page's icon");
    cc(49, 127); step(8); step(8, false); cc(49, 0); ticks(20);
    assert.equal(icon(8), 0);
});

test("Shift + Step 10 Full Velocity; Shift + Step 16 quantizes nudged steps (one undo)", () => {
    const shiftStep = (i) => { cc(49, 127); step(i); step(i, false); cc(49, 0); };
    let at = sent.params.length;
    shiftStep(9); sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /fvel 1/);
    shiftStep(9); sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /fvel 0/);
    for (let i = 0; i < 16; i++) { cc(119, 127); step(i); step(i, false); cc(119, 0); }
    step(4); step(4, false);
    step(4); cc(63, 127); cc(63, 0); cc(63, 127); cc(63, 0); cc(63, 127); cc(63, 0); step(4, false);   /* nudge +3 */
    sync();
    assert.match(cmds(), /stp 9 4 \d+ \d+ 3 /);
    at = sent.params.length;
    shiftStep(15); sync();                              /* quantize 100%: back on the grid */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /stp 9 4 \d+ \d+ 0 /);
    cc(56, 127); cc(56, 0); sync();                      /* undo */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /stp 9 4 \d+ \d+ 3 .*$/);
    cc(119, 127); step(4); step(4, false); cc(119, 0);
});

test("the key reaches the DSP for Arp distance", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const at = sent.params.length;
    cc(49, 127); step(8); step(8, false); cc(49, 0);     /* Keys & Scales */
    click(); jog(2); click();                            /* Key C -> D */
    click(); jog(-2); click();                           /* and back to C */
    cc(49, 127); step(8); step(8, false); cc(49, 0);
    sync();
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /scl 2 2741/, "D major: root 2, the major mask");
    assert.match(out, /scl 0 2741/);
});

test("more than 4 notes: the screen shows 4, then the next ones a second later", async () => {
    for (const i of [0, 1, 2, 3, 4, 5]) pad(i);           /* six pads held together */
    sent.printed.length = 0;
    wait(60); ticks(5);
    const first = sent.printed.filter((t) => /^[A-G]#?-?\d( [A-G]#?-?\d)*$/.test(t)).pop();
    assert.equal(first.split(" ").length, 4, sent.printed.join("|"));
    sent.printed.length = 0;
    wait(1050); ticks(5);
    const second = sent.printed.filter((t) => /^[A-G]#?-?\d( [A-G]#?-?\d)*$/.test(t)).pop();
    assert.equal(second.split(" ").length, 2, "notes 5-6");
    assert.ok(!first.includes(second.split(" ")[0]) || first !== second);
    for (const i of [0, 1, 2, 3, 4, 5]) pad(i, false);
});

test("main screen: track badge (no tempo), mode + the pads' root (C2), notes, knob labels; no transport words", async () => {
    wait(450);        /* past the knob screen linger and the redraw cap */
    sent.printed.length = 0;
    globalThis.onMidiMessageInternal([0xB0, 49, 0]);     /* any redraw */
    ticks(8);
    const p = sent.printed;
    assert.ok(p.includes("T10"), p.join("|"));
    assert.ok(!p.includes("C MAJOR"), "the key is on the octave label now, the scale in Keys & Scales");
    assert.ok(!p.some((t) => / BPM$/.test(t)), "no tempo on the main screen");
    assert.ok(p.some((t) => /^NOTE C-?\d$/.test(t)), "mode name and octave");
    assert.ok(["VELO", "LEN", "TRNS", "RATE"].every((l) => p.includes(l)), p.join("|"));
    assert.ok(!p.includes("PLAYED"), "no label unless a step is held");
    assert.ok(!p.includes("FILTER"), "CC names only on the Shift layer");
    for (const gone of [/^PLAY /, /^STOP /, /MOVE /, /4ths/]) assert.ok(!p.some((t) => gone.test(t)), String(gone));
});

test("few-value settings need 4 detents: 3 detents of Chords' BASS do nothing, the 4th does", () => {
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync(40);                    /* button 1 again: Chords */
    const at = sent.params.length;
    cc(75, 1); cc(75, 1); cc(75, 1);
    sync(40);
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /pchd/, "nothing yet");
    cc(75, 1);
    sync(40);
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /pchd/, "the 4th detent: a bass under every chord");
    cc(75, 124);                                                                 /* BASS off */
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync(40);                    /* Notes */
});

test("onUnload: panic, note-offs on every used channel, CC123 on 16", () => {
    sent.external.length = 0;
    globalThis.onUnload();
    const big = sent.external.filter((p) => p.length === 512);
    assert.ok(big.length >= 2, "note-offs for channel 1 and track 10's channel");
    assert.ok(big.some((p) => p[1] === 0x89));
    const cc123 = sent.external.filter((p) => p.length === 4 && (p[1] & 0xF0) === 0xB0 && p[2] === 123);
    assert.equal(cc123.length, 16);
});

test("after resume, the LEDs are repainted again once Move has had its turn", async () => {
    globalThis.onResume();
    ticks(40);
    const before = sent.internal.length;
    wait(170);
    ticks(40);
    const steps = sent.internal.slice(before).filter((p) => p[1] === 0x90 && p[2] >= 16 && p[2] <= 31);
    assert.equal(steps.length, 16, "all 16 step LEDs re-sent by the delayed repaint");
    const icons = sent.internal.slice(before).filter((p) => p[1] === 0xB0 && p[2] >= 16 && p[2] <= 31);
    assert.equal(icons.length, 16, "and the 16 icon LEDs under them");
});

test("recording: events become steps (nudge, length, chord); one undo per take; transpose taken off; Replace; the loop stays as set", () => {
    const ev = (t, st, nud, len, note, vel) => [(t << 24) | (st << 16) | ((nud + 12) << 8) | len, (note << 8) | vel];
    const setRec = (list) => { dspRec = "n=" + list.length + list.map((e, k) => `,a${k}=${e[0]},b${k}=${e[1]}`).join(""); };
    const status = (play, rn, pul = 0) => { dspStatus = `ver=24,ack=${sent.params.length},play=${play},pos=0,pul=${pul},bpm=1200,cin=0,rn=${rn}`; ticks(12); };
    for (let i = 0; i < 64; i++) if (i < 16) { cc(119, 127); step(i); step(i, false); cc(119, 0); }
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0);   /* clear the track (all pages) */
    sync();
    status(0, 0);                                        /* the UI learns rn = 0 */
    const at = sent.params.length;
    cc(86, 127); cc(86, 0); sync();                      /* Record: count-in, rec 1 */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /rec 1/);
    const list = [ev(9, 4, 0, 4, 48, 90), ev(9, 8, -4, 2, 50, 80), ev(9, 8, -4, 2, 52, 70)];
    setRec(list);
    status(1, 3);
    let out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /stp 9 4 90 4 0 0 100 1 0 0 0 48/, "step 5: velocity, length 4/32, on time");
    assert.match(out, /stp 9 8 80 2 -4 0 100 1 0 0 0 50 52/, "step 9: early (nudge -4), a chord");
    /* the loop stays as set: no growing past it */
    status(1, 3, 6 * 13);                                /* step 14 of 16 */
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /loop 9 /);
    cc(86, 127); cc(86, 0); sync();                      /* punch out: rec 0 */
    out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /rec 0/);
    /* one undo takes the whole take back */
    const u = sent.params.length;
    cc(56, 127); cc(56, 0); sync();
    out = sent.params.slice(u).map(([, v]) => v).join(";");
    assert.match(out, /stp 9 4 \d+ \d+ -?\d+ \d+ \d+ \d+ -?\d+ \d+ \d+(;|$)/, "step 5 empty again");
    assert.match(out, /stp 9 8 \d+ \d+ -?\d+ \d+ \d+ \d+ -?\d+ \d+ \d+(;|$)/);
    cc(56, 127); cc(56, 0); cc(49, 127); cc(56, 127); cc(56, 0); cc(49, 0); sync();   /* redo it */
    /* Replace (Workflow) + transpose +2: a new take on step 5 swaps its notes, stored 2 scale steps down */
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    cc(49, 127); step(2); step(2, false); cc(49, 0);
    jog(2); click(); jog(1); click();                    /* Workflow row 3: Record -> Replace */
    cc(49, 127); step(2); step(2, false); cc(49, 0);
    cc(73, 2); sync();                                   /* knob 3: transpose +1 (2 detents) */
    const at2 = sent.params.length;
    cc(86, 127); cc(86, 0); sync();                      /* playing: punch in */
    list.push(ev(9, 4, 1, 2, 64, 100));                  /* E4 heard at +1: stored D4 (62) */
    setRec(list);
    status(1, 4);
    cc(86, 127); cc(86, 0); sync();
    out = sent.params.slice(at2).map(([, v]) => v).join(";");
    assert.match(out, /stp 9 4 100 2 1 0 100 1 0 0 0 64(;|$)/, "replaced; plays E4 at +1 (stored D4)");
    /* Replace always swaps, even a step this take already wrote; a note marked
     * as joining the chord before it is added */
    cc(86, 127); cc(86, 0); status(1, 4);                /* punch in again */
    const G = (e, g) => { e[1] |= g << 16; return e; };  /* the chord id */
    /* a chord released in reverse order: the 2nd note's event comes first */
    list.push(G(ev(9, 4, 0, 2, 67, 100), 7), G(ev(9, 4, 0, 2, 64, 100), 7));
    list.push(G(ev(9, 4, 0, 2, 69, 100), 8));            /* a later pass: a new chord swaps again */
    setRec(list);
    status(1, 7);
    cc(86, 127); cc(86, 0); sync();
    out = sent.params.slice(at2).map(([, v]) => v).join(";");
    const s5 = out.split(";").filter((c) => c.startsWith("stp 9 4 "));
    assert.ok(s5.some((c) => / 64 67$/.test(c)), "the chord: both notes together " + s5.join("|"));
    assert.match(s5[s5.length - 1], / 0 0 0 69$/, "then swapped for the single note, not added: " + s5.join("|"));
    cc(119, 127); midi(0x90, 2, 127); midi(0x80, 2, 0); cc(119, 0);   /* transpose back to 0 */
    sync();
    assert.match(sent.params.slice(at2).map(([, v]) => v).join(";"), /stp 9 4 100 2 0 0 100 1 0 0 0 67(;|$)/, "transposed back: the A4 heard at +1 is stored G4");
    cc(49, 127); step(2); step(2, false); cc(49, 0);
    jog(2); click(); jog(-1); click();                   /* back to Overdub */
    cc(49, 127); step(2); step(2, false); cc(49, 0);
    status(0, 4);
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("the main screen shows the track's rate when it isn't 1/16", async () => {
    wait(450);
    cc(74, 4); ticks(5);                                 /* knob 4: 1/16 -> 1/8T (4 detents) */
    wait(450); ticks(5);
    sent.printed.length = 0;
    wait(50); cc(49, 127); cc(49, 0); ticks(5);
    assert.ok(sent.printed.some((x) => / 1\/8T C\d/.test(x)), sent.printed.join("|"));
    cc(74, 124); ticks(5);                               /* back to 1/16 */
    wait(450);
    sent.printed.length = 0;
    wait(50); cc(49, 127); cc(49, 0); ticks(5);
    assert.ok(!sent.printed.some((x) => /1\/8T/.test(x)), sent.printed.join("|"));
});

test("recording, Delete + pad: that note comes off each step as the playhead reaches it (chords keep the rest); undo with the take", () => {
    const status = (play, pul, rn = 0) => { dspStatus = `ver=24,ack=${sent.params.length},play=${play},pos=0,pul=${pul},bpm=1200,cin=0,rn=${rn}`; ticks(12); };
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* clear the track */
    status(0, -1);
    pad(0); pad(0, false); step(2); step(2, false);       /* steps 3 and 5: pad 0's note */
    pad(0); pad(1); pad(0, false); pad(1, false); step(4); step(4, false);   /* step 5: a chord with pad 1's */
    pad(1); pad(1, false); step(8); step(8, false);       /* step 9: pad 1's only */
    sync();
    const noteOf = (i) => Number([...cmds().matchAll(new RegExp("stp 9 " + i + " \\d+ \\d+ -?\\d+ \\d+ \\d+ \\d+ -?\\d+ \\d+ \\d+ ([\\d ]+)", "g"))].pop()[1].trim());
    const n0 = noteOf(2);
    status(1, 0);
    const at = sent.params.length;
    cc(86, 127); cc(86, 0); status(1, 0);                /* punch in (playing) */
    cc(119, 127); status(1, 0);                          /* Delete: recording pauses */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /rec 0/);
    pad(0);                                              /* the eraser */
    status(1, 6 * 1);                                    /* playhead at step 2: erases up to step 3 */
    let out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /stp 9 2 \d+ \d+ -?\d+ \d+ \d+ \d+ -?\d+ \d+ \d+(;|$)/, "step 3 erased (one ahead)");
    assert.doesNotMatch(out, /stp 9 4 /, "step 5 not reached yet");
    status(1, 6 * 4);                                    /* step 5 */
    out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /stp 9 4 [^;]* (\d+)(;|$)/);
    assert.ok(!/stp 9 4 [^;]* /.exec(out.split(";").filter((c) => c.startsWith("stp 9 4 ")).pop()) || !out.split(";").filter((c) => c.startsWith("stp 9 4 ")).pop().endsWith(" " + n0), "step 5 keeps the chord's other note");
    pad(0, false);
    status(1, 6 * 8);                                    /* let go: step 9 untouched */
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /stp 9 8 /);
    const exits = sent.params.length;
    cc(119, 0); status(1, 6 * 8);                        /* Delete up: recording again, no panic */
    out = sent.params.slice(exits).map(([, v]) => v).join(";");
    assert.match(out, /rec 1/);
    assert.doesNotMatch(out, /panic/);
    cc(86, 127); cc(86, 0); status(1, 6 * 8);            /* punch out */
    const u = sent.params.length;
    cc(56, 127); cc(56, 0); sync();                      /* undo: the erased notes are back */
    out = sent.params.slice(u).map(([, v]) => v).join(";");
    assert.match(out, new RegExp("stp 9 2 [^;]* " + n0 + "(;|$)"));
    status(0, -1);
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("Capture: asks the DSP; captured notes become steps (one undo); a stopped capture grows the loop to fit; a toast says how many", async () => {
    const ev = (tk, st, nud, len, note, vel, grow) => [(tk << 24) | (st << 16) | ((nud + 12) << 8) | len, (grow ? 0x8000 : 0) | (note << 8) | vel];
    const status = (play, rn, cps, cpn) => { dspStatus = `ver=25,ack=${sent.params.length},play=${play},pos=0,pul=0,bpm=1200,cin=0,rn=${rn},cps=${cps},cpn=${cpn}`; ticks(12); };
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
    const rn0 = Number((/n=(\d+)/.exec(dspRec) || [0, 0])[1]);
    status(0, rn0, 0, 0);
    const at = sent.params.length;
    cc(52, 127); cc(52, 0); sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /cap(;|$)/);
    /* the DSP's answer: a phrase of 2 notes, the 2nd on step 21 (page 2): the loop grows */
    const list = [];
    for (let k = 0; k < rn0; k++) list.push([0, 0]);
    list.push(ev(9, 20, 0, 4, 50, 80, true), ev(9, 0, 0, 2, 48, 90, true));   /* the growing one first */
    dspRec = "n=" + list.length + list.slice(-16).map((e, k) => { const i = (list.length - Math.min(16, list.length) + k) % 16; return `,a${i}=${e[0]},b${i}=${e[1]}`; }).join("");
    sent.printed.length = 0;
    status(0, rn0 + 2, 1, 2);
    let out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /stp 9 0 90 2 0 /);
    assert.match(out, /loop 9 0 32/, "grew to two pages");
    assert.match(out, /stp 9 20 80 4 0 /);
    assert.match(out, new RegExp("rack " + (rn0 + 2)));
    wait(50); ticks(5);
    assert.ok(sent.printed.includes("CAPTURED 2 NOTES"), sent.printed.join("|"));
    const u = sent.params.length;
    cc(56, 127); cc(56, 0); sync();                      /* one undo: both notes and the loop */
    out = sent.params.slice(u).map(([, v]) => v).join(";");
    assert.match(out, /loop 9 0 16/);
    assert.match(out, /stp 9 0 \d+ \d+ -?\d+ \d+ \d+ \d+ -?\d+ \d+ \d+(;|$)/);
    sent.printed.length = 0;
    cc(52, 127); cc(52, 0); status(0, rn0 + 2, 2, 0);   /* nothing to capture */
    wait(50); ticks(5);
    assert.ok(sent.printed.includes("NOTHING TO CAPTURE"));
});

test("Delete + mode button 1 clears the selected track (one undo); held alone or used on a pad it doesn't", () => {
    step(3); step(3, false); step(9); step(9, false); sync();
    let at = sent.params.length;
    cc(119, 127); pad(2); pad(2, false); cc(119, 0); sync();   /* Delete + a pad (not recording): not a tap */
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /stp 9 3 \d+ \d+ -?\d+ \d+ \d+ \d+ -?\d+ \d+ \d+(;|$)/);
    at = sent.params.length;
    cc(119, 127); cc(119, 0); sync();                    /* a quick tap: nothing */
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /stp 9 3 /, "a tap doesn't clear");
    cc(119, 127); wait(700); ticks(2); cc(119, 0); sync();   /* held alone (resetting a knob, say): nothing (user 2026-12-14) */
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /stp 9 3 /, "a hold doesn't clear");
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* + mode button 1: the track is cleared */
    let out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /stp 9 3 \d+ \d+ -?\d+ \d+ \d+ \d+ -?\d+ \d+ \d+(;|$)/);
    assert.match(out, /stp 9 9 \d+ \d+ -?\d+ \d+ \d+ \d+ -?\d+ \d+ \d+(;|$)/);
    assert.doesNotMatch(out, /panic/);
    at = sent.params.length;
    cc(56, 127); cc(56, 0); sync();                      /* one undo brings it all back */
    out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /stp 9 3 \d+ \d+ -?\d+ \d+ \d+ \d+ -?\d+ \d+ \d+ \d/);
    assert.match(out, /stp 9 9 \d+ \d+ -?\d+ \d+ \d+ \d+ -?\d+ \d+ \d+ \d/);
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("separate sequences: your notes survive Arp / Euclid / Gen and back; each keeps its own; undo across a switch", () => {
    const cmdsOf = (out) => out.split(";").map((x) => x.replace(/^\d+\|/, ""));
    const stepNotes = (out, i) => { const c = cmdsOf(out).filter((x) => x.startsWith("stp 9 " + i + " ")).pop(); return c ? c.split(" ").slice(12).join(" ") : null; };
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* clear (in Notes) */
    pad(0); pad(0, false); step(1); step(1, false);       /* my notes: steps 2 and 6 */
    pad(4); pad(4, false); step(5); step(5, false);
    sync();
    const mine2 = stepNotes(cmds(), 1), mine6 = stepNotes(cmds(), 5);
    assert.ok(mine2 && mine6, "my two steps have notes");
    let at = sent.params.length;
    goMode("gen"); sync();                      /* Euclid: its own sequence */
    let out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.equal(stepNotes(out, 5), "", "my step 6 isn't playing in Euclid");
    midi(0x90, 4, 127); cc(75, 2); midi(0x80, 4, 0); sync();   /* change its hits */
    const eucOut = sent.params.slice(at).map(([, v]) => v).join(";");
    at = sent.params.length;
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();                      /* back to Notes: my notes again */
    out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.equal(stepNotes(out, 1), mine2);
    assert.equal(stepNotes(out, 5), mine6);
    at = sent.params.length;
    goMode("gen"); sync();                      /* Euclid again: as I left it */
    out = sent.params.slice(at).map(([, v]) => v).join(";");
    const filled = (o) => { const last = {}; for (const c of cmdsOf(o)) if (c.startsWith("stp 9 ")) last[c.split(" ")[2]] = c.split(" ").length > 12; return Object.keys(last).filter((k) => last[k]).map(Number).sort((x, y) => x - y).join(); };
    assert.equal(filled(out), filled(eucOut));
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();                      /* Notes; undo now takes back the Euclid hits change, in its own sequence */
    at = sent.params.length;
    cc(56, 127); cc(56, 0); sync();
    out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.equal(stepNotes(out, 1) === null || stepNotes(out, 1) === mine2, true, "my notes untouched by that undo");
    /* Arp has its own sequence too */
    at = sent.params.length;
    goMode("arp"); sync();                      /* Arp */
    out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.equal(stepNotes(out, 1), "", "my notes aren't in Arp");
    pad(0); pad(2); pad(4); pad(0, false); pad(2, false); pad(4, false); step(8); step(8, false); sync();   /* an Arp chord on step 9 */
    const arp9 = stepNotes(cmds(), 8);
    assert.equal(arp9.split(" ").length, 3);
    at = sent.params.length;
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();                      /* Notes: no Arp chord, my notes back */
    out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.equal(stepNotes(out, 8), "");
    assert.equal(stepNotes(out, 1), mine2);
    at = sent.params.length;
    goMode("arp"); sync();                      /* Arp again: its chord is back */
    assert.equal(stepNotes(sent.params.slice(at).map(([, v]) => v).join(";"), 8), arp9);
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* clear Arp's */
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* and mine */
});

test("hold a step + press a later empty step: its length reaches there (Move); the step stays", () => {
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* clear */
    pad(0); pad(0, false); step(2); step(2, false); sync();      /* step 3 */
    const at = sent.params.length;
    step(2); wait(200); step(6); step(6, false); step(2, false); sync();     /* hold 3, press 7: 5 steps */
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /stp 9 2 \d+ 10 /, "length 5 x 1/16 = 10/32");
    assert.doesNotMatch(out, /stp 9 2 \d+ \d+ -?\d+ \d+ \d+ \d+ -?\d+ \d+ \d+(;|$)/, "not toggled off");
    assert.doesNotMatch(out, /stp 9 6 /, "step 7 untouched");
    cc(56, 127); cc(56, 0); sync();                      /* undo: the length back */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /stp 9 2 \d+ [12] /);
});

test("a filled step + a later empty one pressed at once after it: its length too, no waiting (user 2026-12-18)", () => {
    const at = sent.params.length;
    step(2); step(6); step(6, false); step(2, false); sync();
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /stp 9 2 \d+ 10 /, "length 5 x 1/16 = 10/32");
    assert.doesNotMatch(out, /stp 9 2 \d+ \d+ -?\d+ \d+ \d+ \d+ -?\d+ \d+ \d+(;|$)/, "not toggled off");
    assert.doesNotMatch(out, /stp 9 6 /, "step 7 untouched");
    cc(56, 127); cc(56, 0); sync();
});

test("Loop mode + Copy: copy a page, paste it to another (the loop grows to take it); one undo each", () => {
    sync(40);
    const at = sent.params.length;
    cc(58, 127); cc(58, 0);                              /* Loop mode (latched) */
    cc(60, 127); step(8); step(8, false); step(9); step(9, false); cc(60, 0);   /* copy page 1, paste to page 2 */
    cc(58, 127); cc(58, 0);                              /* leave Loop mode */
    sync(40);
    let out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /stp 9 18 \d+ \d+ -?\d+ \d+ \d+ \d+ -?\d+ \d+ \d+ \d/, "step 3's copy on page 2 (step 19), filled");
    assert.match(out, /loop 9 0 32/);
    cc(56, 127); cc(56, 0); sync(40);                    /* undo the paste */
    out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /loop 9 0 16/);
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("Delete on Arp / Gen resets their knobs; Gen: several pads set RNGE to span them", () => {
    sync(40);
    goMode("arp"); sync();                      /* Arp */
    cc(75, 8); cc(77, 4); sync();                        /* pattern, octaves changed */
    assert.match(cmds().split(";").filter((c) => /arp 9 1 /.test(c)).pop(), /arp 9 1 2 6 2 /);
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();                    /* Delete: knobs back */
    assert.match(cmds().split(";").filter((c) => /arp 9 1 /.test(c)).pop(), /arp 9 1 0 6 1 0 4 50/);
    goMode("gen"); sync();                      /* button 2 */
    toMode3("gen");
    midi(0x90, 4, 127); cc(75, 10); midi(0x80, 4, 0); sync();   /* density up */
    pad(0); pad(2); pad(4); pad(7); pad(0, false); pad(2, false); pad(4, false); pad(7, false); sync();
    midi(0x90, 5, 127); sync(); midi(0x80, 5, 0);         /* touch RNGE: it shows 4 notes */
    const g = genLineNow().filter((n) => n >= 0);
    const held = new Set([0, 2, 4, 7].map((i) => Number(cmds().split(";").filter((c) => /pmap 0 /.test(c)).pop().split(" ")[2 + i])));
    assert.ok(g.every((n) => held.has(n)), "only the held notes, no higher octaves: " + g + " / " + [...held]);
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();                    /* Delete + mode: a new line, the pool kept */
    const after = genLineNow().filter((n) => n >= 0);
    assert.ok(after.length && after.every((n) => held.has(n)), "a new line over the same notes: " + after);
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
});

test("Capture in Euclid: its hits over the loop become the Notes sequence (replacing it), the track switches to Notes; one undo", () => {
    sync(40);
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* clear Notes */
    pad(5); pad(5, false); step(9); step(9, false); sync();     /* a note on step 10 that Capture will replace */
    goMode("gen"); sync();                      /* button 2 */
    toMode3("euc");
    midi(0x90, 4, 127); cc(75, 8); midi(0x80, 4, 0); sync();   /* voice A: 4 hits */
    pad(7); pad(7, false); sync();                       /* voice A plays pad 8's note (not its default C2) */
    const at = sent.params.length;
    cc(52, 127); cc(52, 0); sync(40);                    /* Capture */
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /euc 9 0 /, "Euclid off: the track is in Notes");
    const filled = (o) => { const last = {}; for (const c of o.split(";").map((x) => x.replace(/^\d+\|/, ""))) if (c.startsWith("stp 9 ")) last[+c.split(" ")[2]] = c.split(" ").length > 12; return Object.keys(last).filter((k) => last[k]).map(Number).sort((x, y) => x - y); };
    assert.deepEqual(filled(out), [0, 4, 8, 12], "E(4,16): steps 1 5 9 13; step 10 replaced");
    assert.doesNotMatch(out, /loop 9 /, "voice A's 16-step cycle = the loop it had (16)");
    /* Euclid was cleared: its knobs back to the defaults */
    let at2 = sent.params.length;
    goMode("euc"); sync(40);                    /* Euclid again */
    assert.match(sent.params.slice(at2).map(([, v]) => v).join(";"), /euc 9 1 /);
    const evA = (o) => o.split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => c.startsWith("ev 9 0 ")).pop();
    const evBefore = evA(sent.params.slice(0, at).map(([, v]) => v).join(";"));
    const evReset = evA(sent.params.slice(at2).map(([, v]) => v).join(";"));
    assert.notEqual(evReset, evBefore, "voice A as it was is gone");
    assert.match(evReset, / 48$/, "voice A back to its default note");
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync(40);                    /* back to Notes */
    at2 = sent.params.length;
    cc(56, 127); cc(56, 0); sync(40);                    /* undo: back in Euclid, as it was */
    assert.match(sent.params.slice(at2).map(([, v]) => v).join(";"), /euc 9 1 /);
    assert.equal(evA(sent.params.slice(at2).map(([, v]) => v).join(";")), evBefore, "voice A as it was");
    at2 = sent.params.length;
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync(40);                    /* and Notes has my step 10 */
    assert.ok(filled(sent.params.slice(at2).map(([, v]) => v).join(";")).includes(9));
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("Capture in Gen: the loop takes its line's length (5 steps); undo brings the loop back", () => {
    sync(40);
    goMode("euc"); sync();
    toMode3("gen");
    midi(0x90, 4, 127); cc(75, 10); midi(0x80, 4, 0);    /* some density */
    cc(77, 106); sync();                                 /* STEPS 16 -> 5 */
    const at = sent.params.length;
    cc(52, 127); cc(52, 0); sync(40);
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /loop 9 0 5(;|$)/);
    cc(56, 127); cc(56, 0); sync(40);
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /loop 9 0 16(;|$)/);
    assert.match(cmds().split(";").map((c) => c.replace(/^\d+\|/, "")).filter((c) => c.startsWith("gen 9 ")).pop(), /^gen 9 1 /, "undo: back in Gen, as it was");
    cc(77, 22); cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();          /* STEPS back to 16 */
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("Euclid: the voice on the pads' label (EUC A C2); nothing in Gen's top bar (VARY is on knob 8); the pads' label is the key's root (F2 in F)", () => {
    sync(40);
    goMode("gen"); sync();
    toMode3("euc");
    wait(800); sent.printed.length = 0; ticks(5);
    let p = sent.printed;
    assert.ok(p.some((t) => /^EUC [AB] /.test(t)) && !p.some((t) => /VOICE/.test(t)), "the pads' label names the voice: " + p.join("|"));
    goMode("gen"); sync();                      /* Gen */
    wait(50); sent.printed.length = 0; ticks(5);
    p = sent.printed;
    assert.ok(!p.some((t) => /VARY #/.test(t)), p.join("|"));
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();                      /* Notes */
    /* key F: the pads' label says F */
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    cc(49, 127); step(8); step(8, false); cc(49, 0);
    click(); jog(5); click();                            /* Key C -> F */
    cc(49, 127); step(8); step(8, false); cc(49, 0);
    wait(50); sent.printed.length = 0; ticks(5);
    assert.ok(sent.printed.some((t) => /^NOTE F\d$/.test(t)), sent.printed.join("|"));
    cc(49, 127); step(8); step(8, false); cc(49, 0);
    click(); jog(-5); click();                           /* back to C */
    cc(49, 127); step(8); step(8, false); cc(49, 0);
    sync();
});

test("Gen / Euclid up to 64 steps: the line goes out in pieces; Right pages through it; a tap on page 2 mutes that step", () => {
    sync(40);
    goMode("gen"); sync();
    toMode3("gen");
    midi(0x90, 4, 127); cc(75, 10); midi(0x80, 4, 0);    /* density up */
    cc(77, 48); sync(40);                                /* STEPS: 16 -> 40 (2 detents a step) */
    assert.equal(genLineNow().length, 40);
    cc(63, 127); cc(63, 0); ticks(5);                    /* Right: page 2 */
    step(1); step(1, false); sync();                     /* step 18 */
    const gs = cmds().split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => c.startsWith("gen 9 ")).pop().split(" ").map(Number);
    assert.equal(gs[8], 1 << 1, "step 18 = piece 1, bit 1");
    step(1); step(1, false); sync();
    cc(62, 127); cc(62, 0);
    cc(77, 80); sync();                                  /* back to 16 */
    toMode3("euc");                                      /* Euclid */
    cc(76, 48); cc(76, 48); sync();                      /* voice A: STEPS (knob 6) 16 -> 64 */
    const ev = cmds().split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => c.startsWith("ev 9 0 ")).pop().split(" ").map(Number);
    assert.equal(ev[4], 64);
    cc(76, 80); cc(76, 80); sync();                      /* back to 16 */
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
});

test("Euclid / Gen: Loop sets the steps (the voice shown / the line), from step 1; jog a page, Shift + jog a step", () => {
    sync(40);
    const lastCmd = (re) => cmds().split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => re.test(c)).pop();
    goMode("euc"); sync();
    toMode3("euc");
    cc(58, 127); cc(58, 0); sync();                      /* Loop: latched */
    step(9); step(9, false); step(9); step(9, false); sync();   /* page 2, twice: up to its end */
    assert.equal(Number(lastCmd(/^ev 9 0 /).split(" ")[4]), 32, "voice A: 32 steps");
    assert.doesNotMatch(cmds().split(";").slice(-20).join(";"), /loop 9 /, "the track loop is left alone");
    cc(49, 127); cc(14, 127); cc(49, 0); sync();         /* Shift + jog back: a step */
    assert.equal(Number(lastCmd(/^ev 9 0 /).split(" ")[4]), 31);
    cc(14, 127); sync();                                 /* jog back: to the page before */
    assert.equal(Number(lastCmd(/^ev 9 0 /).split(" ")[4]), 16);
    cc(58, 127); cc(58, 0); sync();                      /* Loop off */
    goMode("gen"); sync();                      /* Gen */
    cc(58, 127); cc(58, 0); sync();
    step(10); step(10, false); step(10); step(10, false); sync();
    assert.equal(Number(lastCmd(/^gen 9 /).split(" ")[6]), 48, "Gen: 48 steps");
    step(8); step(8, false); step(8); step(8, false); sync();
    assert.equal(Number(lastCmd(/^gen 9 /).split(" ")[6]), 16);
    cc(58, 127); cc(58, 0); sync();
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
});

test("POLY: button 2 cycles to it; knobs 1-4 VELO LEN TUNE RATE, 5-8 divide (labelled /2B etc.); steps 9-12 / 13-16 toggle rhythms to A / B; hold a step + pad sets its note, a tap mutes it; Capture to Notes", () => {
    sync(40);
    const plain = () => cmds().split(";").map((x) => x.replace(/^\d+\|/, ""));
    const last = (re) => plain().filter((c) => re.test(c)).pop();
    toMode3("poly");
    assert.match(last(/^poly 9 /), /^poly 9 1 100 2 6 4 5 3 2 1 2 0 0$/, "on, defaults: /4 S1, /5 S2, 3 and 4 off");
    midi(0x90, 5, 127); cc(76, 4); midi(0x80, 5, 0); sync();   /* knob 6: rhythm 2 /5 -> /7 */
    assert.equal(last(/^poly 9 /).split(" ")[7], "7");
    step(8); step(8, false); sync();                     /* step 9 = rhythm 1 -> SEQ 1: off */
    assert.equal(last(/^poly 9 /).split(" ")[10], "0");
    step(12); step(12, false); sync();                   /* step 13 = rhythm 1 -> SEQ 2: on */
    assert.equal(last(/^poly 9 /).split(" ")[10], "2");
    wait(500); ticks(5); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(50); ticks(5);
    assert.deepEqual(sent.printed.filter((t) => /^\/\d+(A|B|AB|-)$/.test(t)).slice(-4), ["/4B", "/7B", "/3-", "/2-"], "each rhythm's label: divider + what it drives");
    step(0); pad(3); pad(3, false); step(0, false); sync();   /* hold seq 1 step 1 + a pad (F2): its note */
    const n0 = Number(last(/^pn 9 0 /).split(" ")[3]);
    assert.notEqual(n0, 60, "the pad's note (not the default C3)");
    let atp = sent.params.length; const inj0 = sent.injected.length;
    step(2); cc(85, 127); cc(85, 0); step(2, false); sync();   /* hold A's step 3 + Play: hear it, transport untouched */
    const pv = sent.params.slice(atp).map(([, v]) => v).join(";");
    assert.match(pv, /pprev 9 0 2/);
    assert.doesNotMatch(pv, /play 1|pn 9 0 /, "no transport, and the step isn't turned off");
    assert.equal(sent.injected.length, inj0, "Play not passed on to Move either");
    step(1); step(1, false); sync();                     /* tap seq 1 step 2: muted */
    assert.equal(last(/^pn 9 0 /).split(" ")[4], "-1");
    /* VELO: held step = its own; alone = the track's (the rest); Copy = every step */
    step(3); cc(71, 127); cc(71, 127); cc(71, 127); cc(71, 127); step(3, false); sync();   /* A4 softer */
    const sv = last(/^psv 9 0 /).split(" ").map(Number);
    assert.ok(sv[6] > 0 && sv[6] < 100 && sv[3] === 0, "only A4 has its own: " + sv.join(" "));
    assert.match(last(/^poly 9 /), /^poly 9 1 100 /, "the track's VELO untouched");
    cc(71, 1); cc(71, 1); cc(71, 1); cc(71, 1); sync();  /* VELO alone */
    assert.match(last(/^poly 9 /), /^poly 9 1 10[1-9] /);
    assert.equal(last(/^psv 9 0 /).split(" ")[6], String(sv[6]), "A4 keeps its own");
    cc(60, 127); cc(71, 127); cc(71, 127); cc(71, 127); cc(71, 127); cc(60, 0); sync();   /* Copy + VELO: all, differences kept */
    sent.printed.length = 0; cc(60, 127); midi(0x90, 0, 127); wait(100); ticks(3);   /* Copy held + touch VELO: the screen shows the steps' range */
    assert.ok(sent.printed.some((t) => /^\d+-\d+$/.test(t)), "a range on screen: " + sent.printed.join("|"));
    midi(0x80, 0, 0); cc(60, 0); sync();
    const all = last(/^psv 9 0 /).split(" ").map(Number);
    assert.ok(all[3] > 0 && all[3] < 105 && all[6] < sv[6], "every step moved: " + all.join(" "));
    const at = sent.params.length;
    cc(52, 127); cc(52, 0); sync(40);                    /* Capture */
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /poly 9 0 /, "POLY off: the track is in Notes");
    assert.match(out, /stp 9 0 [^;]* \d+/, "notes captured onto the steps");
    cc(56, 127); cc(56, 0); sync(40);                    /* undo: back in POLY as it was */
    assert.match(last(/^poly 9 /), /^poly 9 1 /);
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();                    /* clear: back to the defaults */
    assert.match(last(/^poly 9 /), /^poly 9 1 100 2 6 4 5 3 2 1 2 0 0$/);
    assert.equal(last(/^pn 9 0 /), "pn 9 0 60 64 67 71");
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("Session view, Delete + a track: the whole track back to new (every mode's settings too); one undo; Track settings stay open while picking another track", () => {
    sync(40);
    const plain = () => cmds().split(";").map((x) => x.replace(/^\d+\|/, ""));
    const last = (re) => plain().filter((c) => re.test(c)).pop();
    toMode3("poly");
    midi(0x90, 4, 127); cc(75, 6); midi(0x80, 4, 0); sync();   /* a POLY divider changed */
    assert.doesNotMatch(last(/^poly 9 /), /^poly 9 1 100 2 6 1 2 3 5 /);
    cc(50, 127); cc(50, 0); sync();   /* Session view */
    cc(119, 127); pad(1); wait(700); ticks(2); pad(1, false); cc(119, 0); sync();   /* Delete + hold track 10's pad */
    assert.match(last(/^poly 9 /), /^poly 9 1 100 2 6 4 5 3 2 1 2 0 0$/, "POLY cleared: the defaults");
    assert.match(last(/^ev 9 0 /), /^ev 9 0 4 16 0 /, "Euclid defaults too");
    cc(56, 127); cc(56, 0); sync();                      /* undo: the divider is back */
    assert.doesNotMatch(last(/^poly 9 /), /^poly 9 1 100 2 6 1 2 3 5 /);
    cc(119, 127); pad(1); wait(700); ticks(2); pad(1, false); cc(119, 0); sync();
    cc(50, 127); cc(50, 0); sync();   /* back to Note view */
    /* Track settings open, pick track 2 (hold Note/Session + its pad): still open, now T2's */
    cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); sync();
    cc(50, 127); pad(9); pad(9, false); cc(50, 0); sync();
    wait(500); ticks(5); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(50); ticks(5);
    assert.ok(sent.printed.some((t) => /TRACK T2/.test(t)), "still Track settings, track 2: " + sent.printed.join("|"));
    cc(50, 127); pad(1); pad(1, false); cc(50, 0); sync();     /* back to track 10 */
    cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); sync();   /* close */
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
});

test("mode buttons: a plain tap never changes the mode (Shift + button does); in Arp, button 2 latches; in Session view a mode button goes back to the track", () => {
    sync(40);
    const plain = () => cmds().split(";").map((x) => x.replace(/^\d+\|/, ""));
    const last = (re) => plain().filter((c) => re.test(c)).pop();
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();   /* to Notes / Chords */
    let at = sent.params.length;
    cc(42, 127); cc(42, 0); sync();                      /* plain tap on Arp: nothing */
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /arp 9 1 /, "a tap doesn't switch to Arp");
    goMode("arp"); sync();   /* Shift + Arp: Arp */
    assert.match(last(/^arp 9 /), /^arp 9 1 /);
    at = sent.params.length;
    cc(42, 127); cc(42, 0); sync();                      /* a tap on Arp's own button: latch */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /latch 9 1/);
    cc(42, 127); cc(42, 0); sync();                      /* unlatch */
    cc(50, 127); cc(50, 0); sync();   /* Session view */
    at = sent.params.length;
    cc(42, 127); cc(42, 0); sync();                      /* a mode button: back to the track, no mode change */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /pads 9 0/, "Note view again");
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /euc 9 1|gen 9 1|poly 9 1/);
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
});

test("playing, a held step's pads don't sound (they only set its notes); stopped they preview", () => {
    sync(40);
    const playing = (n = 6) => { for (let k = 0; k < n; k++) { dspStatus = `ver=3,ack=${lastSeq()},play=1,pos=0,bpm=1200,pul=12`; globalThis.tick(); } };
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
    playing();
    let at = sent.params.length;
    step(2); playing();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /pads -1 0/, "held while playing: silent pads");
    pad(4); pad(4, false); playing();
    at = sent.params.length;
    step(2, false); playing();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /pads 9 0/, "let go: the pads play again");
    sync();
    at = sent.params.length;
    step(2); sync();
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /pads -1 0/, "stopped: they preview");
    step(2, false); sync();
    cc(119, 127); step(2); step(2, false); cc(119, 0); sync();
});

test("Arp latched: TUNE moves the latched arp live (scale steps, Shift octaves); unlatching puts it back", () => {
    sync(40);
    goMode("arp"); sync();   /* Arp */
    cc(42, 127); cc(42, 0); sync();                      /* latch */
    let at = sent.params.length;
    midi(0x90, 2, 127); cc(73, 2); midi(0x80, 2, 0); sync();   /* knob 3: 2 detents = +1 */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /ash 9 1(;|$)/);
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /stp 9 /, "steps untouched");
    at = sent.params.length;
    at = sent.params.length;
    cc(119, 127); midi(0x90, 2, 127); midi(0x80, 2, 0); cc(119, 0); sync();   /* Delete + touch knob 3: TUNE back to 0 */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /ash 9 0/);
    midi(0x90, 2, 127); cc(73, 2); midi(0x80, 2, 0); sync();   /* up again for the unlatch check */
    at = sent.params.length;
    cc(42, 127); cc(42, 0); sync();                      /* unlatch: back as played */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /latch 9 0.*ash 9 0|ash 9 0/);
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
});

test("Gen: Shift + pad adds that note to Gen's notes (again: takes it out)", () => {
    sync(40);
    const last = (re) => cmds().split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => re.test(c)).pop();
    toMode3("gen");
    pad(0); pad(0, false); sync();                       /* one pad: from C up */
    const line1 = last(/^gl 9 0 /);
    cc(49, 127); pad(4); pad(4, false); cc(49, 0); sync();   /* Shift + another pad: now two notes */
    wait(500); ticks(5); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(50); ticks(5);
    assert.ok(sent.printed.some((t) => / /.test(t) && !/UP/.test(t) && /\d .*\d/.test(t)), "two notes listed: " + sent.printed.join("|"));
    assert.notEqual(last(/^gl 9 0 /), line1, "the line now uses the two notes");
    cc(49, 127); pad(4); pad(4, false); cc(49, 0); sync();   /* again: out */
    wait(500); ticks(5); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(50); ticks(5);
    assert.ok(sent.printed.some((t) => /UP$/.test(t)), "back to one note: " + sent.printed.join("|"));
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
});

test("Arp: Shift + pad adds a note to the held / latched arp (again: takes it out); its notes, what a tapped step takes, stay lit white", () => {
    sync(40);
    const padLed = (i) => { const m = sent.internal.filter((p) => p[1] === 0x90 && p[2] === 68 + i).pop(); return m && m[3]; };
    for (let i = 0; i < 32; i++) pad(i, false);          /* no pad left down by earlier tests */
    goMode("arp"); sync();   /* Arp */
    cc(42, 127); cc(42, 0); sync();                      /* latch */
    pad(0); pad(0, false); sync();                       /* latched: pad 1's note */
    assert.equal(padLed(0), 120, "the selection: white");
    let at = sent.params.length;
    cc(49, 127); sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /pads -1 0/, "Shift: the pads stop feeding the arp");
    pad(4); pad(4, false); cc(49, 0); sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /atog 9 \d+ \d+/);
    assert.equal(padLed(4), 120, "added");
    at = sent.params.length;
    step(9); step(9, false); sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /stp 9 9 (-?\d+ ){9}48 55(;|$)/, "a tapped step takes both");
    cc(119, 127); step(9); step(9, false); cc(119, 0); sync();
    cc(49, 127); pad(4); pad(4, false); cc(49, 0); sync();
    assert.notEqual(padLed(4), 120, "taken out");
    cc(42, 127); cc(42, 0); sync();                      /* unlatch: it stops, its notes kept */
    assert.equal(padLed(0), 120);
    cc(42, 127); cc(42, 0); sync();                      /* latch again: they play */
    assert.equal(padLed(0), 120);
    at = sent.params.length;
    cc(71, 3); sync();                                   /* latched: VELO drives the arp's velocity */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /avel 9 \d+/);
    at = sent.params.length;
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* hold Delete: the track cleared, the arp's notes too */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /aclr 9/);
    assert.notEqual(padLed(0), 21);
    assert.notEqual(padLed(0), 63 + 2 * 21);
    cc(42, 127); cc(42, 0); sync();
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
});

test("Performance view: button 4; tapped Sample = CC mode (the 8 CC knobs), 5 EVOL, 6 SPICE; jog = mod wheel; holding a step brings the note pads back", () => {
    sync(40);
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();                      /* Notes */
    pad(0); pad(0, false); step(0); step(0, false); step(4); step(4, false); sync();
    const last = (re) => cmds().split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => re.test(c)).pop();
    cc(40, 127); cc(40, 0); sync();                      /* button 4: Performance */
    assert.equal(last(/^pads /), "pads -1 0", "the pads play no notes");
    cc(118, 127); cc(118, 0);      /* Sample: CC mode, all 8 knobs CCs */
    cc(71, 3); sync();                                   /* knob 1: CC slot 1 up 3 */
    const c1 = last(/^cc 9 /).split(" ").map(Number);
    assert.equal(c1[3], 67);
    cc(75, 1); sync();                                   /* knob 5: CC slot 5 (not the LFO) */
    const c5 = last(/^cc 9 /).split(" ").map(Number);
    assert.notEqual(c5[2], c1[2], "another CC number");
    midi(0x90, 0, 127); cc(14, 1); midi(0x80, 0, 0); cc(71, 1); sync();   /* knob 1 held + jog: the next parameter (CC 75) */
    assert.equal(last(/^cc 9 /).split(" ").map(Number)[2], 75);
    midi(0x90, 0, 127); cc(14, 127); midi(0x80, 0, 0); sync();             /* and back to 74 */
    cc(118, 127); cc(118, 0);      /* and back */
    wait(800); ticks(5);
    const at = sent.params.length;
    cc(75, 8); sync();                                   /* knob 7: MUT 0 -> 2 (4 detents each) */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /stp 9 /, "the steps re-sent, mutated");
    cc(76, 4); sync();                                   /* knob 8: SPICE 10% */
    cc(14, 5); sync();                                   /* jog: mod wheel 0 -> 5 */
    assert.equal(last(/^cc 9 1 /), "cc 9 1 5");
    cc(3, 127); sync();                                  /* jog click: back to 0 */
    assert.equal(last(/^cc 9 1 /), "cc 9 1 0");
    step(4); sync();                                     /* hold a step: the note pads */
    assert.equal(last(/^pads /), "pads 9 0");
    step(4, false); sync();
    assert.equal(last(/^pads /), "pads -1 0");
    midi(0x90, 4, 127); midi(0x90, 5, 127); cc(119, 127); midi(0x90, 4, 127); midi(0x90, 5, 127); cc(119, 0);   /* Delete + touch MUT / SPICE: off */
    midi(0x80, 4, 0); midi(0x80, 5, 0); sync();
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();                      /* button 1: out of Performance, Notes */
    assert.equal(last(/^pads /), "pads 9 0");
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("live changes: transpose / MUT / SPICE only on your notes (Notes / Chords; transpose also Arp); the top bar says what; Delete + button 4 resets; Arp knob 3 = TUNE", () => {
    sync(40);
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();                      /* Notes */
    pad(0); pad(0, false); step(0); step(0, false); sync();
    const s0 = () => cmds().split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => c.startsWith("stp 9 0 ")).pop().split(" ").slice(12).map(Number);
    const written = s0();
    cc(73, 2); sync();                                   /* knob 3: transpose +1 */
    wait(500); ticks(5); wait(50); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(50); ticks(5);
    assert.ok(sent.printed.includes("TR+1"), sent.printed.join("|"));
    const up = s0();
    assert.ok(up[0] > written[0]);
    /* Arp: its own steps, transposed too; knob 3 = TUNE (moves its chords) */
    goMode("arp"); sync();
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();                    /* clear Arp's own sequence first */
    pad(0); pad(0, false); step(2); step(2, false); sync();
    const arp = () => cmds().split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => c.startsWith("stp 9 2 ")).pop().split(" ").slice(12).map(Number);
    const pad0 = Number(cmds().split(";").filter((c) => /pmap 0 /.test(c)).pop().split(" ")[2]);
    assert.ok(arp()[0] > pad0, "Arp plays transposed: " + arp() + " > " + pad0);
    const a0 = arp();
    midi(0x90, 2, 127); cc(73, 2); midi(0x80, 2, 0); sync();   /* TUNE +1: the step itself moves */
    assert.ok(arp()[0] > a0[0]);
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();                    /* clear Arp */
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
    /* Delete + button 4: all off */
    cc(119, 127); cc(40, 127); cc(40, 0); cc(119, 0); sync();
    assert.deepEqual(s0(), written);
    wait(500); ticks(5); wait(50); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(50); ticks(5);
    assert.ok(!sent.printed.some((t) => /^TR[+-]\d/.test(t)), sent.printed.join("|"));
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("Capture in Euclid turns MUT / SPICE off: the new Notes sequence plays as captured; undo brings them back, redo off again", () => {
    sync(40);
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();                      /* Notes */
    pad(0); pad(0, false); step(0); step(0, false); sync();
    cc(40, 127); cc(40, 0); sync();                      /* Performance */
    cc(75, 8); cc(76, 4); sync();                        /* MUT, SPICE up */
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();                      /* back */
    goMode("gen"); sync();                      /* button 2 */
    toMode3("euc");
    midi(0x90, 4, 127); cc(75, 8); midi(0x80, 4, 0); sync();   /* 4 hits */
    cc(52, 127); cc(52, 0); sync(40);                    /* Capture */
    wait(500); ticks(5); wait(50); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(50); ticks(5);
    assert.ok(!sent.printed.some((x) => /^(EVL|SHZ)$/.test(x)), sent.printed.join("|"));
    cc(56, 127); cc(56, 0); sync(40);                    /* undo: back in Euclid; MUT / SPICE back with the old notes */
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync(40);                    /* Notes, to see them */
    wait(500); ticks(5); wait(50); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(50); ticks(5);
    assert.ok(sent.printed.includes("EVL") && sent.printed.includes("SHZ"), sent.printed.join("|"));
    cc(49, 127); cc(56, 127); cc(56, 0); cc(49, 0); sync(40);   /* redo: off again */
    wait(500); ticks(5); wait(50); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(50); ticks(5);
    assert.ok(!sent.printed.some((x) => /^(EVL|SHZ)$/.test(x)), sent.printed.join("|"));
    cc(119, 127); cc(40, 127); cc(40, 0); cc(119, 0); sync();   /* MUT / SPICE off for later tests */
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("Gen + MUT (Performance knob 7): the line bends, rests stay rests, MUT off brings it back; SPICE stays Notes / Chords only", () => {
    sync(40);
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();                      /* Notes, then button 2 to Gen */
    toMode3("gen");
    midi(0x90, 4, 127); cc(75, 6); midi(0x80, 4, 0); sync();   /* DENS up: more notes */
    const plain = genLineNow();
    cc(40, 127); cc(40, 0); sync();                      /* Performance */
    cc(75, 12); sync();                                  /* MUT 12 */
    const bent = genLineNow();
    assert.equal(bent.length, plain.length);
    assert.notEqual(bent.join(), plain.join(), "the line changed");
    bent.forEach((n, i) => assert.equal(n < 0, plain[i] < 0, "rests stay rests at " + i));
    const at = sent.params.length;
    cc(76, 4); sync();                                   /* SPICE: not in Gen (a warning), the line stays */
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /gl 9 /);
    wait(3000); ticks(3);
    cc(119, 127); cc(40, 127); cc(40, 0); cc(119, 0); sync();   /* Delete + button 4: MUT off */
    assert.equal(genLineNow().join(), plain.join(), "as generated again");
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
});

test("MUT warning (Euclid): up while the knob is held, gone right after letting go, even if the release goes astray", () => {
    sync(40);
    goMode("gen"); sync();
    toMode3("euc");
    cc(40, 127); cc(40, 0); sync();                      /* Performance */
    const shown = () => { wait(150); ticks(3); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(150); ticks(5); return sent.printed.some((x) => /NOT EUCLID/.test(x)); };
    midi(0x90, 4, 127); wait(20); ticks(3);              /* touch MUT */
    wait(2000); ticks(3);
    assert.ok(shown(), "still up while held");
    midi(0x90, 7, 127); midi(0x80, 7, 0); ticks(3);      /* another knob touched: the MUT touch is lost */
    wait(1000); ticks(3);
    assert.ok(!shown(), "gone, not stuck");
    midi(0x80, 4, 0); ticks(3);
    cc(43, 127); cc(43, 0); sync();
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
});

test("Device (Track settings): a devices.json device's names and favourites on the CC knobs; a fixed-channel parameter goes on its channel", () => {
    sync(40);
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const last = (re) => cmds().split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => re.test(c)).pop();
    const device = (k) => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); jog(2); click(); jog(-9); jog(k); click(); cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); sync(); };
    device(1);                                           /* SYNTH A (devices.json) */
    cc(40, 127); cc(40, 0); sync();
    cc(118, 127); cc(118, 0); sync();   /* CC mode: all 8 knobs */
    wait(800); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(150); ticks(5);
    for (const l of ["FREQ", "RES", "FENV", "AATK", "ADEC", "AREL", "DLY", "REV"]) assert.ok(sent.printed.includes(l), l + ": " + sent.printed.join("|"));
    cc(71, 1); sync();
    assert.match(last(/^cc 9 /), /^cc 9 74 /, "knob 1: filter frequency");
    cc(78, 1); sync();
    assert.match(last(/^cc 9 /), /^cc 9 85 /, "knob 8: reverb send");
    cc(43, 127); cc(43, 0); sync();
    device(2);                                           /* SYNTH B */
    cc(40, 127); cc(40, 0); sync();
    midi(0x90, 0, 127); jog(54); cc(71, 1); sync();     /* knob 1 held + jog to MACRO 1: turning it now drops the choice */
    assert.doesNotMatch(last(/^c+ 9 /) || "", /^ccc 9 14 46/, "not chosen while scrolling, and turning dropped it");
    jog(54); midi(0x80, 0, 0); cc(71, 1); sync();        /* jog again, let go: chosen */
    assert.match(last(/^ccc 9 /), /^ccc 9 14 46 /, "MACRO 1: CC 46 on channel 15");
    midi(0x90, 0, 127); cc(119, 127); midi(0x90, 0, 127); cc(119, 0); midi(0x80, 0, 0); sync();   /* Delete + touch knob 1: back to its default */
    assert.match(last(/^cc 9 /), /^cc 9 46 64$/, "SPEED again, at 64");
    cc(118, 127); cc(118, 0); sync();   /* CC mode off */
    cc(43, 127); cc(43, 0); sync();
    device(0);                                           /* back to GENERIC */
    wait(1500); ticks(3);
});

test("Track settings: a track unlinked from pattern switches stays put when the others switch; Fill shows big", () => {
    sync(40);
    const plain = (from) => sent.params.slice(from).map(([, v]) => v).join(";").split(";").map((x) => x.replace(/^\d+\|/, ""));
    const menuRowOff = (row) => {                        /* Track settings (Shift + Session): that row Off */
        cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); sync();
        for (let k = 0; k < row; k++) cc(14, 1);
        cc(3, 127); cc(3, 0); cc(14, 127); cc(3, 127); cc(3, 0); cc(51, 127); cc(51, 0); sync();
    };
    const pick = (t) => { cc(50, 127); cc(50, 0); pad(t < 8 ? t + 8 : t - 8); pad(t < 8 ? t + 8 : t - 8, false); cc(50, 127); cc(50, 0); sync(); };
    menuRowOff(3);                                       /* track 10: Link switch off (row 4) */
    pick(0);                                             /* select track 1 */
    cc(40, 127); cc(40, 0); sync();                      /* Performance */
    let at = sent.params.length;
    pad(1); pad(1, false); pad(1); pad(1, false); sync();   /* slot 2 (empty: two taps), linked */
    const psw = plain(at).find((x) => x.startsWith("psw ")).split(" ").map(Number);
    assert.equal(psw[2], 0xffff & ~(1 << 9), "all but track 10");
    pad(0); pad(0, false); sync();                     /* back to slot 1 */
    pad(23); sync();                                     /* Fill held */
    wait(500); ticks(5); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(50); ticks(5);
    assert.ok(sent.printed.includes("FILL"), "FILL on screen while held: " + sent.printed.join("|"));
    pad(23, false); sync();
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
    pick(9);
    cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); sync();   /* Link switch back on */
    for (let k = 0; k < 5; k++) cc(14, 1);
    cc(3, 127); cc(3, 0); cc(14, 1); cc(3, 127); cc(3, 0); cc(51, 127); cc(51, 0); sync();
});

test("pattern slots: Performance's top row; linked: all tracks switch; stopped = now, playing = when the DSP says; Copy / Delete on slots, one undo", () => {
    sync(40);
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();                      /* Notes */
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* clear */
    pad(0); pad(0, false); step(0); step(0, false); sync();      /* slot 1: a note on step 1 */
    cc(40, 127); cc(40, 0); sync();                      /* Performance */
    const padLed = (i) => { const m = sent.internal.filter((p) => p[1] === 0x90 && p[2] === 68 + i).pop(); return m && m[3]; };
    const plain = (from) => sent.params.slice(from).map(([, v]) => v).join(";").split(";").map((x) => x.replace(/^\d+\|/, ""));
    const top = () => { wait(500); ticks(5); wait(50); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(50); ticks(5); return sent.printed.join("|"); };
    assert.equal(padLed(0), 24, "slot 1 playing: bright");
    assert.equal(padLed(1), 0, "slot 2 empty: off");
    /* stopped: slot 2 now, a blank pattern on every track (linked) */
    let at = sent.params.length;
    pad(1); pad(1, false); sync();
    assert.ok(!plain(at).some((x) => x.startsWith("psw ")), "an empty slot: the first tap only asks");
    pad(1); pad(1, false); sync();
    let c = plain(at);
    const b1 = c.indexOf("bank 1"), b0 = c.indexOf("bank 0"), sw = c.findIndex((x) => x.startsWith("psw "));
    assert.ok(b1 >= 0 && b0 > b1 && sw > b0, c.join(";"));
    assert.equal(c.filter((x) => x.startsWith("bclr ")).length, 16, "all 16 tracks");
    assert.match(c[sw], /^psw \d+ 65535 3$/);
    assert.ok(!c.slice(b1, b0).some((x) => x.startsWith("stp 9 ")), "slot 2 is blank");
    assert.match(top(), /P2/);
    pad(18); pad(18, false); step(4); step(4, false); sync();      /* slot 2: a note on step 5 */
    assert.equal(padLed(0), 111, "slot 1 used: dim");
    /* back to slot 1: its step comes back through the bank */
    at = sent.params.length;
    pad(0); pad(0, false); sync();
    c = plain(at);
    assert.ok(c.slice(c.indexOf("bank 1"), c.indexOf("bank 0")).some((x) => x.startsWith("stp 9 0 ")), c.join(";"));
    /* playing: queued (flashing) until the DSP reports the switch */
    const play = (extra = "") => { dspStatus = `ver=30,ack=${lastSeq()},play=1,pos=0,pul=40,bpm=1200${extra}`; ticks(12); };
    play();
    at = sent.params.length;
    pad(1); pad(1, false); play();
    c = plain(at);
    const psw = c.find((x) => x.startsWith("psw ")).split(" ").map(Number);
    assert.deepEqual(psw.slice(2), [65535, 0], "at the loop end");
    assert.match(top(), /P1>2/);
    play(`,psi=${psw[1]},psp=96`);
    assert.match(top(), /P2/);
    assert.doesNotMatch(top(), />/);
    /* Copy slot 2 onto slot 3; Delete slot 3; undo brings it back */
    dspStatus = `ver=30,ack=${lastSeq()},play=0,pos=-1,bpm=1200`; sync();
    cc(60, 127); pad(1); pad(1, false); pad(2); pad(2, false); cc(60, 0); sync();
    assert.equal(padLed(2), 111, "slot 3 has the copy");
    cc(119, 127); pad(2); pad(2, false); cc(119, 0); sync();
    assert.equal(padLed(2), 0, "cleared");
    cc(56, 127); cc(56, 0); sync();
    assert.equal(padLed(2), 111, "undo: back");
    /* tidy up: slot 1, the others cleared, out of Performance */
    pad(0); pad(0, false); sync();
    for (const k of [1, 2]) { cc(119, 127); pad(k); pad(k, false); cc(119, 0); sync(); }
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("step entry: hold Record + Play; pads go on the cursor step and it moves on; Right rests, pads + Right tie, Delete backs up, one undo each", () => {
    sync(40);
    const plain = (from) => sent.params.slice(from).map(([, v]) => v).join(";").split(";").map((x) => x.replace(/^\d+\|/, ""));
    const top = () => { wait(500); ticks(5); wait(50); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(50); ticks(5); return sent.printed.join("|"); };
    const recLed = () => { const m = sent.internal.filter((p) => p[1] === 0xB0 && p[2] === 86).pop(); return m && m[3]; };
    /* stp t i vel len nud cond prob rat rvel aptn arng notes... */
    const stp = (from, i) => { const x = plain(from).filter((c) => c.startsWith("stp 9 " + i + " ")).pop(); return x && x.split(" ").slice(1).map(Number); };
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
    if (/CHRD/.test(top())) { cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync(); }   /* Notes, not Chords */
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* clear */
    cc(86, 127); cc(85, 127); cc(85, 0); cc(86, 0); sync();     /* hold Record + Play */
    assert.equal(recLed(), 11, "Record LED green");
    assert.match(top(), /STEP 1/);
    let at = sent.params.length;
    pad(0); sync();
    assert.equal(stp(at, 0), undefined, "nothing until the pads are let go");
    pad(0, false); sync();
    let s0 = stp(at, 0);
    assert.ok(s0 && s0.length === 12, "one note on step 1");
    assert.equal(s0[2], 100, "the pad's velocity");
    at = sent.params.length;
    pad(1); pad(2); pad(1, false); pad(2, false); sync();
    assert.equal(stp(at, 1).length, 13, "a chord on step 2");
    cc(63, 127); cc(63, 0); sync();                      /* Right: a rest on step 3 */
    at = sent.params.length;
    pad(0); cc(63, 127); cc(63, 0); cc(63, 127); cc(63, 0); assert.match(top(), /TIE\+2/); pad(0, false); sync();
    const s3 = stp(at, 3);
    assert.ok(s3 && s3[3] > s0[3], "tied: longer than a plain entry");
    assert.match(top(), /STEP 7/, "tied over 3 steps: the cursor moves 3");
    at = sent.params.length;
    pad(3); pad(3, false); sync();
    assert.equal(stp(at, 6).length, 12, "on step 7");
    at = sent.params.length;
    cc(119, 127); cc(119, 0); sync();                    /* Delete: back and clear */
    assert.equal(stp(at, 6).length, 11, "step 7 cleared");
    assert.match(top(), /STEP 7/);
    at = sent.params.length;
    cc(56, 127); cc(56, 0); sync();                      /* Undo: just that */
    assert.equal(stp(at, 6).length, 12, "undo brings step 7 back");
    { const again = stp(at, 3); assert.ok(!again || again.join() === s3.join(), "the tied entry stays"); }
    /* step buttons work as in Notes: a tap on a filled step turns it off; the cursor stays */
    at = sent.params.length;
    step(6); step(6, false); sync();
    assert.equal(stp(at, 6).length, 11, "tapped off");
    assert.match(top(), /STEP 7/, "the cursor didn't move");
    cc(56, 127); cc(56, 0); sync();
    /* holding a step edits it as usual: a second step = its length */
    at = sent.params.length;
    step(0); wait(200); step(4); step(4, false); step(0, false); sync();
    assert.ok(stp(at, 0)[3] > s0[3], "step 1 now reaches step 5");
    assert.match(top(), /STEP 7/);
    /* hold Delete: the sequence cleared, the cursor back on step 1 */
    at = sent.params.length;
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
    assert.equal(stp(at, 0).length, 11, "step 1 cleared");
    assert.match(top(), /STEP 1\b/);
    /* Record: just leaves step entry (no recording) */
    at = sent.params.length;
    cc(86, 127); cc(86, 0); sync();
    assert.equal(recLed(), 0);
    assert.doesNotMatch(top(), /STEP \d/);
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /\brec 1\b|cin /, "not recording");
    cc(86, 127); cc(85, 127); cc(85, 0); cc(86, 0); sync();     /* again, then Back: off */
    cc(51, 127); cc(51, 0); sync();
    assert.equal(recLed(), 0);
    assert.doesNotMatch(top(), /STEP \d/);
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("Performance pads (columns under their knobs): row 2 repeat 1-4 (latest held wins) + Fill; LFO pad (7): tap on / off, held + knob 7 shape; destination pad (8) held + knob 8 destination; Shift + knob 7 polarity, 8 sync; row 3 keyboard (root = no change, Up / Down octaves); let go on leaving", () => {
    sync(40);
    const plain = (from) => sent.params.slice(from).map(([, v]) => v).join(";").split(";").map((x) => x.replace(/^\d+\|/, ""));
    const last = (from, re) => plain(from).filter((c) => re.test(c)).pop();
    cc(40, 127); cc(40, 0); sync();                      /* Performance */
    let at = sent.params.length;
    pad(16); sync();
    assert.equal(last(at, /^rpt /), "rpt 9 12", "repeat 1: 1/8");
    pad(18); sync();
    assert.equal(last(at, /^rpt /), "rpt 9 4", "repeat 3 as well: 1/16T");
    pad(18, false); sync();
    assert.equal(last(at, /^rpt /), "rpt 9 12", "back to repeat 1's");
    pad(16, false); sync();
    assert.equal(last(at, /^rpt /), "rpt 9 0");
    pad(23); sync(); assert.equal(last(at, /^fill /), "fill 1");
    pad(23, false); sync(); assert.equal(last(at, /^fill /), "fill 0");
    /* the track's LFO (pad 7, knobs 7-8): a quick tap = on / off; held, knob 7 = shape, knob 8 = sync;
     * its destination pad (8) held: knob 8 = destination (+ jog: the CC), knob 7 = polarity */
    pad(30); pad(30, false); sync();
    assert.match(last(at, /^lfo 9 /), /^lfo 9 1 0 0 50 1 96 0 0 74 -1 \d+$/, "on: sine, VELO, 50%, 1 bar, free-running, bipolar");
    pad(31); pad(31, false); sync();
    assert.match(last(at, /^lfo 9 /), /^lfo 9 1 0 0 /, "a tap on the destination pad changes nothing");
    pad(31); cc(78, 1); cc(78, 1); cc(78, 1); pad(31, false); sync();   /* destination pad + knob 8: the next destination (3 detents) */
    assert.match(last(at, /^lfo 9 /), /^lfo 9 1 0 1 /, "LEN, still on");
    pad(30); cc(77, 1); cc(77, 1); cc(77, 1); pad(30, false); sync();   /* LFO pad + knob 7: the shape */
    assert.match(last(at, /^lfo 9 /), /^lfo 9 1 1 1 /, "triangle, still on");
    pad(30); wait(600); ticks(2); pad(30, false); sync();               /* a long press only looks */
    assert.match(last(at, /^lfo 9 /), /^lfo 9 1 1 1 /, "still on");
    pad(30); cc(77, 127); cc(77, 127); cc(77, 127); pad(30, false); pad(31); cc(78, 127); cc(78, 127); cc(78, 127); pad(31, false);
    pad(30); pad(30, false); sync();
    assert.match(last(at, /^lfo 9 /), /^lfo 9 0 0 0 /, "off, sine, back to VELO");
    wait(1500); ticks(3);
    /* destination CC: the destination pad + knob 8 to CC, + jog = the CC number (set on letting go) */
    pad(31); for (let k = 0; k < 15; k++) cc(78, 1); cc(14, 2); sync();
    assert.doesNotMatch(last(at, /^lfo 9 /), / 76 -1 \d+$/, "scrolling: nothing set yet");
    pad(31, false); sync();
    assert.match(last(at, /^lfo 9 /), /^lfo 9 0 0 5 50 1 96 0 0 76 -1 \d+$/, "let go: CC 76");
    pad(31); cc(14, 126); for (let k = 0; k < 15; k++) cc(78, 127); pad(31, false); sync();   /* CC back to 74, then VELO */
    assert.match(last(at, /^lfo 9 /), /^lfo 9 0 0 0 50 1 96 0 0 74 -1 \d+$/, "back: VELO, CC 74");
    wait(1500); ticks(3);
    /* Shift + knob 7: polarity (right unipolar); Shift + knob 8: sync (right = time); back */
    cc(49, 127); cc(77, 1); cc(77, 1); cc(77, 1); cc(78, 1); cc(78, 1); cc(78, 1); cc(49, 0); sync();
    assert.match(last(at, /^lfo 9 /), /^lfo 9 0 0 0 50 0 1000 0 1 74 -1 \d+$/, "unipolar, 1 s");
    cc(49, 127); cc(77, 127); cc(77, 127); cc(77, 127); cc(78, 127); cc(78, 127); cc(78, 127); cc(49, 0); sync();
    assert.match(last(at, /^lfo 9 /), /^lfo 9 0 0 0 50 1 96 0 0 74 -1 \d+$/, "bipolar, 1 bar");
    wait(1500); ticks(3);
    /* keyboard (row 3): the first key is the root (no change) */
    at = sent.params.length;
    pad(8); sync();
    assert.equal(last(at, /^ktr 9 /), "ktr 9 0", "the first key: no change");
    pad(8, false); sync();
    assert.equal(last(at, /^ktr 9 /), "ktr 9 0", "let go: no change");
    pad(12); sync();
    assert.equal(last(at, /^ktr 9 /), "ktr 9 4", "the 5th key: 4 scale steps up (a fifth in C major)");
    pad(12, false);
    cc(55, 127); cc(55, 0);                              /* Up: the keyboard an octave up */
    pad(8); sync();
    assert.equal(last(at, /^ktr 9 /), "ktr 9 7", "an octave: 7 scale steps");
    /* leaving Performance with a key held lets it go (a plain tap of the mode button leaves) */
    cc(43, 127); cc(43, 0); sync();
    assert.equal(last(at, /^ktr 9 /), "ktr 9 0");
    pad(8, false); sync();
    cc(40, 127); cc(40, 0); cc(54, 127); cc(54, 0); cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();   /* octave back down */
});

test("Performance: button 4 again stays; Capture writes MUT / SPICE / transpose / a locked key into the steps (sounds the same); one undo", () => {
    sync(40);
    const st = (i) => cmds().split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => c.startsWith("stp 9 " + i + " ")).pop();
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* clear */
    pad(0); pad(0, false); step(0); step(0, false); step(2); step(2, false); sync();
    const plain0 = st(0);
    cc(40, 127); cc(40, 0); sync();                      /* Performance */
    cc(40, 127); cc(40, 0); sync();                      /* again: still Performance */
    assert.match(cmds().split(";").filter((c) => /pads /.test(c)).pop(), /pads -1 0/, "still Performance");
    cc(75, 6); cc(76, 8); sync();                        /* MUT, SPICE up */
    cc(49, 127); pad(12); pad(12, false); cc(49, 0); sync();   /* lock a fifth */
    const heard = [0, 1, 2, 3].map(st);
    cc(52, 127); cc(52, 0); sync();                      /* Capture */
    const after = cmds().split(";").map((x) => x.replace(/^\d+\|/, ""));
    assert.equal(after.filter((c) => /^ktr 9 /.test(c)).pop(), "ktr 9 0", "the lock is written in");
    /* the steps now hold notes 4 scale steps above what the mutated steps played before the lock */
    for (const [i, h] of heard.entries()) {
        const now = st(i);
        if (!h || h.split(" ").length <= 12) continue;
        const hn = h.split(" ").slice(12).map(Number), nn = now.split(" ").slice(12).map(Number);
        assert.deepEqual(nn, [...new Set(transposeInScale(hn, 0, 0, 4))].sort((a, b) => a - b), "step " + (i + 1));
    }
    cc(56, 127); cc(56, 0); sync();                      /* Undo: the steps as written, MUT / SPICE back */
    wait(500); ticks(5); wait(50); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(50); ticks(5);
    assert.ok(sent.printed.some((x) => /^EVL( [1-9]|$)/.test(x)), "EVOL is back: " + sent.printed.join("|"));
    cc(119, 127); cc(40, 127); cc(40, 0); cc(119, 0); sync();   /* MUT / SPICE off: the steps as first written */
    assert.equal(st(0).split(" ").slice(12).join(), plain0.split(" ").slice(12).join(), "undo: the notes as written");
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("Performance keyboard: Shift + key / Shift + Up-Down lock the transpose; a held key plays over it; panic unlocks", () => {
    sync(40);
    const plain = (from) => sent.params.slice(from).map(([, v]) => v).join(";").split(";").map((x) => x.replace(/^\d+\|/, ""));
    const last = (from, re) => plain(from).filter((c) => re.test(c)).pop();
    const top = () => { wait(500); ticks(5); wait(50); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(50); ticks(5); return sent.printed.join("|"); };
    cc(40, 127); cc(40, 0); sync();                      /* Performance */
    const at = sent.params.length;
    cc(49, 127); pad(12); pad(12, false); cc(49, 0); sync();   /* Shift + the 5th key */
    assert.equal(last(at, /^ktr 9 /), "ktr 9 4", "locked a fifth up (4 scale steps)");
    assert.match(top(), /TRNSP \+4/);
    pad(10); sync();
    assert.equal(last(at, /^ktr 9 /), "ktr 9 2", "a held key plays over the lock");
    pad(10, false); sync();
    assert.equal(last(at, /^ktr 9 /), "ktr 9 4", "let go: back to the lock");
    pad(11); cc(49, 127); cc(49, 0); pad(11, false); sync();   /* a key held, then Shift: locks it */
    assert.equal(last(at, /^ktr 9 /), "ktr 9 3", "locked by Shift while held");
    cc(49, 127); pad(12); pad(12, false); cc(49, 0); sync();   /* back to the 5th for what follows */
    cc(49, 127); cc(55, 127); cc(55, 0); cc(49, 0); sync();  /* Shift + Up: an octave (7 scale steps) on the lock */
    assert.equal(last(at, /^ktr 9 /), "ktr 9 11");
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();                      /* leaving Performance keeps it */
    assert.equal(last(at, /^ktr 9 /), "ktr 9 11");
    assert.match(top(), /TRNSP\+11/);
    cc(40, 127); cc(40, 0); sync();
    cc(49, 127); pad(8); pad(8, false); cc(49, 0); sync();   /* Shift + the first key: unlock */
    assert.equal(last(at, /^ktr 9 /), "ktr 9 0");
    cc(49, 127); pad(12); pad(12, false); cc(49, 0); sync();
    cc(49, 127); pad(12); pad(12, false); cc(49, 0); sync();   /* the same key again: unlock */
    assert.equal(last(at, /^ktr 9 /), "ktr 9 0");
    cc(49, 127); pad(12); pad(12, false); cc(49, 0); sync();
    cc(119, 127); pad(9); pad(9, false); cc(119, 0); sync();  /* Delete + any key: unlock */
    assert.equal(last(at, /^ktr 9 /), "ktr 9 0");
    cc(49, 127); pad(12); pad(12, false); cc(49, 0); sync();
    cc(49, 127); cc(119, 127); cc(119, 0); cc(49, 0); sync();   /* Shift + Delete: panic */
    assert.doesNotMatch(top(), /KEY\+/);
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
});

test("Clock out with Move's own clock out on: a warning, and Setup says so", () => {
    globalThis.host_read_file = (p) => (p === "/data/UserData/settings/Settings.json" ? '{"midiClockMode": "output"}' : null);
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const shiftStep = (i) => { cc(49, 127); step(i); step(i, false); cc(49, 0); };
    shiftStep(1);                                        /* Setup */
    jog(1); click(); jog(-1); jog(1);                    /* Clock out: Off, then On */
    sent.printed.length = 0; ticks(2); wait(50); ticks(2);
    assert.ok(sent.printed.some((x) => /On! Move too/.test(x)), sent.printed.join("|"));
    click(); shiftStep(1);                               /* close */
    sent.printed.length = 0; wait(50); ticks(2);
    assert.ok(sent.printed.some((x) => /MOVE SENDS CLOCK TOO/.test(x)), sent.printed.join("|"));
    delete globalThis.host_read_file;
    wait(4000); ticks(2);
});

/* Every command batch this run sent, for tests/c/test_plugin.c: the real DSP
 * must accept all of them (no unknown names, no wrong argument counts). */

test("Setup -> Reset project: a whole-screen confirm, then every track back to new (last: it wipes everything)", () => {
    sync(40);
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => { cc(3, 127); cc(3, 0); };
    pad(0); pad(0, false); step(5); step(5, false); sync();   /* something on the selected track */
    cc(49, 127); step(1); step(1, false); cc(49, 0); sync();  /* Setup */
    sent.printed.length = 0;
    jog(9); click(); wait(50); ticks(5);                 /* Reset project: asks first */
    assert.ok(sent.printed.includes("RESET ALL?"), "confirm: " + sent.printed.join("|"));
    const at = sent.params.length;
    click(); sync();                                     /* the jog click: reset */
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /panic/);
    const stps = out.split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => c.startsWith("stp "));
    assert.ok(stps.length > 0 && stps.every((c) => c.split(" ").length === 12), "every filled step sent empty: " + stps.slice(0, 3).join(" / "));
    assert.match(out, /och 0 0/);
});

test("Session view screen: each track's mode in two letters (GEARS too), an empty Notes track a dot", () => {
    sync(40);
    toMode3("poly");                                     /* track 10: GEARS */
    cc(50, 127); cc(50, 0); sync();                      /* Session view */
    sent.printed.length = 0;
    needsRedraw(); wait(150); ticks(3);
    assert.ok(sent.printed.includes("GR"), "GEARS track tagged: " + sent.printed.join("|"));
    cc(49, 0); cc(50, 127); cc(50, 0); sync();           /* back to Note view */
});

test("Drum mode: Output MOVE + Type KIT; drum pads select a lane, Mute + pad mutes, the right half velocity / rolls, taps are hits; Euclid lane; Capture; back to MEL", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => { cc(3, 127); cc(3, 0); };
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    const since = (at) => sent.params.slice(at).map(([, v]) => v.replace(/^\d+\|/, "")).join(";");
    const turn = (k, d, n = 6) => { for (let j = 0; j < n; j++) cc(71 + k, d > 0 ? 1 : 127); };
    sync(40);
    cc(50, 127); cc(50, 0); pad(7); pad(7, false); cc(50, 127); cc(50, 0); sync();   /* track 16 */
    let at = sent.params.length;
    settings();
    click(); jog(-30); click();                          /* Output (row 1): USB 16 -> MOVE T1 */
    jog(1); click(); jog(2); click();                    /* Type: KIT (Move's drum rack) */
    settings(); sync(40);
    let out = since(at);
    assert.match(out, /rout 15 2/);
    assert.match(out, /drum 15 1 40/, "the kit on: " + out.slice(0, 300));
    assert.match(out, /pmap 0 36 37 38 39 36 36 36 36/, "drums on the left, the selected drum on the right");
    {   /* Sample on a kit: Move's editor gets the pads too (tap one: that drum's settings on Move) */
        const begins = [];
        Object.assign(globalThis, { shadow_corun_begin_cede: (tg, id, cede) => begins.push(cede), shadow_corun_end: () => {}, shadow_corun_state: () => ({ target: 2, id: 3 }) });
        cc(118, 127); cc(118, 0); sync();
        assert.ok(begins.length === 1 && (begins[0] & (1 << 1)), "pads ceded on a kit");
        assert.match(since(at), /pads -1 0/, "seque's DSP leaves the pads to Move");
        const at2 = sent.params.length;
        pad(2); pad(2, false); sync();                   /* a pad: Move's, not seque's */
        assert.doesNotMatch(since(at2), /dln|pads 15|dprev|prev /, "nothing sounds in seque: " + since(at2));
        assert.match(since(at2), /pmap 0 36 37 38 39 38 38 38 38/, "drum 3 selected in seque too (its lane on the steps)");
        /* on the device seque doesn't get those presses: the DSP reports the last pad (lpad, with the press count pon) */
        const st = (extra) => { for (let k = 0; k < 12; k++) { ack = lastSeq(); dspStatus = `ver=3,ack=${ack},play=0,pos=-1,bpm=1200,${extra}`; globalThis.tick(); } };
        st("pon=1,lpad=2");
        const at3 = sent.params.length;
        st("pon=2,lpad=9");                              /* Move's pad 10 = drum 6 */
        assert.match(since(at3), /pmap 0 36 37 38 39 41 41 41 41/, "drum 6 selected from the DSP's report: " + since(at3));
        sync();
        cc(118, 127); cc(118, 0); sync();                /* Sample: back */
        for (const k of ["shadow_corun_begin_cede", "shadow_corun_end", "shadow_corun_state"]) delete globalThis[k];
    }
    assert.match(out, /pvel 0 0 0 0 0 16 32 48 64/, "velocity levels: the bottom two rows of the right half");
    assert.match(out, /prol 24 0 0 0 0 16 8 4 2/, "rolls: triplets on the top row");
    at = sent.params.length;
    midi(0x90, 68 + 22, 100); midi(0xA0, 68 + 22, 50); midi(0xA0, 68 + 22, 80); midi(0xA0, 68 + 4, 60); sync(); pad(22, false); sync();
    assert.match(since(at), /rlp 22 80/, "a roll pad's pressure to the DSP, the latest"); assert.doesNotMatch(since(at), /rlp 22 50|rlp 4 /, "not a velocity pad's");
    at = sent.params.length;
    pad(1); pad(1, false); sync();                       /* drum 2 */
    assert.match(since(at), /pmap 0 36 37 38 39 37 37 37 37/, "the right half follows the selected drum");
    step(0); step(0, false); sync();                     /* a hit */
    out = since(at);
    assert.match(out, /dh 15 1 0 1 100 2 0 0 100 1 0/, "a hit on drum 2: " + out);
    at = sent.params.length;
    turn(0, -1, 10); sync();                             /* VELO alone: new hits only */
    assert.doesNotMatch(since(at), /dh 15/, "the hit keeps its velocity");
    assert.match(since(at), /dln 15 1 37 9\d 2 /);
    turn(0, 1, 10); sync();
    at = sent.params.length;
    cc(60, 127); turn(0, -1, 10); cc(60, 0); sync();  /* Copy + VELO: every hit of the drum */
    assert.match(since(at), /dh 15 1 0 1 9\d 2 /, "Copy + VELO: " + since(at));
    cc(56, 127); cc(56, 0); sync();                      /* undo it */
    at = sent.params.length;
    cc(88, 127); pad(0); pad(0, false); cc(88, 0); sync();   /* Mute + drum 1 */
    assert.match(since(at), /dln 15 0 36 100 2 100 1 /);
    cc(88, 127); pad(0); pad(0, false); cc(88, 0); sync();   /* back on */
    at = sent.params.length;
    pad(15); pad(15, false); sync();                     /* the loudest velocity pad: drum 2's level */
    assert.match(since(at), /dln 15 1 37 127 /);
    pad(13); pad(13, false); sync();                     /* back to 100 */
    at = sent.params.length;
    cc(56, 127); cc(56, 0); sync();                      /* Undo: the hit goes */
    out = since(at);
    assert.match(out, /dclr 15/);
    assert.doesNotMatch(out, /dh 15 1 0 1 /);
    at = sent.params.length;
    turn(4, 1, 12); sync();                              /* HITS up: drum 2 Euclidean */
    out = since(at);
    assert.match(out, /dln 15 1 37 100 2 100 0 0 16 [1-9]\d* 0 /, "Euclid lane: " + out);
    at = sent.params.length;
    step(3); step(3, false); sync();                     /* its steps are its pattern: no hand hits */
    assert.doesNotMatch(since(at), /dh 15/);
    /* hold one of its hits + VELO: that hit's own velocity */
    at = sent.params.length;
    step(0); turn(0, -1, 10); step(0, false); sync();      /* step 1 is a hit (rotation 0) */
    assert.match(since(at), /dev 15 1 0 \d+ /, "a hit's own velocity: " + since(at));
    at = sent.params.length;
    cc(52, 127); cc(52, 0); sync();                      /* Capture: the pattern becomes hand hits */
    out = since(at);
    assert.match(out, /dh 15 1 0 1 /);
    assert.match(out, /dln 15 1 37 100 2 100 0 0 0 0 /, "Euclid off after Capture");
    at = sent.params.length;
    cc(56, 127); cc(56, 0); sync();                      /* Undo: Euclidean again */
    assert.match(since(at), /dln 15 1 37 100 2 100 0 0 16 /);
    /* mode buttons don't leave a kit */
    at = sent.params.length;
    cc(49, 127); cc(42, 127); cc(42, 0); cc(49, 0); sync();
    assert.doesNotMatch(since(at), /drum 15 0/);
    /* Session view tag */
    wait(3000); ticks(3);                                /* the knob screen gone */
    cc(50, 127); cc(50, 0); sync();
    sent.printed.length = 0;
    needsRedraw(); wait(150); ticks(3);
    assert.ok(sent.printed.includes("DR"), "Drum track tagged: " + sent.printed.join("|"));
    cc(49, 0); cc(50, 127); cc(50, 0); sync();
    /* Shift + a drum pad: its settings, Lane shift and Role (HUM) */
    at = sent.params.length;
    cc(49, 127); pad(9); pad(9, false); cc(49, 0);
    click(); jog(-3); click(); sync();
    assert.match(since(at), /dln 15 5 41 100 2 100 0 -3 /, "drum 6 three 24ths early: " + since(at));
    jog(1); click(); jog(1); click(); sync();            /* Role: TOM -> CYMBAL */
    assert.match(since(at), /dln 15 5 41 100 2 100 0 -3 0 0 0( 0){8} 5(;|$)/);
    at = sent.params.length;
    jog(1); click(); jog(1); click(); sync();            /* Choke: A */
    assert.match(since(at), /dck 15 5 1/, "drum 6 in choke group A: " + since(at));
    /* the settings stay open: another drum's pad shows (and edits) that drum's */
    at = sent.params.length;
    pad(10); pad(10, false); sync();                     /* drum 7 */
    jog(-2); click(); jog(2); click(); sync();           /* its Lane shift */
    assert.match(since(at), /dln 15 6 42 \d+ 2 100 0 2 /, "drum 7 edited, menu still open: " + since(at));
    wait(1000); sent.printed.length = 0; needsRedraw(); wait(150); ticks(3); cc(49, 0); wait(1000);
    assert.ok(sent.printed.some((t) => t.startsWith("DRUM 7")), sent.printed.join("|"));
    cc(51, 127); cc(51, 0); sync();                      /* Back: closed */
    /* hold a drum pad + Right: its whole lane a step later; + knob 4: nudged */
    step(2); step(2, false); sync();                     /* drum 7 (selected): a hit on step 3 */
    at = sent.params.length;
    pad(10); cc(63, 127); cc(63, 0); sync();
    assert.match(since(at), /dh 15 6 3 1 \d+ \d+ 0 /, "a step later: " + since(at));
    assert.match(since(at), /dlh 15 6 8 0 0 0 0 0 0 0/, "only step 4 left on: " + since(at));
    at = sent.params.length;
    turn(3, 1, 4); pad(10, false); sync();
    assert.match(since(at), /dh 15 6 3 1 \d+ \d+ [1-9] /, "nudged by knob 4: " + since(at));
    /* Performance knob 2 on a kit: HUM (not EVOL) */
    at = sent.params.length;
    cc(40, 127); cc(40, 0); sync();                      /* Performance */
    turn(1, 1, 8); sync();                               /* knob 2: HUM */
    assert.match(since(at), /hum 15 [1-9]/, "HUM: " + since(at));
    assert.doesNotMatch(since(at), /MUTATE/);
    cc(119, 127); midi(0x90, 1, 127); midi(0x80, 1, 0); cc(119, 0); sync();   /* Delete + touch knob 2: HUM off */
    assert.match(since(at), /hum 15 0/);
    at = sent.params.length;
    pad(24); pad(24, false); sync();                     /* pad 1: ROLE off: every drum as written (TIGHT) */
    const dlns = since(at).split(";").filter((c) => c.startsWith("dln 15 ")).slice(-16);   /* (the last kit sent) */
    assert.ok(dlns.length === 16 && dlns.every((c) => c.endsWith(" 6")), "every lane TIGHT: " + dlns.join(";"));
    pad(24); pad(24, false); sync(80);                   /* back on (the whole kit again: let it drain) */
    at = sent.params.length;
    pad(25); pad(25, false); sync(20);                   /* pad 2: HUM on (no groove switch here: the Groove page) */
    assert.match(since(at), /hum 15 [1-9]/);
    assert.doesNotMatch(since(at), /grv /);
    pad(25); pad(25, false); sync(20);                   /* and off */
    assert.match(since(at), /hum 15 0/);
    cc(42, 127); cc(42, 0); sync();                      /* back (mode button 2) */
    /* recorded / captured pad hits land in their own lanes */
    const recStatus = (rn) => { dspStatus = `ver=54,ack=${lastSeq()},play=0,pos=-1,bpm=1200,rn=${rn}`; ticks(12); };
    dspRec = "n=0"; recStatus(5000);                      /* (the UI catches up with the event count) */
    const [a, b] = [(15 << 24) | (6 << 16) | ((2 + 12) << 8) | 4, (38 << 8) | 90];   /* drum 3 on step 7, a little late */
    dspRec = `n=5001,a${5000 % 16}=${a},b${5000 % 16}=${b}`;
    at = sent.params.length;
    recStatus(5001);
    assert.match(since(at), /dh 15 2 6 1 90 2 2 0 100 1 0/, "drum 3's lane: " + since(at));
    /* back: Type MEL (Notes), Output USB 16 */
    at = sent.params.length;
    settings();
    jog(1); click(); jog(-2); click();                   /* Type: MEL */
    jog(-1); click(); jog(19); click();                  /* Output: MOVE T1 -> USB 16 */
    settings(); sync();
    out = since(at);
    assert.match(out, /drum 15 0/);
    assert.match(out, /rout 15 1/);
    cc(50, 127); cc(50, 0); pad(1); pad(1, false); cc(50, 127); cc(50, 0); sync();   /* back to track 10 */
});

test("Session view: knobs EVOL+ / SHIZ+ / HUM+ / STUTTER rate; row 3 the song keyboard (held, Shift = lock); STUTTER's pad (under knob 4) held = every track repeats", () => {
    sync(40);
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();   /* Notes */
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* clear */
    [0, 2, 4, 5].forEach((p, k) => { pad(p); pad(p, false); step(k); step(k, false); });   /* a line to evolve */
    sync(20);
    cc(50, 127); sync();                                 /* Session view (a tap) */
    const since = (at) => sent.params.slice(at).map(([, v]) => v).join(";");
    let at = sent.params.length;
    for (let k = 0; k < 6; k++) cc(71, 1);               /* knob 1: EVOL+ */
    wait(200); sync(20);
    assert.match(since(at), /stp 9 /, "the tracks again, evolved");
    cc(119, 127); midi(0x90, 0, 127); midi(0x80, 0, 0); cc(119, 0); wait(200); sync(20);
    at = sent.params.length;
    pad(18); sync();                                     /* row 3, key 3: +2 while held */
    assert.match(since(at), /gtr 2/);
    pad(18, false); sync();
    assert.match(since(at), /gtr 0/);
    cc(49, 127); pad(20); pad(20, false); cc(49, 0); sync();   /* Shift + key 5: locked +4 */
    assert.match(since(at), /gtr 4/);
    cc(119, 127); pad(16); pad(16, false); cc(119, 0); sync();   /* Delete + a key: unlocked */
    assert.match(since(at).split(";").filter((c) => /^(\d+\|)?gtr /.test(c)).pop(), /gtr 0/);
    at = sent.params.length;
    midi(0x90, 68 + 27, 40); sync(40);                   /* STUTTER held (1/16), struck softly: as captured */
    assert.match(since(at), /rpt 9 6/, "every track stutters");
    assert.match(since(at), /rpv 100/, "the strike changes nothing");
    midi(0xA0, 68 + 27, 64); sync();                     /* then pressure: half */
    assert.match(since(at), /rpv 50/);
    midi(0x80, 68 + 27, 0); sync(40);
    assert.match(since(at), /rpt 9 0/, "let go: off");
    cc(50, 127); sync();                                 /* back to Note view */
});

after(() => {
    mkdirSync(new URL("../build/", import.meta.url), { recursive: true });
    const lines = sent.params.filter(([k]) => k === "cmd").map(([, v]) => v);
    writeFileSync(new URL("../build/ui_cmds.txt", import.meta.url), lines.join("\n") + "\n");
});


test("EVOL (Performance knob 5, was MUT): a live layer; Shift + knob 5 = DRIFT (keeps moving each pass); EVOL pad held + tap a step = lock it; back to 0 = as written", () => {
    sync(40);
    cc(50, 127); cc(50, 0); pad(13); pad(13, false); cc(50, 127); cc(50, 0); sync();   /* Session: track 6 */
    const plain = () => sent.params.map(([, v]) => v.replace(/^\d+\|/, "")).join(";").split(";");
    const lastStp = (i) => (plain().filter((c) => c.startsWith("stp 5 " + i + " ")).pop() || "").split(" ").slice(12).join(" ");
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
    for (let i = 0; i < 16; i++) { step(i); pad(12 + (i % 4)); pad(12 + (i % 4), false); step(i, false); }
    sync();
    const written = Array.from({ length: 16 }, (_, i) => lastStp(i));
    cc(40, 127); cc(40, 0); sync();                       /* Performance */
    pad(28); step(5); step(5, false); pad(28, false); sync();   /* hold the EVOL pad + tap step 6: locked */
    for (let k = 0; k < 20; k++) cc(75, 1);               /* EVOL 100: WILD */
    sync(400);
    const changed = () => Array.from({ length: 16 }, (_, i) => lastStp(i)).filter((x, i) => x !== written[i]).length;
    assert.ok(changed() >= 6, "most steps play something else: " + changed());
    assert.equal(lastStp(5), written[5], "the locked step never changes");
    let pul = 0;
    const play = (n) => { for (let k = 0; k < n; k++) { pul += 6; ack = lastSeq(); dspStatus = `ver=3,ack=${ack},play=1,pos=0,bpm=1200,pul=${pul}`; ticks(12); } };
    cc(49, 127); for (let k = 0; k < 20; k++) cc(75, 1); cc(49, 0); sync(100);   /* Shift + knob 5: DRIFT 100 */
    const before = Array.from({ length: 16 }, (_, i) => lastStp(i)).join("|");
    play(16 * 4); sync(200);
    assert.notEqual(Array.from({ length: 16 }, (_, i) => lastStp(i)).join("|"), before, "DRIFT: it kept moving");
    assert.equal(lastStp(5), written[5]);
    dspStatus = `ver=3,ack=${lastSeq()},play=0,pos=-1,bpm=1200`; sync();
    for (let k = 0; k < 20; k++) cc(75, 127);             /* EVOL back to 0 */
    sync(400);
    assert.equal(changed(), 0, "as written");
    cc(40, 127); cc(40, 0); sync();
});

test("FOLLOW: Keys & Scales Follow track sends its roots; Performance: pad 1 of the top row = Follow on / off, knobs 1-4 = HARM RNGE PHRS MODE; Session: hold a track's pad = its Performance knobs and top rows", () => {
    sync(40);
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const since = (at) => sent.params.slice(at).map(([, v]) => v.replace(/^\d+\|/, "")).join(";");
    cc(50, 127); cc(50, 0); pad(8); pad(8, false); cc(50, 127); cc(50, 0); sync();   /* Session: track 1 */
    let at = sent.params.length;
    cc(49, 127); step(8); step(8, false); cc(49, 0); sync();   /* Shift + Step 9: Keys & Scales */
    jog(3); click(); jog(1); click(); sync();             /* Follow track: T1 */
    cc(51, 127); cc(51, 0); sync();
    assert.match(since(at), /csrc 0/, "T1 is the Follow track: " + since(at));
    assert.match(since(at), /cdg 0 /, "its roots");
    at = sent.params.length;
    step(0); pad(15); pad(15, false); step(0, false); sync();   /* an F on its step 1 */
    assert.match(since(at), /cdg 0 3/, "IV: " + since(at));
    cc(50, 127); cc(50, 0); pad(9); pad(9, false); cc(50, 127); cc(50, 0); sync();   /* track 2 */
    cc(40, 127); cc(40, 0); sync();                       /* Performance */
    at = sent.params.length;
    pad(24); pad(24, false); sync();                       /* the FOLLOW pad: on */
    assert.match(since(at), /fol 1 1 0 0/);
    at = sent.params.length;
    cc(71, 1); cc(71, 1); cc(71, 1); cc(71, 1); sync();     /* knob 1: HARM +2 */
    assert.match(since(at), /fol 1 1 2 0/, "a 3rd above: " + since(at));
    sent.printed.length = 0; wait(50); ticks(3);
    assert.ok(sent.printed.includes("HARMONY") && sent.printed.includes("+2 STEPS"), "the screen shows HARM: " + sent.printed.join("|"));
    at = sent.params.length;
    cc(74, 1); cc(74, 1); cc(74, 1); cc(74, 1); sync();     /* knob 4: VOICE */
    assert.match(since(at), /fol 1 1 2 1/, "VOICE: " + since(at));
    at = sent.params.length;
    for (let k = 0; k < 12; k++) cc(72, 1);                /* knob 2: RNGE +-12 semitones (a detent each): 24 wide */
    for (let k = 0; k < 4; k++) cc(73, 1);                 /* knob 3: PHRS RISE */
    sync();
    assert.match(since(at), /fshp 1 24 \d+ 1/, "range and phrase: " + since(at));
    for (let k = 0; k < 12; k++) cc(72, 127);
    for (let k = 0; k < 4; k++) cc(73, 127);
    cc(118, 127); cc(118, 0); at = sent.params.length; cc(71, 1); sync();   /* CC mode + knob 1: a CC knob */
    assert.match(since(at), /^cc 1 |;cc 1 /, "CC mode: CC knobs: " + since(at));
    cc(118, 127); cc(118, 0); sync();
    cc(40, 127); cc(40, 0); sync();                       /* out of Performance */
    /* Session: hold track 2's pad: knob 1 is its HARM; the top row its switches */
    cc(50, 127); cc(50, 0); sync();
    at = sent.params.length;
    pad(9); cc(71, 127); cc(71, 127); pad(24); pad(24, false); pad(9, false); sync();
    assert.match(since(at), /fol 1 1 1 1/, "HARM down one, from Session: " + since(at));
    assert.match(since(at), /fol 1 0 /, "and its FOLLOW pad: off");
    at = sent.params.length;
    cc(71, 1); cc(71, 1); sync();                          /* no pad held: Session's knobs do nothing */
    assert.doesNotMatch(since(at), /fol /);
    pad(8); pad(24); pad(24, false); pad(8, false); sync();   /* the source itself can't follow */
    assert.doesNotMatch(since(at), /fol 0 /);
    cc(50, 127); cc(50, 0); sync();
    cc(49, 127); step(8); step(8, false); cc(49, 0); jog(3); click(); jog(-1); click(); cc(51, 127); cc(51, 0); sync();   /* Follow track off again */
});

test("rotate: Loop + Left / Right, every mode: Notes' loop steps (wrapping round), one undo per Loop hold", () => {
    sync(40);
    cc(50, 127); cc(50, 0); pad(14); pad(14, false); cc(50, 127); cc(50, 0); sync();   /* Session: track 7 */
    const since = (at) => sent.params.slice(at).map(([, v]) => v.replace(/^\d+\|/, "")).join(";");
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
    step(0); pad(12); pad(12, false); step(0, false); step(15); pad(13); pad(13, false); step(15, false); sync();
    let at = sent.params.length;
    cc(58, 127); cc(63, 127); cc(63, 0); cc(58, 0); sync();   /* hold Loop + Right */
    const out = since(at);
    assert.match(out, /stp 6 1 [^;]* 72(;|$)/, "step 1 -> 2: " + out);
    assert.match(out, /stp 6 0 [^;]* 74(;|$)/, "step 16 wraps to step 1");
    at = sent.params.length;
    cc(56, 127); cc(56, 0); sync();                       /* Undo: back */
    assert.match(since(at), /stp 6 0 [^;]* 72(;|$)/);
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("Chords, a held step: knobs 5-7 = that step's chord SIZE / INV / SPRD (rebuilt on its own root), 8 its strum", () => {
    sync(40);
    cc(50, 127); cc(50, 0); pad(15); pad(15, false); cc(50, 127); cc(50, 0); sync();   /* Session: track 8 */
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();   /* Shift + button 1: Chords */
    const since = (at) => sent.params.slice(at).map(([, v]) => v.replace(/^\d+\|/, "")).join(";");
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
    step(0); pad(8); pad(8, false); step(0, false); sync();   /* a chord on step 1 */
    let first = since(0).split(";").filter((c) => c.startsWith("stp 7 0 ")).pop().split(" ").slice(12).map(Number);
    if (first.length === 1) {                             /* it was in Chords already: toggled to Notes; back */
        cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
        cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
        step(0); pad(8); pad(8, false); step(0, false); sync();
        first = since(0).split(";").filter((c) => c.startsWith("stp 7 0 ")).pop().split(" ").slice(12).map(Number);
    }
    assert.equal(first.length, 3, "a triad: " + first);
    let at = sent.params.length;
    step(0); for (let k = 0; k < 4; k++) cc(75, 1); step(0, false); sync();   /* knob 5: a 7th */
    const sev = since(at).split(";").filter((c) => c.startsWith("stp 7 0 ")).pop().split(" ").slice(12).map(Number);
    assert.equal(sev.length, 4, "a 7th chord: " + sev);
    assert.equal(sev[0], first[0], "on the same root");
    at = sent.params.length;
    step(0); for (let k = 0; k < 4; k++) cc(76, 1); step(0, false); sync();   /* knob 6: 1st inversion */
    const inv = since(at).split(";").filter((c) => c.startsWith("stp 7 0 ")).pop().split(" ").slice(12).map(Number);
    assert.ok(!inv.includes(first[0]) && inv.includes(first[0] + 12), "the root went up an octave: " + inv);
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();   /* back to Notes */
});

test("Session view: a mode button goes to that page of the track (Performance or its mode), never changing its mode", () => {
    sync(40);
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();   /* Notes */
    const last = () => cmds().split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => /^pads /.test(c)).pop();
    cc(40, 127); cc(40, 0); sync();                           /* Performance */
    assert.equal(last(), "pads -1 0");
    cc(50, 127); cc(50, 0); sync();                           /* Session view */
    cc(42, 127); cc(42, 0); sync();                           /* Arp's button: back to the track's own page (Notes), not Performance, not Arp */
    assert.notEqual(last(), "pads -1 0", "the note page, pads play");
    cc(50, 127); cc(50, 0); sync();
    cc(40, 127); cc(40, 0); sync();                           /* button 4 from Session: Performance */
    assert.equal(last(), "pads -1 0");
    cc(43, 127); cc(43, 0); sync();                           /* leave Performance */
});

test("Session view, stopped: a track's pad sounds C3 on that track while held (to hear it); not with Delete / Copy / Mute", () => {
    sync(40);
    cc(50, 127); cc(50, 0); sync();                           /* Session view */
    let at = sent.params.length;
    pad(1, true, 90); sync(); pad(1, false); sync();          /* track 10 (lower row, 2nd) */
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /aud 9 60 \d+ 1/);
    assert.match(out, /aud 9 60 0 0/);
    at = sent.params.length;
    cc(119, 127); pad(1); pad(1, false); cc(119, 0); sync();
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /aud /, "Delete + pad: no sound");
    cc(50, 127); cc(50, 0); sync();                           /* back */
});

test("Performance: Delete held = DRY (LFO, FOLLOW, EVOL, SPICE, transpose off), let go = all back; never clears the track", () => {
    sync(40);
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();   /* Notes */
    step(0); step(0, false); sync();
    cc(40, 127); cc(40, 0); sync();                           /* Performance */
    const lastLfo = () => cmds().split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => c.startsWith("lfo 9 ")).pop();
    if (lastLfo().split(" ")[2] !== "1") { pad(30); pad(30, false); sync(); }   /* LFO on */
    assert.equal(lastLfo().split(" ")[2], "1");
    const at = sent.params.length;
    cc(119, 127); sync(); wait(1500); sync();                 /* hold Delete well past the clear time */
    assert.equal(lastLfo().split(" ")[2], "0", "DRY: the LFO off");
    const during = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.doesNotMatch(during, /stp 9 0 \d+ \d+ \d+ \d+ \d+ \d+ \d+ \d+ \d+$|stp 9 0 [^;]* 0 0$/, "");
    cc(119, 0); sync();
    assert.equal(lastLfo().split(" ")[2], "1", "let go: back on");
    assert.match(cmds().split(";").filter((c) => / stp 9 0 |\|stp 9 0 /.test(" " + c)).pop(), /stp 9 0 \d+ \d+ [-\d ]+ \d+$/, "step 1 still has its note");
    pad(30); pad(30, false); cc(43, 127); cc(43, 0); sync();  /* LFO off, leave Performance */
});

test("Euclid: Shift + pad adds that note to the current voice (again: takes it out), in the order added", () => {
    sync(40);
    toMode3("euc");
    const lastEv = () => cmds().split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => c.startsWith("ev 9 0 ")).pop().split(" ").slice(13).map(Number);
    pad(4); pad(4, false); sync();                            /* a plain pad: just that note */
    const first = lastEv();
    cc(49, 127); pad(0); pad(0, false); pad(2); pad(2, false); cc(49, 0); sync();
    const more = lastEv();
    assert.equal(more.length, first.length + 2, first.join() + " -> " + more.join());
    assert.deepEqual(more.slice(0, first.length), first, "kept in the order added");
    cc(49, 127); pad(0); pad(0, false); cc(49, 0); sync();   /* again: out */
    assert.equal(lastEv().length, first.length + 1);
    pad(4); pad(4, false); sync();                            /* a plain pad: one note again */
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();   /* back to Notes */
});

test("Euclid: a Key / Scale change resends its voices, snapped into the new scale (the played notes kept)", () => {
    sync(40);
    toMode3("euc");
    const ev = (k) => cmds().split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => c.startsWith("ev 9 " + k + " ")).pop();
    const before = ev(0);
    const at = sent.params.length;
    cc(49, 127); step(8); step(8, false); cc(49, 0); sync();   /* Keys & Scales */
    cc(14, 1); cc(3, 127); cc(3, 0); cc(14, 1); cc(3, 127); cc(3, 0); cc(51, 127); cc(51, 0); sync();   /* Scale: the next one */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /ev 9 0 /, "Euclid resent");
    cc(49, 127); step(8); step(8, false); cc(49, 0); sync();
    cc(14, 1); cc(3, 127); cc(3, 0); cc(14, 127); cc(3, 127); cc(3, 0); cc(51, 127); cc(51, 0); sync();   /* back */
    assert.equal(ev(0), before, "back to the scale: the same notes");
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
});

test("Track Type (second row of Track settings, under Output): MEL steps move into a new scale; DRUM on USB = a drum track, its notes become drums (each pitch a lane on that note), never moved by the scale; MEL brings the notes back", () => {
    sync(40);
    const stps = (from) => sent.params.slice(from).map(([, v]) => v).join(";").split(";").map((x) => x.replace(/^\d+\|/, "")).filter((c) => /^stp /.test(c));
    const scaleNext = (d) => {                                /* Keys & Scales: Scale one along */
        cc(49, 127); step(8); step(8, false); cc(49, 0); sync();
        cc(14, 1); cc(3, 127); cc(3, 0); cc(14, d); cc(3, 127); cc(3, 0); cc(51, 127); cc(51, 0); sync();
    };
    let at = sent.params.length;
    scaleNext(1);                                             /* Major -> Minor */
    const mel = stps(at);
    assert.ok(mel.length > 0, "MEL tracks' steps resent");
    scaleNext(127);                                           /* back */
    const typeRow = (v) => {                                  /* Track settings, its second row = Type */
        cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); sync();
        for (let k = 0; k < 40; k++) cc(14, 127);
        cc(14, 1);
        cc(3, 127); cc(3, 0); cc(14, v ? 1 : 127); cc(3, 127); cc(3, 0); cc(51, 127); cc(51, 0); sync();
    };
    at = sent.params.length;
    const before = stps(0).filter((c) => c.startsWith("stp 9 ")).length;
    typeRow(1); sync(80);                                     /* (the whole kit: let it drain) */
    let out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /drum 9 1 /, "Drum mode on: " + out.slice(0, 200));
    const lane0 = out.match(/dln 9 0 (\d+) /);
    assert.ok(lane0 && Number(lane0[1]) !== 36, "drum 1 plays the track's own (lowest) note, not 36: " + (lane0 && lane0[0]));
    assert.match(out, /dh 9 0 \d+ 1 /, "its steps are drum 1's hits");
    assert.match(out, /pmap 0 \d+/, "the pads: the drums' notes");
    assert.ok(out.includes("pmap 0 " + lane0[1] + " "), "pad 1 = drum 1's note");
    at = sent.params.length;
    scaleNext(1);
    assert.ok(!stps(at).some((c) => c.startsWith("stp 9 ")), "a drum track's steps stay put");
    scaleNext(127);
    at = sent.params.length;
    typeRow(0);
    out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /drum 9 0/, "MEL: Drum mode off");
    assert.ok(stps(at).filter((c) => c.startsWith("stp 9 ")).length > 0 && before > 0, "its notes are back");
});

test("Session view, stopped: a Move kit track's pad previews its first drum (it threw, closing seque)", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => { cc(3, 127); cc(3, 0); };
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    sync(40);
    cc(50, 127); cc(50, 0); pad(7); pad(7, false); cc(50, 127); cc(50, 0); sync();   /* track 16 */
    settings(); click(); jog(-30); click(); jog(1); click(); jog(2); click(); settings(); sync(40);   /* Output MOVE T1 + Type KIT */
    cc(50, 127); cc(50, 0); sync();
    const at = sent.params.length;
    pad(7); sync(); pad(7, false); sync();
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /aud 15 36 \d+ 1/);
    settings(); click(); jog(19); click(); settings(); sync(40);   /* Output back to USB 16 */
    cc(50, 127); cc(50, 0); sync();
});

test("Key (root) change: MEL tracks move by the interval (C -> D: every note up 2), and back again", () => {
    sync(40);
    const stps = (from) => {
        const m = new Map();
        sent.params.slice(from).map(([, v]) => v).join(";").split(";").map((x) => x.replace(/^\d+\|/, ""))
            .filter((c) => /^stp /.test(c)).forEach((c) => { const a = c.split(" ").map(Number); m.set(a[1] + "/" + a[2], a.slice(12)); });
        return m;
    };
    const keyBy = (d) => {                                    /* Keys & Scales: Key, d along */
        cc(49, 127); step(8); step(8, false); cc(49, 0); sync();
        cc(3, 127); cc(3, 0); cc(14, d > 0 ? d : 128 + d); cc(3, 127); cc(3, 0); cc(51, 127); cc(51, 0); sync();
    };
    let at = sent.params.length;
    keyBy(2);
    const up = stps(at);
    assert.ok(up.size > 0, "steps resent");
    at = sent.params.length;
    keyBy(-2);
    const back = stps(at);
    let n = 0;
    for (const [k, notes] of up) if (back.has(k) && notes.length) { n++; assert.deepEqual(notes, back.get(k).map((x) => x + 2), k); }
    assert.ok(n > 0);
});


test("several steps held: knobs and arrows edit them all (Move); a later empty step still sets the length", () => {
    sync(40);
    cc(50, 127); cc(50, 0); pad(15); pad(15, false); cc(50, 127); cc(50, 0); sync();   /* Session: track 8 */
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();                       /* clear it */
    const last = (s, at) => cmds().split(";").slice(at).map((x) => x.replace(/^\d+\|/, "")).filter((c) => c.startsWith("stp 7 " + s + " ")).pop();
    for (const s of [0, 2, 5]) { step(s); pad(8); pad(8, false); step(s, false); sync(); }
    const at = cmds().split(";").length;
    step(0); step(2); step(5);                                                    /* hold 1, then 3 and 6 */
    for (let k = 0; k < 3; k++) cc(71, 127);                                      /* VELO down */
    cc(63, 127); cc(63, 0);                                                       /* Right: nudge */
    step(5, false); step(2, false); step(0, false); sync();
    for (const s of [0, 2, 5]) {
        const a = last(s, at); assert.ok(a, "step " + (s + 1) + " sent");
        const f = a.split(" ").map(Number);
        assert.ok(f[3] < 100, "step " + (s + 1) + " softer: " + a);
        assert.equal(f[5], 1, "step " + (s + 1) + " nudged: " + a);
    }
    for (const s of [0, 2, 5]) assert.ok(last(s, 0).split(" ").length > 13, "still on: step " + (s + 1));   /* no toggles */
    const at3 = cmds().split(";").length;
    step(0); step(5); pad(10); pad(10, false); sync();                            /* hold 1 and 6 + a pad: both get it */
    const n0 = last(0, at3).split(" ").slice(12).join(), n5 = last(5, at3).split(" ").slice(12).join();
    assert.equal(n0, n5, "the same notes on both");
    cc(73, 127); cc(73, 127);                                                     /* knob 3 TUNE down a scale step */
    sent.printed.length = 0; sync(); wait(100); ticks(4);
    assert.ok(sent.printed.includes("MOVED -1"), "the notes now, MOVED -1 under them: " + sent.printed.join("|"));   /* (TUNE: 2 detents a step) */
    step(5, false); step(0, false); sync();
    const at2 = cmds().split(";").length;
    step(0); wait(200); step(8); step(8, false); step(0, false); sync();          /* a later empty step: the length */
    assert.ok(last(0, at2), "step 1's length set");
    assert.equal(last(8, at2), undefined, "step 9 not touched");
});

test("tapped Sample = CC mode outside Performance too (Notes, Session); Keys & Scales: a pad sets the key, the page stays open", () => {
    const icon = (i) => { const m = sent.internal.filter((p) => p[1] === 0xB0 && p[2] === 16 + i).pop(); return m ? m[3] : 0; };
    wait(1000); ticks(5);
    cc(50, 127); cc(50, 0); wait(600); ticks(5);         /* Session view */
    cc(118, 127); cc(118, 0); ticks(5);   /* CC mode */
    let at = sent.params.length;
    cc(71, 1); sync();                                   /* knob 1 = a CC, not EVOL+ */
    let out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /(^|;|\|)ccc? \d+ \d+/, out);
    cc(118, 127); cc(118, 0); ticks(5);   /* off */
    wait(500);
    cc(50, 127); cc(50, 0); wait(600); ticks(5);         /* back to the track */
    /* Keys & Scales: pad 2 (bottom row) = E; stays open */
    cc(49, 127); step(8); step(8, false); cc(49, 0); ticks(20);
    at = sent.params.length;
    pad(2); pad(2, false); sync();
    out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /scl 4 /, "the key is E");
    assert.equal(icon(8), 0x7c, "still open");
    at = sent.params.length;
    pad(9); pad(9, false); sync();                       /* the black row: pad 9 = D# */
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /scl 3 /);
    pad(8); pad(8, false); pad(0); pad(0, false); sync();   /* pad 8 = C#; pad 0 = back to C */
    assert.match(cmds(), /scl 0 /);
    cc(49, 127); step(8); step(8, false); cc(49, 0); ticks(20);   /* close */
    assert.equal(icon(8), 0);
});

test("double-tapped Shift is Move's (its Shift lock): seque's knobs don't change; Copy held = ALL, Copy + step still copies", () => {
    sync(40);
    wait(1000); ticks(5);
    let at = sent.params.length;
    cc(49, 127); cc(49, 0); cc(49, 127); cc(49, 0); ticks(5);
    cc(71, 1); sync();                                   /* knob 1: not a CC */
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /(^|;|\|)ccc? \d+ \d+/);
    cc(71, 127); sync();
});

test("USB drum track: Type KIT on an empty track lays out its device's drum map (named on screen); Shift + a drum pad > Note changes what it plays; Up / Down octaves; Type DRUM = one sound, chromatic from C3 (60), named by pitch; MEL back", () => {
    sync(40);
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => { cc(3, 127); cc(3, 0); };
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); sync(); };
    const since = (at) => sent.params.slice(at).map(([, v]) => v).join(";");
    cc(50, 127); cc(50, 0); pad(5); pad(5, false); cc(50, 127); cc(50, 0); sync();   /* Session: track 14 (empty), back */
    settings(); jog(2); click(); jog(-9); jog(2); click(); settings(); sync();          /* Device (row 3): SYNTH B (has drums) */
    let at = sent.params.length;
    settings(); jog(-20); jog(1); click(); jog(2); click(); settings(); sync(80);      /* Type (row 2): KIT */
    let out = since(at);
    const t = Number((out.match(/drum (\d+) 1 /) || [])[1]);
    assert.ok(t >= 0, "Drum mode on: " + out.slice(0, 160));
    assert.match(out, new RegExp("dln " + t + " 0 35 "), "drum 1 = the map's KICK (35)");
    assert.match(out, new RegExp("dln " + t + " 1 40 "), "drum 2 = SNARE (40)");
    assert.match(out, new RegExp("dln " + t + " 2 38 "), "drum 3: its own (38)");
    assert.match(out, /pmap 0 35 40 38 39 /, "the pads play them");
    wait(1600); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(50); ticks(5);
    assert.ok(sent.printed.includes("KICK"), "named: " + sent.printed.join("|"));
    at = sent.params.length;
    cc(49, 127); pad(1); pad(1, false); cc(49, 0); sync();      /* Shift + drum 2: its settings, Note first */
    click(); jog(-3); click(); cc(51, 127); cc(51, 0); sync();
    out = since(at);
    assert.match(out, new RegExp("dln " + t + " 1 37 "), "drum 2 now plays 37: " + out);
    assert.match(out, /pmap 0 35 37 38 /);
    at = sent.params.length;
    cc(55, 127); cc(55, 0); sync(40);                    /* Up: every drum an octave up */
    out = since(at);
    assert.match(out, new RegExp("dln " + t + " 0 47 "), "drum 1: 35 -> 47");
    assert.match(out, /pmap 0 47 49 50 51 /);
    at = sent.params.length;
    cc(54, 127); cc(54, 0); cc(54, 127); cc(54, 0); cc(54, 127); cc(54, 0); cc(54, 127); cc(54, 0); sync(80);   /* Down x4: 35 -> -13: stops at the lowest */
    out = since(at);
    assert.match(out, new RegExp("dln " + t + " 0 11 "), "down to 11, not below 0");
    assert.doesNotMatch(out, new RegExp("dln " + t + " 0 -1 "));
    cc(55, 127); cc(55, 0); cc(55, 127); cc(55, 0); sync(80);   /* back to 35 */
    at = sent.params.length;
    settings(); jog(-20); jog(1); click(); jog(-1); click(); settings(); sync(80);     /* Type: DRUM (one sound) */
    out = since(at);
    assert.match(out, new RegExp("dln " + t + " 0 60 "), "no hits: chromatic from 60");
    assert.match(out, new RegExp("dln " + t + " 15 75 "));
    assert.match(out, /pmap 0 60 61 62 63 /);
    assert.match(out, new RegExp("dln " + t + " 0 60( \\d+)+ 3(;|$)"), "every drum the track's ROLE (PERC)");
    wait(1600); sent.printed.length = 0; needsRedraw(); cc(49, 0); wait(50); ticks(5);
    assert.ok(sent.printed.includes("C#3"), "named by pitch (drum 2, selected): " + sent.printed.join("|"));
    at = sent.params.length;
    settings(); jog(-20); jog(1); click(); jog(-1); click(); settings(); sync(40);     /* Type: MEL */
    assert.match(since(at), new RegExp("drum " + t + " 0"));
    settings(); jog(2); click(); jog(-9); click(); settings(); sync();                 /* Device back to GENERIC */
});

test("Session view: the selected track muted blinks (its pad light grey / off) and so does the Mute button", () => {
    const padLed = (i) => { const m = sent.internal.filter((p) => p[1] === 0x90 && p[2] === 68 + i).pop(); return m && m[3]; };
    const muteLed = () => { const m = sent.internal.filter((p) => p[1] === 0xB0 && p[2] === 88).pop(); return m && m[3]; };
    sync(40);
    cc(50, 127); cc(50, 0); pad(2); pad(2, false); sync();   /* Session: track 3 selected */
    cc(88, 127); pad(2); pad(2, false); cc(88, 0); sync();   /* Mute + its pad */
    const seen = new Set(), mute = new Set();
    for (let k = 0; k < 6; k++) { wait(180); ticks(3); seen.add(padLed(2)); mute.add(muteLed()); }
    assert.ok(seen.has(118) && seen.has(0), "blinks: " + [...seen]);
    assert.ok(mute.size === 2, "Mute button blinks: " + [...mute]);
    cc(88, 127); pad(2); pad(2, false); cc(88, 0); sync();   /* unmuted: steady */
    wait(180); ticks(3); const a = padLed(2); wait(180); ticks(3);
    assert.equal(padLed(2), a);
    assert.notEqual(a, 0);
    cc(50, 127); cc(50, 0); sync();
});

test("Capture on a latched Arp: the latched notes arpeggiated across the whole loop become the Notes sequence", () => {
    sync(40);
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* clear */
    goMode("arp"); sync();     /* Arp */
    cc(42, 127); cc(42, 0); sync();     /* latch */
    pad(7); pad(7, false); step(1); step(1, false); sync();    /* a step of another note: ignored while latched */
    const other = Number((sent.params.map(([, v]) => v).join(";").match(/stp \d+ 1 (?:-?\d+ ){9}(\d+)(?![^]*stp \d+ 1 )/) || [])[1]);
    assert.ok(other > 0);
    pad(0); pad(2); pad(0, false); pad(2, false); sync();      /* a two-note chord, latched */
    const at = sent.params.length;
    cc(52, 127); cc(52, 0); sync(80);                    /* Capture */
    const out = sent.params.slice(at).map(([, v]) => v.replace(/^\d+\|/, "")).join(";");
    const t = Number((out.match(/arp (\d+) 0 /) || [])[1]);
    assert.ok(t >= 0, "to Notes");
    const filled = new Set([...out.matchAll(new RegExp("stp " + t + " (\\d+) \\d+ \\d+ -?\\d+ \\d+ \\d+ \\d+ -?\\d+ \\d+ \\d+ \\d+", "g"))].map((m) => Number(m[1])));
    assert.doesNotMatch(out, new RegExp("stp " + t + " \\d+ (?:-?\\d+ ){9}(?:\\d+ )*" + other + "( |;|$)"), "not the step's note");
    assert.equal(filled.size, 16, "every step of the 16-step loop: " + [...filled]);
    cc(56, 127); cc(56, 0); sync();                      /* undo */
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); sync();
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("steps pressed together each toggle (on, then off again); held first then a later empty step = the held step's length, as before", () => {
    const since = (at) => sent.params.slice(at).map(([, v]) => v.replace(/^\d+\|/, "")).join(";");
    sync(40);
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* clear */
    pad(0); pad(0, false);                               /* the chord a tap enters */
    let at = sent.params.length;
    step(0); step(1); step(2); step(1, false); step(0, false); step(2, false); sync();
    let out = since(at);
    const t = Number((out.match(/stp (\d+) 0 /) || [])[1]);
    assert.ok(t >= 0, "step 1 on: " + out);
    for (const s of [1, 2]) assert.match(out, new RegExp("stp " + t + " " + s + " \\d+ [^;]* \\d+(;|$)"), "step " + (s + 1) + " on too: " + out);
    at = sent.params.length;
    step(1); step(2); step(2, false); step(1, false); sync();   /* together again: off */
    out = since(at);
    for (const s of [1, 2]) assert.match(out, new RegExp("stp " + t + " " + s + " \\d+ \\d+ -?\\d+ \\d+ \\d+ \\d+ -?\\d+ \\d+ \\d+(;|$)"), "step " + (s + 1) + " off: " + out);
    at = sent.params.length;
    step(0); wait(300); step(3); step(3, false); step(0, false); sync();   /* hold step 1, then step 4: its length */
    out = since(at);
    assert.doesNotMatch(out, new RegExp("stp " + t + " 3 \\d+ [^;]* \\d+ \\d+ \\d+ \\d+(;|$)"), "step 4 stays empty");
    assert.match(out, new RegExp("stp " + t + " 0 \\d+ (\\d+) "));
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("pass capture (Shift + Record): the last pass heard becomes plain Notes steps, its CC knob moves the knob's lane; nothing live left; one undo; Delete + touch clears the lane", () => {
    const since = (at) => sent.params.slice(at).map(([, v]) => v.replace(/^\d+\|/, "")).join(";");
    const status = (psn) => { dspStatus = `ver=91,ack=${lastSeq()},play=1,pos=0,pul=0,bpm=1200,cin=0,rn=0,psn=${psn}`; ticks(12); };
    sync(40);
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* clear */
    status(0);
    let at = sent.params.length;
    cc(49, 127); cc(86, 127); cc(86, 0); cc(49, 0); status(0);   /* Shift + Record */
    const t = Number((since(at).match(/psnap (\d+)/) || [])[1]);
    assert.ok(t >= 0, "asks for the pass: " + since(at));
    dspPass = `id=1,t=${t},ok=1,pl=2304,pps=6,n=3,c=1,f=0,d=0_144_62_100.0_144_65_100.${3 * 144 + 36}_72_69_90.144_73_-1_20,k=4`;
    at = sent.params.length;
    status(1); sync(80);
    let out = since(at);
    assert.match(out, new RegExp("stp " + t + " 0 [^;]* 62 65(;|$)"), "a chord on step 1: " + out);
    assert.match(out, new RegExp("stp " + t + " 3 90 1 6 [^;]*69(;|$)"), "step 4, its nudge");
    assert.match(out, new RegExp("mot " + t + " 2 0 -32768 20 "), "CC 73 (knob 3): 20 on step 2");
    at = sent.params.length;
    cc(56, 127); cc(56, 0); sync(80);                    /* undo */
    out = since(at);
    assert.match(out, new RegExp("mclr " + t + " -1"), "the lane gone: " + out);
    assert.doesNotMatch(out, new RegExp("stp " + t + " 0 [^;]* 62 65(;|$)"));
    cc(49, 127); cc(56, 127); cc(56, 0); cc(49, 0); sync(80);   /* redo (Shift + Undo) */
    cc(40, 127); cc(40, 0); cc(118, 127); cc(118, 0); sync(40);   /* Performance, CC mode (Sample): Delete + touch knob 3 */
    at = sent.params.length;
    cc(119, 127); midi(0x90, 2, 127); midi(0x80, 2, 0); cc(119, 0); sync();
    assert.match(since(at), new RegExp("mclr " + t + " 2"), "lane cleared: " + since(at));
    cc(118, 127); cc(118, 0); cc(40, 127); cc(40, 0); sync();
    dspPass = "";
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("screen reader: where you are, the knob turned (name, value with units), a toast, said as they change", () => {
    sync(40);
    const spoken = globalThis.__spoken || [];
    let at = spoken.length;
    goMode("arp"); wait(200); sync();   /* Arp */
    let said = spoken.slice(at).join(" | ");
    assert.match(said, /Track \d+, arp/, "the mode: " + said);
    at = spoken.length;
    midi(0x90, 3, 127); cc(74, 1); wait(200); ticks(3); midi(0x80, 3, 0); wait(200); sync();   /* knob 4 touched and turned */
    said = spoken.slice(at).join(" | ");
    assert.match(said, /\w+, [^|]*(sixteenth|eighth|quarter|half|bar|\d)/i, "the knob and its value: " + said);
    cc(49, 127); cc(43, 127); cc(43, 0); cc(49, 0); wait(200); sync();   /* Notes again */
});

test("MOONO: Shift + Sample on a MOONO track = Moono's own screen and knobs; Sample comes back", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    settings(); click(); jog(30); jog(-1); click(); settings();   /* Output: MOONO */
    const at0 = sent.params.length;
    sync();
    const tr = /rout (\d+) 4/.exec(sent.params.slice(at0 - 40).map(([, v]) => v).join(";"));
    assert.ok(tr, "routed to MOONO");
    const t = tr[1];
    const at = sent.params.length;
    cc(118, 127); cc(118, 0);                            /* Sample */
    sent.printed.length = 0; ticks(3); wait(300); ticks(3);
    const shown = sent.printed.join(" ");
    assert.match(shown, /CUT/, "Moono's PLAY page: " + shown);
    {                                                    /* Shift + Volume: the tempo takes the screen, then it's back (user 2026-12-18) */
        cc(49, 127); cc(79, 1); sent.printed.length = 0; wait(100); ticks(3);
        assert.ok(sent.printed.includes("TEMPO") && !sent.printed.some((x) => /^CUT/.test(x)), sent.printed.join("|"));
        cc(79, 127); cc(49, 0); wait(850); sent.printed.length = 0; ticks(3); wait(300); ticks(6);   /* (12 in all: see above) */
           
        assert.ok(!sent.printed.includes("TEMPO") && sent.printed.some((x) => /^CUT/.test(x)), "back: " + sent.printed.join("|"));
    }
    midi(0x90, 6, 127); cc(77, 3); midi(0x80, 6, 0);     /* knob 7 = CUT */
    const mine = sent.params.slice(at).filter(([k]) => k.startsWith("mno:")).map(([k]) => k);
    assert.deepEqual(mine, ["mno:" + t + ":cutoff"], "the turn went to the track's Moono");
    assert.ok(!sent.params.slice(at).some(([k, v]) => k === "cmd" && new RegExp("(^|;|\\|)cc " + t + " ").test(v)), "not a seque CC knob");
    jog(1); ticks(1);                                    /* jog: Moono's ENV page */
    cc(118, 127); cc(118, 0);                            /* Sample: out, and in again */
    cc(118, 127); cc(118, 0);
    sent.printed.length = 0; ticks(3); wait(300); ticks(3);
    assert.match(sent.printed.join(" "), /aATK/, "back on the page it was left on: " + sent.printed.join(" "));
    jog(-1); ticks(1);                                   /* PLAY again (the next tests start there) */
    cc(118, 127); cc(118, 0);                            /* Sample: back */
    sent.printed.length = 0; needsRedraw(); cc(49, 0); ticks(3);
    assert.doesNotMatch(sent.printed.join(" "), /^CUT /, "seque's screen again");
    cc(71, 3);                                           /* knob 1 is seque's again */
    const after = sent.params.length;
    cc(71, 3); sync();
    assert.ok(!sent.params.slice(after).some(([k]) => k.startsWith("mno:")), "no more Moono keys");
    settings(); click(); jog(-7); click(); settings(); sync();   /* back to USB 10 */
    assert.match(cmds(), new RegExp("rout " + t + " 1($|;)"));
});

test("CC knobs into their lanes: CC mode + a step held sets that step's value; recording writes each step the playhead reaches (Move)", () => {
    const motOf = (from) => sent.params.slice(from).map(([, v]) => v).join(";").split(";").map((c) => c.replace(/^\d+\|/, "")).filter((c) => c.startsWith("mot "));
    cc(118, 127); cc(118, 0);                            /* Sample: CC mode */
    wait(2000); ticks(3);
    let at = sent.params.length;
    step(2); step(2, false); wait(50);                   /* a note on step 3 */
    step(2);                                             /* hold it */
    midi(0x90, 1, 127); cc(72, 5); midi(0x80, 1, 0);     /* knob 2: +5 on it */
    step(2, false);
    sync();
    let mots = motOf(at);
    assert.ok(mots.length, "lane sent");
    const m = /^mot (\d+) 1 0 (.*)$/.exec(mots[mots.length - 1]);
    assert.ok(m, "knob 2's lane, steps 1-16: " + mots.join(" | "));
    const t = m[1], vals = m[2].split(" ").map(Number);
    assert.ok(vals[2] > -32768 && vals[0] === -32768 && vals[3] === -32768, "only step 3 set: " + vals.join(","));
    /* Delete + touch, the step held: gone */
    at = sent.params.length;
    step(2); cc(119, 127); midi(0x90, 1, 127); midi(0x80, 1, 0); cc(119, 0); step(2, false); sync();
    assert.ok(!motOf(at).some((c) => c.startsWith("mot " + t + " 1 ")), "cleared: no lane 2 any more");
    /* recording, playing: knob 1 held across steps 6 and 7 writes both */
    let pul = 30;
    const playing = (n = 12) => { for (let k = 0; k < n; k++) { dspStatus = `ver=23,ack=${lastSeq()},play=1,pos=0,pul=${pul},bpm=1200,cin=0`; globalThis.tick(); } };
    playing();
    cc(86, 127); cc(86, 0); playing();                   /* Record, playing: punch in */
    at = sent.params.length;
    midi(0x90, 0, 127); cc(71, 4); playing(3);
    pul = 36; playing(3); wait(100); playing(3);
    midi(0x80, 0, 0);
    playing();
    mots = motOf(at).filter((c) => c.startsWith("mot " + t + " 0 0 "));
    assert.ok(mots.length, "knob 1's lane recorded");
    const v = mots[mots.length - 1].split(" ").slice(4).map(Number);
    assert.ok(v[5] > -32768 && v[6] > -32768 && v[4] === -32768 && v[7] === -32768, "steps 6 and 7: " + v.join(","));
    cc(86, 127); cc(86, 0);                              /* punch out */
    dspStatus = `ver=23,ack=${lastSeq()},play=0,pos=-1,pul=-1,bpm=1200,cin=0`; ticks(6);
    cc(56, 127); cc(56, 0); sync();                      /* undo: the recorded lane goes */
    cc(118, 127); cc(118, 0); wait(2000); ticks(3);      /* CC mode off */
});

/* the DSP's Moono automation for a track, from every "mnl:" message sent it: { key: [value | null per point] } */
function mnlLanes(msgs) {
    let lanes = {};
    for (const m of msgs) {
        if (m === "all -") { lanes = {}; continue; }
        const [slot, key, first, ...vals] = m.split(" ");
        if (key === "-") { delete lanes[slot]; continue; }
        if (!lanes[slot] || lanes[slot].key !== key) lanes[slot] = { key, v: new Array(768).fill(null) };
        vals.forEach((x, k) => { lanes[slot].v[Number(first) + k] = x === "x" ? null : Number(x); });
    }
    const out = {};
    for (const l of Object.values(lanes)) out[l.key] = l.v;
    return out;
}
const stepPts = (lane, s) => (lane ? lane.slice(s * 6, s * 6 + 6) : [null]);
const hasStep = (lane, s) => stepPts(lane, s).some((x) => x !== null);

test("MOONO: on a MOONO track Sample = Moono; a held step + a Moono knob = that step's value; recording writes the steps", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    const at0 = sent.params.length;
    settings(); click(); jog(30); jog(-1); click(); settings();   /* Output: MOONO */
    sync();
    const t = /rout (\d+) 4/.exec(sent.params.slice(at0).map(([, v]) => v).join(";"))[1];
    const locks = (from) => sent.params.slice(from).filter(([k]) => k === "mnl:" + t).map(([, v]) => v);
    cc(118, 127); cc(118, 0);                            /* Sample (no Shift): Moono */
    sent.printed.length = 0; ticks(3); wait(300); ticks(3);
    assert.match(sent.printed.join(" "), /CUT/, "Moono's screen");
    let at = sent.params.length;
    step(4);                                             /* hold step 5 (empty) */
    midi(0x90, 6, 127); cc(77, 3); midi(0x80, 6, 0);     /* CUT */
    step(4, false); ticks(3);
    assert.ok(!sent.params.slice(at).some(([k]) => k === "mno:" + t + ":cutoff"), "the knob's own value untouched");
    const L = mnlLanes(locks(0)).cutoff;
    assert.ok(L, "step values sent: " + locks(at).join(" | "));
    assert.ok(hasStep(L, 4) && !hasStep(L, 3) && !hasStep(L, 5), "only step 5");
    assert.ok(stepPts(L, 4).every((x) => Math.abs(x - 0.065) < 0.002), "all of it: 0.5 on the panel + 3 detents = 0.065 (" + stepPts(L, 4) + ")");
    assert.ok(!/(^|;|\|)stp \d+ 4 /.test(sent.params.slice(at).map(([, v]) => v).join(";")), "the step was not toggled");
    /* Delete + touch, the step held: its value gone */
    at = sent.params.length;
    step(4); cc(119, 127); midi(0x90, 6, 127); midi(0x80, 6, 0); cc(119, 0); step(4, false); ticks(3);
    assert.deepEqual(locks(at), ["all -"], "cleared");
    /* recording, playing: CUT held over steps 6 and 7 */
    let pul = 30;
    const playing = (n = 12) => { for (let k = 0; k < n; k++) { dspStatus = `ver=23,ack=${lastSeq()},play=1,pos=0,pul=${pul},bpm=1200,cin=0`; globalThis.tick(); } };
    playing();
    cc(86, 127); cc(86, 0); playing();
    at = sent.params.length;
    midi(0x90, 6, 127); cc(77, 2); playing(3);
    pul = 36; playing(3); wait(100); playing(3);
    midi(0x80, 6, 0); playing(3);
    const R = mnlLanes(locks(0)).cutoff;
    assert.ok(R, "recorded: " + locks(at).join(" | "));
    assert.ok(R[30] !== null && R[36] !== null && R[29] === null && R[37] === null, "from step 6's start to the playhead in step 7: " + R.slice(28, 39).join(","));
    assert.ok(R.slice(30, 37).every((x) => x !== null), "every point passed");
    assert.ok(sent.params.slice(at).some(([k]) => k === "mno:" + t + ":cutoff"), "and the knob itself moved");
    cc(86, 127); cc(86, 0);
    dspStatus = `ver=23,ack=${lastSeq()},play=0,pos=-1,pul=-1,bpm=1200,cin=0`; ticks(6);
    cc(118, 127); cc(118, 0); ticks(3);                  /* Sample: back */
    settings(); click(); jog(-7); click(); settings(); sync();   /* back to USB 10 */
});

test("CC mode left on from a USB track never reaches a MOONO track: no CC knobs there, Sample in and out of Moono", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    cc(118, 127); cc(118, 0); sync();                    /* USB track: CC mode on */
    const at0 = sent.params.length;
    settings(); click(); jog(30); jog(-1); click(); settings(); sync();   /* this track: MOONO */
    const t = /rout (\d+) 4/.exec(sent.params.slice(at0).map(([, v]) => v).join(";"))[1];
    const sampleLed = () => sent.internal.filter((p) => p[1] === 0xB0 && p[2] === 118).map((p) => p[3]).pop();
    assert.notEqual(sampleLed(), 10, "Sample isn't CC green on a MOONO track");
    let at = sent.params.length;
    for (const k of [71, 72, 73, 74, 75, 76, 77, 78]) cc(k, 1);
    sync();
    assert.ok(!new RegExp("(^|;|\\|)(cc|ccc) " + t + " ").test(sent.params.slice(at).map(([, v]) => v).join(";")), "no CC sent from its knobs");
    cc(118, 127); cc(118, 0); ticks(3);                  /* Sample: Moono */
    at = sent.params.length;
    cc(77, 2); ticks(2);
    assert.ok(sent.params.slice(at).some(([k]) => k === "mno:" + t + ":cutoff"), "Moono's knobs");
    cc(118, 127); cc(118, 0); ticks(3);                  /* Sample: back */
    at = sent.params.length;
    cc(71, 2); ticks(2);
    assert.ok(!sent.params.slice(at).some(([k]) => k.startsWith("mno:")), "seque's knobs again");
    settings(); click(); jog(-7); click(); settings(); sync();   /* back to USB 10 */
    cc(118, 127); cc(118, 0); sync();                    /* CC mode off */
});

test("MOONO: an automated Moono control is underlined, its knob blinks; Delete + touch erases its automation (undo brings it back)", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    const at0 = sent.params.length;
    settings(); click(); jog(30); jog(-1); click(); settings(); sync();
    const t = /rout (\d+) 4/.exec(sent.params.slice(at0).map(([, v]) => v).join(";"))[1];
    const locks = (from) => sent.params.slice(from).filter(([k]) => k === "mnl:" + t).map(([, v]) => v);
    cc(118, 127); cc(118, 0); ticks(3);                  /* Moono */
    step(2); midi(0x90, 6, 127); cc(77, 3); midi(0x80, 6, 0); step(2, false); ticks(3);   /* CUT on step 3 */
    const lit = () => sent.internal.filter((p) => p[1] === 0xB0 && p[2] === 77).map((p) => p[3]);
    const seen = new Set();
    for (let k = 0; k < 8; k++) { wait(160); ticks(4); lit().slice(-1).forEach((c) => seen.add(c)); }
    assert.ok(seen.size >= 2, "CUT's light blinks: " + [...seen]);
    let at = sent.params.length;
    cc(119, 127); midi(0x90, 6, 127); midi(0x80, 6, 0); cc(119, 0); ticks(3);   /* Delete + touch CUT */
    assert.deepEqual(locks(at), ["all -"], "its automation gone");
    assert.ok(!sent.params.slice(at).some(([k]) => k === "mno:" + t + ":cutoff"), "the knob itself kept");
    at = sent.params.length;
    cc(56, 127); cc(56, 0); ticks(3);                     /* Undo */
    assert.ok(hasStep(mnlLanes(locks(0)).cutoff, 2), "back: " + locks(at).join(" | "));
    cc(118, 127); cc(118, 0); ticks(3);
    settings(); click(); jog(-7); click(); settings(); sync();
});

test("an old CC lane on a track made MOONO becomes its Moono automation (by Moono's CC map), the lane cleared", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    const get = globalThis.host_module_get_param;
    globalThis.host_module_get_param = (k) => (/^mno:\d+:cc:\d+:\d+$/.test(k) ? "cutoff 0.67717" : get(k));
    step(15); step(15, false); sync();                   /* a note on step 16 */
    cc(118, 127); cc(118, 0); sync();                    /* CC mode */
    step(15); cc(71, 5); step(15, false); sync();         /* CC knob 1 on step 16 */
    cc(118, 127); cc(118, 0); sync();
    const at0 = sent.params.length;
    settings(); click(); jog(30); jog(-1); click(); settings(); sync(); ticks(3);   /* MOONO */
    const out = sent.params.slice(at0);
    const t = /rout (\d+) 4/.exec(out.map(([, v]) => v).join(";"))[1];
    const L = mnlLanes(sent.params.filter(([k]) => k === "mnl:" + t).map(([, v]) => v)).cutoff;
    assert.ok(L, "automation sent: " + out.filter(([k]) => k.startsWith("mnl")).map(([, v]) => v).join(" | "));
    assert.deepEqual(stepPts(L, 15), new Array(6).fill(0.67717)); assert.ok(!hasStep(L, 14));
    assert.match(out.map(([, v]) => v).join(";"), new RegExp("mclr " + t + " 0"), "the CC lane cleared");
    globalThis.host_module_get_param = get;
    settings(); click(); jog(-7); click(); settings(); sync();
    step(15); step(15, false); sync();
});

test("hold a step + press a later filled step: its length reaches through it (a tie into its note); both stay", () => {
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* clear */
    pad(0); pad(0, false); step(2); step(2, false); step(3); step(3, false); sync();   /* steps 3 and 4 */
    const at = sent.params.length;
    sent.printed.length = 0;
    step(2); wait(200); step(3); sync(); step(3, false); step(2, false); sync();   /* hold 3, then press 4 */
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, /stp \d+ 2 \d+ 4 /, "length 2 x 1/16 = 4/32: " + out);
    assert.doesNotMatch(out, /stp \d+ 3 \d+ \d+ -?\d+ \d+ \d+ \d+ -?\d+ \d+ \d+(;|$)/, "step 4 not toggled off");
    cc(56, 127); cc(56, 0); sync();
});

test("MOONO: a step held on Moono's screen shows its values (STEP n on top, values for the names); let go, the names", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    settings(); click(); jog(30); jog(-1); click(); settings(); sync();
    cc(118, 127); cc(118, 0); ticks(3); wait(300); ticks(3);   /* Moono */
    const screen = () => { sent.printed.length = 0; wait(300); ticks(4); return sent.printed.join("|"); };
    assert.match(screen(), /CUT/, "names");
    step(4); ticks(3);
    const held = screen();
    assert.match(held, /STEP 5/, "the step on top: " + held);
    assert.doesNotMatch(held, /\bCUT\b/, "values, not names: " + held);
    step(4, false); ticks(3);
    assert.match(screen(), /CUT/, "names again");
    cc(118, 127); cc(118, 0); ticks(3);
    settings(); click(); jog(-7); click(); settings(); sync();
});

test("a MOONO track: clearing the sequence (Delete held) and Delete + step take its Moono automation too; one undo brings both back", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    const at0 = sent.params.length;
    settings(); click(); jog(30); jog(-1); click(); settings(); sync();
    const t = /rout (\d+) 4/.exec(sent.params.slice(at0).map(([, v]) => v).join(";"))[1];
    const locks = (from) => sent.params.slice(from).filter(([k]) => k === "mnl:" + t).map(([, v]) => v);
    pad(0); pad(0, false); step(2); step(2, false); step(5); step(5, false); sync();   /* notes on 3 and 6 */
    cc(118, 127); cc(118, 0); ticks(3);                  /* Moono: CUT on steps 3 and 6 */
    for (const s of [2, 5]) { step(s); midi(0x90, 6, 127); cc(77, 3); midi(0x80, 6, 0); step(s, false); ticks(3); }
    cc(118, 127); cc(118, 0); ticks(3);
    let at = sent.params.length;
    cc(119, 127); step(2); step(2, false); cc(119, 0); sync();   /* Delete + step 3 */
    let L = mnlLanes(locks(0)).cutoff;
    assert.ok(L, "sent: " + locks(at).join(" | "));
    assert.ok(!hasStep(L, 2), "step 3's value gone");
    assert.ok(hasStep(L, 5), "step 6's kept");
    at = sent.params.length;
    cc(56, 127); cc(56, 0); sync();                      /* undo: back */
    assert.ok(hasStep(mnlLanes(locks(0)).cutoff, 2), "undo: step 3's value back");
    at = sent.params.length;
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* Delete held: the sequence */
    assert.deepEqual(locks(at), ["all -"], "all of it gone");
    at = sent.params.length;
    cc(56, 127); cc(56, 0); sync();
    assert.ok(hasStep(mnlLanes(locks(0)).cutoff, 5), "undo: the automation back");
    assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), new RegExp("stp " + t + " 5 \\d+ \\d+ -?\\d+ \\d+ \\d+ \\d+ -?\\d+ \\d+ \\d+ \\d"), "and the notes");
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
    settings(); click(); jog(-7); click(); settings(); sync();
});

test("MOONO: the jog click on its track opens its presets; loaded or Back = the track's view again; in Performance still the mod wheel (user 2026-12-19)", () => {
    const click = () => { cc(3, 127); cc(3, 0); };
    const jog = (d) => cc(14, d < 0 ? 128 + d : d);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    settings(); click(); jog(30); jog(-1); click(); settings(); sync();   /* Output MOONO */
    const screen = () => { sent.printed.length = 0; wait(300); ticks(4); return sent.printed.join("|"); };
    const get = globalThis.host_module_get_param;
    globalThis.host_module_get_param = (k) => /:preset_count$/.test(k) ? "2" : /:preset_names$/.test(k) ? "FIRST ONE|SECOND ONE" : /:preset$/.test(k) ? "0" : get(k);
    try {
        const before = screen();
        assert.doesNotMatch(before, /SECOND ONE|CUT/, "the track's view: " + before);
        click();
        { const x = screen(); assert.match(x, /SECOND ONE/, "the presets: " + x); }
        cc(51, 127); cc(51, 0);
        assert.doesNotMatch(screen(), /SECOND ONE|CUT/, "Back: the track's view, not Moono's pages");
        click(); cc(14, 1);
        let at = sent.params.length;
        click();
        assert.ok(sent.params.slice(at).some(([k, v]) => /^mno:\d+:preset$/.test(k) && v === "1"), "loaded");
        assert.doesNotMatch(screen(), /SECOND ONE\||CUT/, "and back on the track's view");
        click(); cc(14, 125); click(); cc(51, 127); cc(51, 0);   /* Settings; Back: the list still */
        assert.match(screen(), /SECOND ONE/);
        cc(51, 127); cc(51, 0);
        cc(40, 127); cc(40, 0); at = sent.params.length; click(); sync();   /* Performance */
        assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /cc \d+ 1 0/, "the mod wheel to 0");
        assert.doesNotMatch(screen(), /SECOND ONE/);
        cc(43, 127); cc(43, 0); sync();
        cc(118, 127); cc(118, 0); ticks(3); click(); cc(51, 127); cc(51, 0);   /* from Moono's own screen: Back stays on it */
        assert.match(screen(), /CUT/);
        cc(118, 127); cc(118, 0); ticks(3);
        settings(); click(); jog(-7); click(); settings(); sync();
    } finally { globalThis.host_module_get_param = get; }
});

test("MOONO: recording, a touched Moono knob (even still) writes over what was there, a step's own value too", () => {
    {   /* from a status read (every 4 ticks), whatever ran before: the points it records depend on it */
        const get = globalThis.host_module_get_param; let read = false;
        globalThis.host_module_get_param = (k) => { if (k === "status") read = true; return get(k); };
        while (!read) globalThis.tick();
        globalThis.host_module_get_param = get;
        ticks(0);
    }
    cc(50, 127); cc(50, 0); cc(119, 127); pad(1); wait(700); ticks(2); pad(1, false); cc(119, 0); cc(50, 127); cc(50, 0); sync();   /* a clean track (Delete + its Session pad held) */
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    const at0 = sent.params.length;
    settings(); click(); jog(30); jog(-1); click(); settings(); sync();
    const t = /rout (\d+) 4/.exec(sent.params.slice(at0).map(([, v]) => v).join(";"))[1];
    const lanes = () => mnlLanes(sent.params.filter(([k]) => k === "mnl:" + t).map(([, v]) => v));
    cc(118, 127); cc(118, 0); ticks(3);                  /* Moono */
    step(5); ticks(2); midi(0x90, 6, 127); cc(77, 5); midi(0x80, 6, 0); ticks(2); step(5, false); ticks(3);   /* step 6: its own CUT */
    const own = stepPts(lanes().cutoff, 5)[0];
    assert.ok(own > 0.06, "step 6's value: " + own);
    let pul = 30;
    const playing = (n = 12) => { for (let k = 0; k < n; k++) { dspStatus = `ver=23,ack=${lastSeq()},play=1,pos=0,pul=${pul},bpm=1200,cin=0`; globalThis.tick(); } };
    playing(); cc(86, 127); cc(86, 0); playing();
    midi(0x90, 6, 127); playing(3);                      /* touched, not turned */
    for (pul = 31; pul <= 35; pul++) playing(2);
    midi(0x80, 6, 0); playing(3);
    const L = lanes().cutoff;
    assert.ok(stepPts(L, 5).every((x) => x !== null && Math.abs(x - own) > 0.005), "step 6 written over with the knob's own: " + stepPts(L, 5));
    cc(86, 127); cc(86, 0);
    dspStatus = `ver=23,ack=${lastSeq()},play=0,pos=-1,pul=-1,bpm=1200,cin=0`; ticks(6);
    cc(119, 127); midi(0x90, 6, 127); midi(0x80, 6, 0); cc(119, 0); ticks(3);   /* Delete + touch: its automation gone */
    assert.equal(lanes().cutoff, undefined);
    cc(118, 127); cc(118, 0); ticks(3);
    settings(); click(); jog(-7); click(); settings(); sync();
});

test("MOONO: a Moono macro knob is sequenced like a control (its knob's value, panel units, lane macroN_v)", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    const at0 = sent.params.length;
    settings(); click(); jog(30); jog(-1); click(); settings(); sync();
    const t = /rout (\d+) 4/.exec(sent.params.slice(at0).map(([, v]) => v).join(";"))[1];
    const lanes = () => mnlLanes(sent.params.filter(([k]) => k === "mnl:" + t).map(([, v]) => v));
    const get = globalThis.host_module_get_param;
    globalThis.host_module_get_param = (k) => (k === "mno:" + t + ":macro1" ? "d|BRIT|cutoff:3" : k === "mno:" + t + ":macro1_v" ? "0" : get(k));
    cc(118, 127); cc(118, 0); ticks(3);                  /* Moono */
    /* (BRIT: MAIN, Moono's first page, knob 1) */
    step(5); ticks(2); midi(0x90, 0, 127); cc(71, 5); midi(0x80, 0, 0); ticks(2); step(5, false); ticks(3);   /* step 6: BRIT +0.25 */
    const L = lanes().macro1_v;
    assert.ok(L, "a lane for macro 1's knob: " + Object.keys(lanes()));
    assert.ok(stepPts(L, 5).every((x) => Math.abs(x - 0.25) < 1e-6), "step 6's BRIT, panel units: " + stepPts(L, 5));
    cc(119, 127); midi(0x90, 0, 127); midi(0x80, 0, 0); cc(119, 0); ticks(3);   /* Delete + touch: its automation gone */
    assert.equal(lanes().macro1_v, undefined);
    globalThis.host_module_get_param = get;
    cc(118, 127); cc(118, 0); ticks(3);
    settings(); click(); jog(-7); click(); settings(); sync();
});

test("MOONO: on Moono's screen, Delete + mode button 1 clears the track (a tap or a hold says how; Delete + a knob doesn't)", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    settings(); click(); jog(30); jog(-1); click(); settings(); sync();   /* Output: MOONO */
    step(0); step(0, false); sync();                     /* a note on step 1 */
    cc(118, 127); cc(118, 0); ticks(3); wait(300); ticks(3);   /* Moono's screen */
    sent.printed.length = 0;
    cc(119, 127); cc(119, 0); ticks(3); wait(300); ticks(3);   /* a tap */
    assert.match(sent.printed.join(" "), /DELETE \+ MODE: CLEAR/, "a tap says how: " + sent.printed.join(" ").slice(0, 300));
    sent.printed.length = 0;
    cc(119, 127); midi(0x90, 0, 127); wait(700); ticks(2); midi(0x80, 0, 0); cc(119, 0); ticks(3); wait(300); ticks(3);   /* Delete + touch knob 1: that knob */
    assert.doesNotMatch(sent.printed.join(" "), /CLEARED/, "Delete + a knob doesn't clear");
    sent.printed.length = 0;
    cc(119, 127); wait(700); ticks(2); cc(119, 0); ticks(3); wait(300); ticks(3);   /* held alone: nothing */
    assert.doesNotMatch(sent.printed.join(" "), /CLEARED/, "held alone doesn't clear");
    sent.printed.length = 0;
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); ticks(3); wait(300); ticks(3);   /* + mode button 1 */
    assert.match(sent.printed.join(" "), /CLEARED/, "Delete + mode: the track cleared");
    cc(118, 127); cc(118, 0); ticks(3);                  /* Sample: back */
    settings(); click(); jog(-7); click(); settings(); sync();   /* back to USB 10 */
});

test("MOONO: mode button 3 = its FX page on the knobs, as Dromo's; again = back; held = only while held; from Performance and Session view too", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    const btn = (n) => { const m = sent.internal.filter((p) => p[1] === 0xB0 && p[2] === n).pop(); return m && m[3]; };
    const screen = () => { ticks(3); wait(300); sent.printed.length = 0; ticks(3); wait(300); ticks(3); return sent.printed.join(" "); };
    const tap = (b) => { cc(b, 127); cc(b, 0); ticks(8); };
    const set = (from) => sent.params.slice(from).filter(([k]) => /^mno:/.test(k)).map(([k]) => k).join(" ");
    settings(); click(); jog(30); jog(-1); click(); settings(); sync();   /* Output: MOONO */
    wait(3000); ticks(8);
    const dim = 0;
    assert.equal(btn(41), 0, "button 3 dark until you're on it"); assert.notEqual(btn(43), 0, "button 1: the track's page");
    tap(41);
    assert.match(screen(), /FDBK/, "its FX page"); assert.equal(btn(41), 17); assert.equal(btn(43), 0, "only the page you're on");
    let at = sent.params.length;
    midi(0x90, 1, 127); cc(72, 3); midi(0x80, 1, 0); ticks(3);
    assert.match(set(at), /dly_fdbk/, "knob 2 is the feedback");
    tap(41);
    assert.doesNotMatch(screen(), /FDBK/, "again: back to the track"); assert.equal(btn(41), dim);
    cc(41, 127); ticks(3); cc(72, 3); cc(41, 0); ticks(8);                /* a knob turned while it's down */
    assert.equal(btn(41), dim, "momentary");
    cc(41, 127); wait(600); ticks(3); assert.equal(btn(41), 17); cc(41, 0); ticks(8);   /* held */
    assert.equal(btn(41), dim, "held: back when let go");
    tap(118); tap(41);                                   /* from Moono's own screen (Main) */
    assert.match(screen(), /FDBK/);
    tap(41);
    assert.match(screen(), /fDEC/, "back on the page it came from"); assert.ok([43, 42, 41, 40].every((b) => btn(b) === 0), "Moono's own pages: none");
    jog(1); jog(1); jog(1); assert.match(screen(), /FILTER 4\/6/); jog(1); assert.match(screen(), /LFO 5\/6/, "the jog passes over FX"); for (let k = 0; k < 4; k++) jog(-1);
    tap(118);
    tap(40); tap(41);                                    /* Performance: stays on under it */
    assert.equal(btn(41), 17); assert.equal(btn(40), 0, "FX over Performance: only 3 lit"); assert.equal(btn(43), 0);
    tap(40);                                             /* button 4: off FX, Performance's knobs */
    assert.equal(btn(41), dim); assert.equal(btn(40), 24);
    tap(41); tap(43);                                    /* button 1: off both */
    assert.equal(btn(41), dim); assert.equal(btn(40), 0);
    assert.doesNotMatch(screen(), /FDBK/, "the track's own knobs");
    for (const open of [41, 118]) for (const b of [43, 42]) {   /* FX, or Moono's own screen: 1 or 2 = back to the track */
        tap(open); assert.match(screen(), /FDBK|fDEC/);
        at = sent.params.length;
        tap(b); assert.match(screen(), /VELO/, "button " + b);
        assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /latch|arp \d+ 1|euc \d+ 1/, "nothing else changes");
    }
    tap(41); goMode("arp"); assert.match(screen(), /VELO/, "Shift + 2: the mode, and its knobs");
    tap(41); at = sent.params.length; tap(42);
    assert.doesNotMatch(sent.params.slice(at).map(([, v]) => v).join(";"), /latch/, "in Arp: back first, no latch");
    cc(49, 127); tap(43); cc(49, 0); sync();
    tap(50);                                             /* Session view */
    assert.ok([43, 42, 41, 40].every((b) => btn(b) === 0), "Session view: none");
    cc(41, 127); wait(600); ticks(3); assert.match(screen(), /FDBK/, "from Session view"); cc(41, 0); ticks(8);
    assert.equal(btn(41), dim); at = sent.params.length;
    tap(41); assert.equal(btn(41), 17, "a tap stays"); tap(41);
    settings(); click(); jog(-7); click(); settings(); sync();   /* back to USB 10 */
});

test("Capture on a MOONO track (Gen, Euclid, POLY): the same notes as on a MOVE track (user 2026-12-12: a Gen gave two)", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    const plain = () => cmds().split(";").map((x) => x.replace(/^\d+\|/, ""));
    const got = {};
    for (const mode of ["gen", "euc", "poly"]) for (const [name, k] of [["MOVE", -13], ["MOONO", 7]]) {   /* from USB 10: MOVE T1 / MOONO */
        sync(40);
        const at0 = sent.params.length;
        settings(); click(); jog(k); click(); settings(); sync();   /* Output */
        const t = /rout (\d+) /.exec(sent.params.slice(at0).map(([, v]) => v).join(";"))[1];
        for (let n = 0; n < 4; n++) {                    /* Shift + button 2 until it's the mode */
            const g = plain().filter((c) => c.startsWith(mode + " " + t + " ")).pop();
            if (g && g.startsWith(mode + " " + t + " 1 ")) break;
            cc(49, 127); cc(42, 127); cc(42, 0); cc(49, 0); sync();
        }
        if (mode !== "poly") { midi(0x90, 4, 127); cc(75, 10); midi(0x80, 4, 0); sync(); }   /* some density / hits */
        const at = sent.params.length;
        cc(52, 127); cc(52, 0); sync(40);                 /* Capture */
        const out = sent.params.slice(at).map(([, v]) => v).join(";");
        const steps = [...out.matchAll(new RegExp("stp " + t + " (\\d+) [^;]*", "g"))].map((m) => m[0]).filter((c) => c.split(" ").length > 12);
        got[mode + " " + name] = steps.map((c) => c.split(" ").slice(2, 3).concat(c.split(" ").slice(12)).join(":")).join(" ");
        cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();   /* clear */
        settings(); click(); jog(-k); click(); settings(); sync();   /* back to USB 10 */
    }
    for (const mode of ["gen", "euc", "poly"]) {
        console.log("capture", mode, "MOVE:", got[mode + " MOVE"].slice(0, 120), "| MOONO:", got[mode + " MOONO"].slice(0, 120));
        assert.ok(got[mode + " MOVE"].split(" ").length > 2, mode + ": MOVE captured " + got[mode + " MOVE"]);
        assert.equal(got[mode + " MOONO"], got[mode + " MOVE"], mode + ": MOONO the same as MOVE");
    }
});

test("knob grid: Shift held shows each knob's Shift layer, ---- where it has none (as on Moono's screen)", () => {
    sync(40);
    cc(49, 127); ticks(3); cc(49, 0); sent.printed.length = 0; ticks(3); wait(300); ticks(3);   /* Shift up: a redraw */
    const plain = sent.printed.join(" ");
    cc(49, 127); sent.printed.length = 0; ticks(3); wait(300); ticks(3);
    const held = sent.printed.join(" ");
    cc(49, 0); ticks(3);
    assert.match(plain, /VELO/, "the plain grid: " + plain);
    assert.match(held, /----/, "Shift held: knobs with no Shift layer: " + held);
    assert.match(held, /OCT/, "Shift held: TRNS by octaves: " + held);
});

test("Capture in Gen at its own rate: the Notes sequence takes that rate (the track's speed), every note on a step (user 2026-12-12)", () => {
    const plain = () => cmds().split(";").map((x) => x.replace(/^\d+\|/, ""));
    sync(40);
    let t = null;
    for (let n = 0; n < 4 && t === null; n++) {          /* Shift + button 2 until the track is in Gen */
        const at0 = sent.params.length;
        cc(49, 127); cc(42, 127); cc(42, 0); cc(49, 0); sync();
        const m = /(?:^|;|\|)gen (\d+) 1 /.exec(sent.params.slice(at0).map(([, v]) => v).join(";"));
        if (m) t = m[1];
    }
    assert.ok(t !== null, "a track in Gen");
    midi(0x90, 4, 127); cc(75, 10); midi(0x80, 4, 0); sync();   /* every step a note */
    midi(0x90, 3, 127); for (let k = 0; k < 12; k++) cc(74, 127); midi(0x80, 3, 0); sync();   /* RATE faster than the track's */
    const g = plain().filter((c) => c.startsWith("gen " + t + " ")).pop().split(" ").map(Number);
    const genPps = g[5];
    assert.ok(genPps > 0 && genPps !== 6, "Gen's own rate: " + g.join(" "));
    const at = sent.params.length;
    cc(52, 127); cc(52, 0); sync(40);                    /* Capture */
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    const steps = [...out.matchAll(new RegExp("stp " + t + " (\\d+) [^;]*", "g"))].map((m) => m[0]).filter((c) => c.split(" ").length > 12);
    assert.match(out, new RegExp("spd " + t + " " + genPps + "(;|$)"), "the track's speed = Gen's rate");
    assert.equal(steps.length, 16, "all 16 notes, one a step: " + steps.length);
    cc(56, 127); cc(56, 0); sync(40);                    /* undo */
    cc(119, 127); cc(43, 127); cc(43, 0); cc(119, 0); sync();
});

test("MOONO: a pad's pressure goes to the track's Moono (mpr; the DSP takes its own copy first)", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    sync(40);
    const at0 = sent.params.length;
    settings(); click(); jog(30); jog(-1); click(); settings(); sync();   /* Output: MOONO */
    const t = /rout (\d+) 4/.exec(sent.params.slice(at0).map(([, v]) => v).join(";"))[1];
    const at = sent.params.length;
    midi(0x90, 68, 100); midi(0xA0, 68, 90); midi(0xA0, 68, 110); sync(); midi(0x80, 68, 0); sync();
    const out = sent.params.slice(at).map(([, v]) => v).join(";");
    assert.match(out, new RegExp("mpr " + t + " 110(;|$)"), "the latest pressure: " + out.slice(0, 300));
    assert.doesNotMatch(out, new RegExp("mpr " + t + " 90(;|$)"), "only the latest a tick");
    settings(); click(); jog(-7); click(); settings(); sync();   /* back to USB 10 */
});

test("MOONO: a track's saved sound waits until its Moono exists in the DSP (route not landed yet), and an autosave meanwhile doesn't read the default over it", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    const get = globalThis.host_module_get_param;
    sync(40);
    const at0 = sent.params.length;
    settings(); click(); jog(30); jog(-1); click(); settings(); sync();   /* Output: MOONO (its voice answers: ready) */
    const t = /rout (\d+) 4/.exec(sent.params.slice(at0).map(([, v]) => v).join(";"))[1];
    globalThis.host_module_get_param = (k) => (k === "mno:" + t + ":state" ? "moono=6;cutoff=0.123" : get(k));
    settings(); click(); jog(-7); click(); settings(); sync();   /* USB: the sound read and kept, "cutoff=0.123" */
    let ready = false;                                   /* the DSP's Moono for it not there yet: every mno: key unanswered */
    globalThis.host_module_get_param = (k) => (k.startsWith("mno:" + t + ":") ? (ready ? (k.endsWith(":state") ? "moono=6;cutoff=0.5" : "0.5") : null) : get(k));
    const at = sent.params.length;
    settings(); click(); jog(7); click(); settings();     /* MOONO again */
    sync(); wait(3000); sync();                          /* ticks and an autosave, the voice still missing */
    const given = () => sent.params.slice(at).filter(([k]) => k === "mno:" + t + ":state").map(([, v]) => v);
    assert.deepEqual(given(), [], "nothing sent before the voice exists");
    ready = true; sync();
    assert.deepEqual(given(), ["moono=6;cutoff=0.123"], "its own sound, once, when it exists");
    globalThis.host_module_get_param = get;
    settings(); click(); jog(-7); click(); settings(); sync();   /* back to USB 10 */
});

test("Track settings' Device lists only what lives on the track's output: USB gear on USB, Move slot devices (on: move) on MOVE", () => {
    sync(40);
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); sync(); };
    const shown = (from) => { needsRedraw(); wait(60); ticks(3); return sent.printed.slice(from).join("|"); };
    const devices = () => {                              /* the Device row's choices, jogged through */
        let seen = "";
        jog(2); click(); jog(-9);
        for (let k = 0; k < 5; k++) { const at = sent.printed.length; jog(1); seen += shown(at) + "|"; }
        jog(-9); click(); jog(-2);
        return seen;
    };
    settings();
    let seen = devices();                                /* USB 10 */
    assert.match(seen, /SYNTH A/); assert.match(seen, /SYNTH B/);
    assert.doesNotMatch(seen, /SLOTSYN/, "a Move slot device isn't USB gear");
    click(); jog(-13); click();                          /* Output: MOVE T1 */
    seen = devices();
    assert.match(seen, /SLOTSYN/);
    assert.doesNotMatch(seen, /SYNTH A|SYNTH B/, "USB gear isn't on a Move track");
    click(); jog(13); click();                           /* back to USB 10 */
    settings();
    assert.match(sent.params.map(([, v]) => v).join(";").split(";").filter((c) => /och 9 /.test(c)).pop(), /och 9 9$/);
});

test("the browser page: projects listed in its snapshot; new / rename / reorder / delete / open from it, each answered", () => {
    sync(40);
    const inbox = [], get = globalThis.host_module_get_param;
    globalThis.host_module_get_param = (k) => (k === "web_in" ? (inbox.shift() || "") : get(k));
    const snap = () => { const st = sent.params.filter(([k]) => k === "web_state").pop(); return st ? JSON.parse(st[1]) : null; };
    const page = () => { const s = snap(); return { list: JSON.parse(s.projects), cur: Number(s.cur), done: JSON.parse(s.done), pmax: Number(s.pmax) }; };
    let seq = 0;
    const ask = (op, f = {}) => { inbox.push(JSON.stringify({ op, seq: ++seq, ...f })); ticks(20); return page().done; };
    ticks(20);
    const start = page();
    assert.equal(snap().app, "seque");
    assert.equal(start.pmax, 32);
    const first = start.cur;
    assert.deepEqual(ask("new", { name: "web song" }), { seq, ok: 1, text: "" });
    let p = page();
    assert.equal(p.list[p.list.length - 1].name, "WEB SONG", "named as the page asked, cleaned");
    const song = p.cur;
    assert.notEqual(song, first, "and open");
    assert.equal(ask("delete", { id: song }).text, "IT'S OPEN: OPEN ANOTHER FIRST");
    assert.equal(ask("rename", { id: song, name: "remix!" }).ok, 1);
    assert.equal(page().list.find((x) => x.id === song).name, "REMIX");
    assert.equal(ask("move", { id: song, to: 0 }).ok, 1);
    assert.equal(page().list[0].id, song, "first now");
    assert.equal(ask("dup", { id: first }).text, "OPEN IT FIRST");
    assert.equal(ask("open", { id: first }).ok, 1);
    assert.equal(page().cur, first);
    assert.equal(ask("delete", { id: song }).ok, 1);
    assert.ok(!page().list.some((x) => x.id === song), "gone");
    assert.equal(ask("open", { id: 999 }).text, "NO SUCH PROJECT");
    assert.match(ask("frobnicate").text, /^UNKNOWN/);
    inbox.push("not json"); ticks(20);
    assert.equal(page().done.seq, seq, "junk is ignored");
    globalThis.host_module_get_param = get;
});

test("the browser page: devices listed; add / change / reorder / delete written to devices.json, and tracks on them follow", () => {
    sync(40);
    const inbox = [], get = globalThis.host_module_get_param, read = globalThis.host_read_file, hadWrite = globalThis.host_write_file;
    let file = null;                                   /* seque writes the whole list: what it reads back */
    globalThis.host_module_get_param = (k) => (k === "web_in" ? (inbox.shift() || "") : get(k));
    globalThis.host_read_file = (p) => (p.endsWith("/devices.json") ? file : read ? read(p) : null);
    globalThis.host_write_file = (p, t) => { if (p.endsWith("/devices.json")) { file = t; return true; } return hadWrite ? hadWrite(p, t) : true; };
    const snap = () => JSON.parse(sent.params.filter(([k]) => k === "web_state").pop()[1]);
    let seq = 0;
    const ask = (op, f = {}) => { inbox.push(JSON.stringify({ op, seq: ++seq, ...f })); ticks(20); return JSON.parse(snap().done); };
    ticks(20);
    let devs = JSON.parse(snap().devs);
    assert.deepEqual(devs.map((d) => d.id), ["syntha", "synthb", "slotsyn"]);
    assert.equal(Number(snap().dmax), 16);
    assert.equal(ask("devget", { id: "syntha" }).ok, 1);
    const a = JSON.parse(snap().dev);
    assert.equal(a.params[0][1], "FILT FREQ");
    const box = { name: "Box 9", params: [["CUT", "CUTOFF", 74, { def: 127 }], ["WAV", "WAVE", 70, { opts: ["SAW", "SQR"], at: [0, 64] }]], knobs: ["CUT", "WAV"] };
    assert.equal(ask("devput", { dev: box }).ok, 1);
    assert.equal(JSON.parse(file).devices.length, 4, "written");
    assert.equal(JSON.parse(snap().dev).id, "box9", "and opened");
    assert.equal(ask("devput", { dev: box }).text, "YOU HAVE IT ALREADY: box9");
    assert.equal(ask("devmove", { id: "box9", to: 0 }).ok, 1);
    assert.equal(JSON.parse(snap().devs)[0].id, "box9");
    assert.equal(ask("devput", { dev: { ...a, params: a.params.map((x) => (x[2] === 74 ? ["FRQ", "BRIGHTNESS", 74] : x)), knobs: ["FRQ"] }, id: "syntha" }).ok, 1);
    assert.match(JSON.parse(file).devices.find((d) => d.id === "syntha").params[0][1], /BRIGHTNESS/);
    assert.equal(ask("devdel", { id: "box9" }).ok, 1);
    assert.equal(JSON.parse(file).devices.length, 3);
    assert.equal(ask("devdel", { id: "box9" }).text, "NO SUCH DEVICE");
    assert.equal(ask("devput", { dev: { name: "" } }).ok, 0);
    globalThis.host_module_get_param = get; globalThis.host_read_file = read; globalThis.host_write_file = hadWrite;
    if (!read) delete globalThis.host_read_file;
    if (!hadWrite) delete globalThis.host_write_file;
});

test("CC mode on: the track's device and channel, big (no device: CC KNOBS)", () => {
    sync(40);
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); sync(); };
    const flash = () => {
        const at = sent.printed.length; cc(118, 127); cc(118, 0); wait(60); sync();
        const out = sent.printed.slice(at).join("|");
        cc(118, 127); cc(118, 0); wait(2000); sync();          /* (off again) */
        return out;
    };
    assert.match(flash(), /CC KNOBS/, "GENERIC");
    settings(); jog(2); click(); jog(1); click(); jog(-2); settings();   /* Device: SYNTH A */
    const seen = flash();
    assert.match(seen, /SYNTH A\|CH \d+/, "the device, then its channel");
    settings(); jog(2); click(); jog(-9); click(); jog(-2); settings();  /* back to GENERIC */
});

test("DFAM: Output DFAM = a MOONO track on the DFAM engine; knobs the PITCH row (Shift: fine), mode 2 held VELOCITY, Capture TEMP, no pad in the DSP's map, pads its steps, Shift + Play silence / run, Sample its panel", () => {
    const jog = (d) => cc(14, d < 0 ? 128 + d : d), click = () => cc(3, 127);
    const settings = () => { cc(49, 127); cc(50, 127); cc(50, 0); cc(49, 0); };
    const get = globalThis.host_module_get_param;
    globalThis.host_module_get_param = (k) => (/^mno:\d+:engine$/.test(k) ? "dfam" : /^mno:\d+:df_c\d$/.test(k) ? "-1" : get(k));
    try {
        const cmds = (from) => sent.params.slice(from).map(([, v]) => v).join(";");
        goMode("euc");  /* Euclid: an old sequence */
        sync(); let was = sent.params.length;
        settings(); click(); jog(30); ticks(5); sync();
        assert.ok(!/euc \d+ 0 /.test(cmds(was)), "Output still being turned: nothing cleared yet");
        was = sent.params.length;
        click(); settings(); sync(); ticks(3); sync();   /* Output: DFAM, the last */
        assert.match(cmds(was), /euc \d+ 0 /, "a DFAM now: its old Euclid gone");
        was = sent.params.length;
        cc(56, 127); cc(56, 0); sync();
        assert.match(cmds(was), /euc \d+ 1 /, "Undo brings it back (the DSP keeps it off the DFAM)");
        cc(49, 127); cc(56, 127); cc(56, 0); cc(49, 0); sync();   /* and Redo */
        {                                                    /* Shift + Volume: the tempo takes the screen, then it's back (user 2026-12-18) */
            cc(49, 127); cc(79, 1); sent.printed.length = 0; wait(100); ticks(3);
            assert.ok(sent.printed.includes("TEMPO") && !sent.printed.some((x) => /^PITCH/.test(x)), sent.printed.join("|"));
            cc(79, 127); cc(49, 0); wait(850); sent.printed.length = 0; ticks(3); wait(300); ticks(6);   /* (12 in all: see above) */
           
            assert.ok(!sent.printed.includes("TEMPO") && sent.printed.some((x) => /^PITCH/.test(x)), "back: " + sent.printed.join("|"));
        }
        const all = () => sent.params.map(([k, v]) => k + "=" + v);
        const eng = all().filter((x) => /^mno:\d+:engine=dfam$/.test(x));
        assert.ok(eng.length, "its plugin on the DFAM engine");
        const t = /^mno:(\d+):/.exec(eng.at(-1))[1];
        assert.ok(all().some((x) => x.startsWith("mno:" + t + ":df_feel=")), "the song's swing / GROOVE for its Sync clock");
        assert.match(sent.params.map(([, v]) => v).join(";"), /pmap 0 -1 -1 -1 -1 -1 -1 -1 -1/, "no pad plays in the DSP (rows 1-2: the UI, song stopped)");
        let at = sent.params.length;
        cc(71, 5);                                       /* knob 1: step 1's pitch */
        assert.ok(sent.params.slice(at).some(([k]) => k === "mno:" + t + ":df_p1"), "knob 1 = step 1's pitch");
        at = sent.params.length;
        const on = (k) => sent.params.slice(at).some(([x]) => x === "mno:" + t + ":" + k);
        cc(49, 127); cc(71, 5); cc(49, 0);               /* Shift + knob 1: fine, the same row */
        assert.ok(on("df_p1") && !on("df_v1"), "Shift + knob 1 = step 1's pitch, fine");
        cc(42, 127); at = sent.params.length; cc(71, 5); cc(42, 0);   /* mode 2 held + knob 1 */
        assert.ok(on("df_v1"), "mode 2 held: the velocity");
        at = sent.params.length; cc(71, 5); assert.ok(on("df_p1"), "let go: PITCH again");
        cc(52, 127); cc(52, 0); cc(71, 5);               /* Capture: TEMP; a turn; Capture: put back */
        at = sent.params.length; cc(52, 127); cc(52, 0); assert.ok(on("df_p1"), "put back");
        cc(52, 127); cc(71, 5); wait(500); at = sent.params.length; cc(52, 0); assert.ok(on("df_p1"), "held: put back when let go");
        at = sent.params.length; cc(14, 1); cc(14, 1); assert.ok(!on("df_tempo") && !on("df_div"), "the jog: no tempo");
        at = sent.params.length;
        pad(26); pad(26, false);                          /* top row, 3rd pad: step 3 */
        assert.ok(sent.params.slice(at).some(([k, v]) => k === "mno:" + t + ":df_jump" && v === "2"), "a step pad: jump and hit");
        at = sent.params.length; cc(88, 127); step(0); step(0, false); cc(88, 0); sync();
        assert.match(sent.params.slice(at).map(([, v]) => v).join(";"), /mute 0 1/, "Mute + a step button: that track, as elsewhere");
        cc(88, 127); step(0); step(0, false); cc(88, 0); sync();
        at = sent.params.length;
        at = sent.params.length; sent.printed.length = 0;
        cc(49, 127); step(1); step(1, false); cc(49, 0);  /* Shift + Step 2: seque's menu, not a DFAM step */
        ticks(3);
        assert.ok(!sent.params.slice(at).some(([k]) => k === "mno:" + t + ":df_jump"), "Shift + step: no DFAM step");
        assert.doesNotMatch(sent.printed.join(" "), /PITCH/, "a menu open: " + sent.printed.join(" "));
        cc(49, 127); step(1); step(1, false); cc(49, 0);  /* closed again */
        at = sent.params.length; cc(71, 5);
        assert.ok(sent.params.slice(at).some(([k]) => k === "mno:" + t + ":df_p1"), "still PITCH");
        at = sent.params.length;
        cc(62, 127); cc(62, 0); cc(63, 127); cc(63, 0);  /* Left, Right */
        assert.deepEqual(sent.params.slice(at).filter(([k]) => k === "mno:" + t + ":df_adv").map(([, v]) => v), ["-1", "1"]);
        cc(49, 127); cc(49, 0);                           /* a Shift tap: nothing */
        at = sent.params.length; cc(71, 5); assert.ok(on("df_p1"), "a Shift tap flips nothing");
        cc(42, 127); cc(42, 0); at = sent.params.length; cc(71, 5); assert.ok(on("df_v1"), "mode 2 tapped: VELOCITY, staying");
        cc(43, 127); cc(43, 0);
        at = sent.params.length;
        cc(49, 127); cc(85, 127); cc(85, 0); cc(49, 0);   /* Shift + Play */
        assert.ok(sent.params.slice(at).some(([k]) => k === "mno:" + t + ":df_kill"), "Shift + Play: silent");
        assert.ok(!sent.params.slice(at).some(([k, v]) => k === "cmd" && /(^|;|\|)play /.test(v)), "the song's transport untouched");
        cc(118, 127); cc(118, 0);                         /* Sample: the panel, VCO */
        sent.printed.length = 0; ticks(3); wait(300); ticks(3);
        assert.match(sent.printed.join(" "), /VCO/, "the panel: " + sent.printed.join(" "));
        at = sent.params.length;
        cc(72, 3);                                        /* VCO page: knob 2 VCO 1 FREQ, knob 8 NOISE */
        assert.ok(sent.params.slice(at).some(([k]) => k === "mno:" + t + ":df_vco1_freq"), "knob 2 = VCO 1 FREQ");
        at = sent.params.length; cc(60, 127); cc(72, 3); cc(72, 3); cc(60, 0);   /* Copy + FRQ: onto the scale's notes */
        const fr = sent.params.slice(at).filter(([k]) => k === "mno:" + t + ":df_vco1_freq").map(([, v]) => 69 + 12 * (2.133 + 10 * +v - Math.log2(440)));
        assert.ok(fr.length === 2 && fr[1] > fr[0] && fr.every((m) => Math.abs(m - Math.round(m)) < 0.02), "Copy + FRQ: notes " + fr);
        at = sent.params.length; cc(78, 3);
        assert.ok(sent.params.slice(at).some(([k]) => k === "mno:" + t + ":df_noise"), "knob 8 = NOISE");
        cc(49, 127); cc(49, 0);                           /* a Shift tap on the panel: no flip */
        cc(118, 127); cc(118, 0);                         /* Sample: back to the rows */
        at = sent.params.length; cc(71, 5);
        assert.ok(sent.params.slice(at).some(([k]) => k === "mno:" + t + ":df_p1"), "a Shift tap on the panel left PITCH alone");
        cc(118, 127); wait(450); cc(49, 127); cc(118, 0); cc(49, 0);   /* Sample held (the panel for the hold), a quick Shift with it, Sample let go first */
        at = sent.params.length; cc(71, 5);
        assert.ok(sent.params.slice(at).some(([k]) => k === "mno:" + t + ":df_p1"), "Shift pressed on the held panel: no flip after it closes");
        sent.printed.length = 0; ticks(3); wait(500); ticks(3);   /* (a step turned: STEP n for a moment) */
        assert.match(sent.printed.join(" "), /PITCH/);
        /* Session view: its pad tapped only picks it; held, Dromo opens as it was left, and stays */
        const pd = t < 8 ? 8 + t : t - 8;
        cc(42, 127); cc(42, 0);                           /* left on VELOCITY */
        cc(50, 127); cc(50, 0); ticks(3);
        pad(pd); ticks(3); pad(pd, false); wait(600); ticks(3);
        at = sent.params.length; cc(71, 5); assert.ok(!on("df_v1"), "a tap: still Session");
        cc(71, 123);
        pad(pd); ticks(3); wait(500); ticks(3);
        at = sent.params.length; cc(71, 5); assert.ok(on("df_v1"), "held: Dromo, on VELOCITY");
        pad(pd, false); ticks(3);
        at = sent.params.length; cc(71, 5); assert.ok(on("df_v1"), "let go: stays");
        cc(43, 127); cc(43, 0); sync();
        wait(3000); ticks(3);                             /* (the knob's readout gone) */
    } finally {
        globalThis.host_module_get_param = get;
        settings(); click(); jog(-30); click(); settings(); sync();   /* (back to a MOVE track for what follows) */
    }
});

test("FOLLOW, no Follow track picked: the pad opens the setting, already changing it; then it turns FOLLOW on (user 2026-12-18)", () => {
    sync(40);
    const jog = (d) => cc(14, d < 0 ? 128 + d : d);
    const since = (at) => sent.params.slice(at).map(([, v]) => v.replace(/^\d+\|/, "")).join(";");
    cc(40, 127); cc(40, 0); sync();                       /* the selected track's Performance */
    sent.printed.length = 0; let at = sent.params.length;
    pad(24); pad(24, false); sync(); wait(50); ticks(3);
    const seen = sent.printed.join("|");
    assert.doesNotMatch(since(at), /fol \d+ 1/, "nothing to follow yet: " + since(at));
    assert.match(seen, /FOLLOW TRACK|Follow track/, "says so: " + seen);
    jog(1); sync();
    assert.match(since(at), /csrc 0/, "the jog picks the track at once: " + since(at));
    assert.match(since(at), /fol \d+ 1 /, "and FOLLOW goes on with it: " + since(at));
    at = sent.params.length;
    jog(-1); sync();
    assert.match(since(at), /csrc -1/); assert.match(since(at), /fol \d+ 0 /, "back to OFF: off again: " + since(at));
    cc(51, 127); cc(51, 0); cc(51, 127); cc(51, 0); sync();   /* Back twice: out */
    at = sent.params.length;                              /* opened from Keys & Scales: no track's FOLLOW changes */
    cc(49, 127); step(8); step(8, false); cc(49, 0); jog(3); cc(3, 127); jog(1); sync();
    assert.match(since(at), /csrc 0/); assert.doesNotMatch(since(at), /fol \d+ 1 /, "only the setting: " + since(at));
    jog(-1); cc(51, 127); cc(51, 0); cc(51, 127); cc(51, 0); sync();
    cc(40, 127); cc(40, 0); sync();
    goMode("arp"); sync();   /* this track to Arp: it can't lead, and the list says so */
    cc(49, 127); step(8); step(8, false); cc(49, 0); jog(3); cc(3, 127);
    sent.printed.length = 0;
    for (let k = 0; k < 16; k++) { jog(1); wait(50); ticks(3); }
    assert.ok(sent.printed.some((x) => /^T\d+ ARP$/.test(x)), "T.. ARP: " + sent.printed.filter((x) => /^T\d/.test(x)).join("|"));
});
