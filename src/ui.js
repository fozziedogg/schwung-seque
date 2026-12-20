/*
 * seque UI.
 *
 * The UI owns the screen, LEDs, editing and saving; the DSP (dsp.so) owns
 * timing and MIDI output. They talk only through the command outbox
 * (lib/protocol.mjs) and one status read.
 *
 * Every gesture is listed in CONTROLS.md; how it is built: ARCHITECTURE.md.
 * Pure, unit-tested logic lives in lib/: model (tracks, lengths, conditions),
 * scales, chords, knobview (the knob role table), menu, history (undo),
 * store (save file), detents, loopedit, leds, protocol.
 */

import { createOutbox, encodeCommand, parseStatus } from "./lib/protocol.mjs";
import { createLedSurface, MODE_BUTTON_CCS } from "./lib/leds.mjs";
import {
    TRACKS, STEPS, PAGE, PAGES, trackColor, trackDim, createTracks, createChordCapture,
    createStepHold, LONG_HOLD_MS, sessionPadTrack, noteName,
    LENGTH_DEFAULT, VELOCITY_DEFAULT, STEP_FIELDS, stepLength, NUDGE_MAX, CONDITIONS, PROBS, RATCHET_MAX, RVEL_STEP, resetStepValues, SPEEDS, SPEED_DEFAULT, OUTPUTS, OUT_MOONO, MOONO_MAX, MOONO_SUB, DIRECTIONS, dirIndex, TRANSPOSE_MAX,
    ARP_PATTERNS, ARP_SPEEDS, ARP_DEFAULTS, LEN_INF, nearestLength, signed, createTrack, nudgeLabel } from "./lib/model.mjs";
import {
    KEY_NAMES, SCALES, LAYOUTS, LAYOUT_OCTAVES, OCTAVE_MIN, OCTAVE_MAX, OCTAVE_DEFAULT,
    findScale, isInScale, isRoot, padNotes, transposeInScale, snapToScale, snapNotes,
} from "./lib/scales.mjs";
import { createMenu } from "./lib/menu.mjs";
import { rootShift, shiftTrackNotes } from "./lib/keyshift.mjs";
import { SAVE_DIR } from "./lib/store.mjs";
import { BUILTIN_GROOVES, GROOVE_FILE, grooveList, grooveCommands, SWING_GROOVE } from "./lib/groove.mjs";
import { createProjects, nameTurn, NAME_MAX, PROJECTS_NEW_MAX } from "./lib/projects.mjs";
import {
    describeKnob, knobRoleOf, knobLabel, knobValueLabel, knobRole, knobLedColor, KNOB_WHITE, isDrumTrack, evolOk, spiceOk, EVOL_NOT, SPICE_NOT, MODE_KNOB_HUE, MODE_CHORDS, MODE_SHORT,
    MODE_NOTES, MODE_ARP, MODE_EUCLID, MODE_GEN, MODE_POLY, MODE_DRUM,
} from "./lib/knobview.mjs";
import {
    DRUM_LANES, ACCENT_DEFAULT, laneNote, laneOut, laneOfNote, notesToKit, notesSet, applyDrumMap, oneSound, layoutEmpty, TYPE_DRUM, TYPE_KIT, padLane, laneSet, selectLane, laneHasHits, kitHasContent, lanePattern, accentSteps,
    laneArgs, hitArgs, spicedLane, bakeEuclid, drumDefaults, laneDefaults, ROLES, ROLE_TIGHT, HUM_MAX, eucHitAt, eucVelSteps,
    padTool, padVels, padRolls, DRUM_VELS, ROLL_RATES, CHOKES, nudgeLane,
} from "./lib/drum.mjs";
import { buildChord, chordShape, reshapeChord, colourChord, padVoicing, COLOURS, COLOUR_PAD0, LEAD_PAD, COLOUR_HUES, BASSES, SPREADS, VOICE_LEAD, STRUM_MAX, STRUM_STEP } from "./lib/chords.mjs";
import { createHistory, snapTrack, applySnap } from "./lib/history.mjs";
import { createDetents } from "./lib/detents.mjs";
import { createLoopEdit } from "./lib/loopedit.mjs";
import { BOOLS, PLAY_MODES, voicePattern, EUC_MAX_STEPS, EUC_VOICE_DEFAULTS, copyVoice, maskPieces, toggleMuted } from "./lib/euclid.mjs";
import { generateLine, GEN_DEFAULTS, GEN_LIMITS, GEN_LINE_DEFAULTS } from "./lib/generate.mjs";
import { playedStep } from "./lib/mutate.mjs";
import { moveTrackOf, moveOwn, OUT_CHOICES, outChoice, trackType, typeChoices, deviceChoices, deviceLabels, deviceShown, deviceChoice } from "./lib/outputs.mjs";
import { webState, webCommand, WEB_EVERY, WEB_RESEND_MS } from "./lib/web.mjs";
import { DEVICES, deviceOf, paramOf, ccTurn, ccIsChoice, deviceSlots, stepParam, DEVICE_FILE, DEVICE_MAX, deviceList, setDevices, drumName } from "./lib/devices.mjs";
import { libRead, libText, libPut, libRemove, libMove } from "./lib/devlib.mjs";
import { LFO_SHAPES, LFO_DESTS, LFO_SYNC_RATES, LFO_FREE_RATES, lfoArgs, lfoDefaults, lfoShape } from "./lib/lfo.mjs";
import { polyCleared, polyCycle, polyEvents, POLY_DIV_MAX, polyStepVel, POLY_DEFAULTS, polyEvolved } from "./lib/poly.mjs";
const POLY_DEFAULTS_VEL = POLY_DEFAULTS.vel;
import { decodeRecEvent } from "./lib/recev.mjs";
import { chordSteps, CHORD_REST, HARM_MAX, PHRASES, notesCentre, stepRange } from "./lib/follow.mjs";
import { makeEvolution, evolveLine, seededRun, driftRun, changedSteps, EVOL_STEP } from "./lib/evolve.mjs";
import { arpEvents, arpLatchEvents, euclidEvents, euclidCycle, genEvents, genCycle, eventsToSteps, passToSteps, passToCcLanes } from "./lib/commit.mjs";
import { groupOf, switchGroup, emptySet } from "./lib/seqsets.mjs";
import { pageOf, loopLastPage, maxPage, pageExists } from "./lib/pages.mjs";
import { arpAutoLen, arpAutoSteps } from "./lib/arplen.mjs";
import { storedNote, writeRecordedNote, eraseNotes } from "./lib/record.mjs";
import { PAGE_STEP, ICON_FIRST, shiftStepAvailable } from "./lib/shiftsteps.mjs";
import { ENTRY_ADVANCES, advance, entryLength } from "./lib/stepentry.mjs";
import { sessionKeyOf, STUTTER_PAD, STUTTER_RATES, STUTTER_DEFAULT, REPEAT_RATES, REPEAT_DEFAULTS, REPEAT_PADS, FILL_PAD, LFO_ON_PAD, LFO_DEST_PAD, FOLLOW_PAD, EVOL_PAD, SPICE_PAD, SLOT_PADS_FIRST, keyOf, keyTranspose, createKeyHold, KB_OCT_MIN, KB_OCT_MAX, KB_LOCK_MAX, moveSendsClock, MOVE_SETTINGS } from "./lib/perform.mjs";
import { motLane, roleKey, clearMotion, hasMotion, anyMotion, motionAt, motionCommands } from "./lib/motion.mjs";
import { createSpeaker } from "./lib/speech.mjs";
/* seque: Moono's own screen and knob rings (copied from the moono repo by scripts/sync_moono.sh) */
import { createMoonoHost } from "./lib/moonohost.mjs";
import { createDfam, H_FX } from "./lib/dfamview.mjs";
import { createDromoPresets } from "./lib/dfampresets.mjs";
import { draw as drawMoono } from "./lib/moono_screen.mjs";
import { knobColors as moonoKnobColors } from "./lib/moono_leds.mjs";
import { announce } from "/data/UserData/schwung/shared/screen_reader.mjs";   /* Schwung's screen reader (the Move speaks) */
import { C_OFF, C_WHITE, C_LIGHTGREY, C_DARKGREY, C_GREEN, C_GREEN_DIM, C_RED, C_PERFORMANCE, C_PERFORMANCE_DIM, C_REPEAT, C_REPEAT_DIM, C_VELPAD, C_VELPAD_DIM, C_ROLL_T_DIM, C_LFO, C_LFO_DIM, C_TAKEOVER, W_OFF, W_MED, W_BRIGHT, CC_CAPTURE, CC_UNDO, CC_LOOP, CC_COPY, CC_LEFT, CC_RIGHT, CC_REC, CC_SAMPLE, CC_JOG_CLICK, CC_JOG, CC_SHIFT, CC_SESSION, CC_BACK, CC_DOWN, CC_UP, CC_PLAY, CC_MUTE, CC_DELETE, CC_KNOB1, CC_VOLUME, STEP_FIRST, PAD_FIRST } from "./lib/hw.mjs";
import { createPats, isEmptyPattern, clonePattern, keepTrack, blankPattern, slotContent, slotUsed } from "./lib/patterns.mjs";

/* The CC knob with the LFO's CC on it: its value is where the LFO moves from. */
function lfoCcBase(t) {
    const tr = tracks[t], l = tr.lfo, ch = l.ccch === undefined ? -1 : l.ccch;
    const slot = tr.cc.find((s) => s.num === l.cc && s.ch === ch);
    return slot ? slot.val : undefined;
}
function sendLfo(t) { const l = tracks[t].lfo; dsp("lfo", [t, ...lfoArgs(t === dryTrack ? { ...l, on: 0 } : l, lfoCcBase(t))]); }   /* DRY: off for now */
/* The track's LFO in its upper half now (the DSP's status: a..p per track). */
function lfoHigh(t) { const s = status && typeof status.lfo === "string" ? status.lfo[t] : "-"; return s >= "i" && s <= "p"; }
const MODE_PERFORMANCE = 3;
/* Performance view (button 4): FOLLOW (knobs 1-4), EVOL / SPICE (5-6), the LFO (7-8; knobview's
 * PERFORMANCE), the jog as mod wheel. The track keeps playing its mode. Holding a step brings the
 * note pads back. */
let performanceOn = false;
let ccAll = false;                /* Sample on a USB track: all 8 knobs = the track's CC knobs (C_TAKEOVER) */
function ccMode() { return ccAll && tracks[sel].output === 0; }   /* CC mode: USB tracks only (MOVE / MOONO: Sample is their own) */
let layerFlashUntil = 0;
/* A CC knob: send its value (a device parameter on a fixed channel goes there). */
/* Motion: track t's lanes (all of them, fresh), and what its CC knobs' motion sends. */
function sendMotion(t) { for (const [op, a] of motionCommands(tracks[t], t)) dsp(op, a); }
function sendMotionCc(t, k = -1) {   /* (only a track with motion needs it; k: one knob) */
    tracks[t].cc.forEach((s, i) => { if (k < 0 || k === i) dsp("mcc", [t, i, s.num, s.ch >= 0 ? s.ch : -1, s.val]); });   /* (its value: where nothing's recorded) */
}
/* ---- CC knobs into their lanes (Move's automation): recording, a touched CC knob writes its
 * value into every step the playhead reaches while it is held; CC mode + steps held, a knob sets
 * those steps' values. One undo a gesture (touch to release); sent to the DSP at most every
 * CC_REC_SEND_MS while it lasts. */
const CC_REC_SEND_MS = 40;
let ccRec = null;                 /* { t, before, sentAt, dirty, last: { knob: step } } */
function ccRecording() { return recState === "rec" && !!status && !!status.play && view === "note"; }
function ccRecWrite(t, k, step, v) {
    if (step < 0) return;
    const tr = tracks[t];
    if (!ccRec || ccRec.t !== t) { ccRecEnd(); ccRec = { t, before: clonePattern(tr.motion || {}), sentAt: 0, dirty: false, last: {} }; }
    if (!tr.motion) tr.motion = {};
    const key = "cc" + k;
    if (!tr.motion[key]) tr.motion[key] = new Array(STEPS).fill(null);
    if (tr.motion[key][step] === v) return;
    tr.motion[key][step] = v;
    ccRec.last[k] = step; ccRec.dirty = true;
    markDirty(); needsDraw = true;
    ccRecFlush(false);
}
function ccRecFlush(now) {
    if (!ccRec || !ccRec.dirty || (!now && Date.now() - ccRec.sentAt < CC_REC_SEND_MS)) return;
    sendMotionCc(ccRec.t); sendMotion(ccRec.t);
    ccRec.dirty = false; ccRec.sentAt = Date.now();
}
/* every tick: a held knob, recording, writes each new step the playhead reaches */
function ccRecTick() {
    if (!ccRec && touched < 0) return;
    if (touched >= 0 && roleOf(touched) === "cc" && ccRecording()) {
        const s = playheadStep(sel), slot = tracks[sel].cc[touched];
        if (s >= 0 && (!ccRec || ccRec.t !== sel || ccRec.last[touched] !== s)) ccRecWrite(sel, touched, s, slot.val);
    }
    ccRecFlush(false);
}
function ccRecEnd() {
    if (!ccRec) return;
    ccRecFlush(true);
    const t = ccRec.t, before = ccRec.before, after = clonePattern(tracks[t].motion || {});
    ccRec = null;
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    const put = (m) => { tracks[t].motion = clonePattern(m); sendMotionCc(t); sendMotion(t); markDirty(); needsDraw = true; };
    history.custom(() => put(before), () => put(after));
}
/* The device parameter on the selected track's CC knob i (its values: devices.json). */
function ccParam(i) { const tr = tracks[sel], slot = tr.cc[i]; return paramOf(tr.device, slot.num, slot.ch === undefined ? -1 : slot.ch); }
function sendCcSlot(t, slot) { if (slot.ch >= 0) dsp("ccc", [t, slot.ch, slot.num, slot.val]); else dsp("cc", [t, slot.num, slot.val]); }
/* Who the pads play for: nobody in Session view, or in Performance (unless a step is held). */
/* Playing with a step held (any mode): the pads only set the step's notes, they
 * don't sound (user, 2026-11-28), so a held step can be rewritten in time.
 * Stopped, they still preview. */
/* ---- Keys & Scales (Shift + Step 9): the pads are a piano (user 2026-12-05).
 * Bottom row white keys C..C, the row above the black keys (above the white
 * key to their left). A press sets the key and the page stays open; stopped,
 * it also sounds on the selected track. ---- */
const KEYS_WHITE = [0, 2, 4, 5, 7, 9, 11, 12], KEYS_BLACK = [1, 3, -1, 6, 8, 10, -1, -1];
function keysPadsOn() { return menu.open && !!menu.page && menu.page.id === "keys"; }
function keysPadPc(i) { return i < 8 ? KEYS_WHITE[i] : i < 16 ? KEYS_BLACK[i - 8] : -1; }   /* semitones above C, -1 = none */
const keysAud = new Array(32).fill(null);
function keysPadColor(i) {
    const pc = keysPadPc(i);
    if (pc < 0) return C_OFF;
    if (padsHeld[i]) return C_WHITE;
    return pc % 12 === root ? trackColor(sel) : i < 8 ? C_LIGHTGREY : C_DARKGREY;
}
function onKeysPad(i, on, vel) {
    if (!on) { if (keysAud[i]) { dsp("aud", [keysAud[i].t, keysAud[i].note, 0, 0]); keysAud[i] = null; } paintLeds(); return; }
    const pc = keysPadPc(i);
    if (pc < 0) return;
    if (pc % 12 !== root) keyItem.set(pc % 12);
    const tr = tracks[sel];
    if (!(status && status.play) && !drumOn(tr)) {       /* stopped: hear it on the selected track */
        const note = clamp(12 * (tr.octave + 2) + pc, 0, 127);
        keysAud[i] = { t: sel, note };
        dsp("aud", [sel, note, fullVel ? 127 : clamp(vel | 0, 1, 127), 1]);
    }
    needsDraw = true; paintLeds();
}
function padsTarget() {
    if (keysPadsOn()) return -1;                         /* Keys & Scales open: the pads pick the root */
    if (view !== "note" || (performanceOn && hold.held < 0)) return -1;
    if (status && status.play && (hold.held >= 0 || polyHeld >= 0)) return -1;
    if (muteHeld && tracks[sel].mode === MODE_DRUM) return -1;   /* Mute + drum pad: mutes it, silently */
    if (moveLayer && moveLayer.pads) return -1;          /* Move has the pads (its own editor): seque's DSP leaves them */
    /* Arp, Shift held (no pad down): a pad adds / removes an arp note, not a new chord */
    if (shift && tracks[sel].mode === MODE_ARP && !padsHeld.some(Boolean)) return -1;
    return sel;
}
/* The pads' arp notes (held or latched), per track, as the DSP has them: lit
 * on the pads in Arp's colour. */
const arpLive = Array.from({ length: 16 }, () => []);
const arpLiveVel = new Array(16).fill(100);   /* the held / latched arp's velocity (as the pads played it; Capture) */
const arpShiftPads = new Set();   /* pads used with Shift (their release isn't the arp's) */
const C_ARP = 21;                 /* Hot Magenta: Arp's colour (no track's) */
let sentPadsTarget = null;
function routePads() { sentPadsTarget = padsTarget(); dsp("pads", [sentPadsTarget, 0]); updatePads(); }
/* Only when the target changes (a step held / let go). */
function rerouteIfNeeded() { if (padsTarget() !== sentPadsTarget) routePads(); }
function togglePerformance(on = !performanceOn) {
    if (!on) perfRelease();
    performanceOn = on;
    routePads();
    showToast(on ? "PERFORMANCE" : MODE_NAMES[tracks[sel].mode]);
    paintLeds();
    needsDraw = true;
}
/* ---- Performance pads: beat repeat (row 2, pads 1-4), Fill (row 2, pad 8),
 * the chromatic keyboard (rows 3-4). All momentary: held = on. ---- */
let repHeld = [], repTrack = -1;  /* repeat pads held (latest last), the track repeating */
let fillOn = false;
const keyHold = createKeyHold();
let kbTrack = -1, kbOct = 0;      /* the track a held key transposes; the keyboard's octave (Up / Down) */
/* Locked transposes per track (Shift + key, Shift + Up / Down): stay on after
 * letting go and leaving Performance; a held key plays over them meanwhile. */
const kbLock = new Array(16).fill(0);
function repeatNow() { return repHeld.length ? repHeld[repHeld.length - 1] : -1; }
function sendRepeat() {
    const k = repeatNow();
    if (repTrack >= 0 && (k < 0 || repTrack !== sel)) { dsp("rpt", [repTrack, stutterOf(repTrack)]); repTrack = -1; }   /* (back to STUTTER, if it's on) */
    if (k >= 0) { repTrack = sel; dsp("rpt", [sel, REPEAT_RATES[repRates[k]].pulses]); }
}
function onRepeatPad(k, on) {
    repHeld = repHeld.filter((x) => x !== k);
    if (on) repHeld.push(k);
    sendRepeat();
}
function setFill(on) { fillOn = on; dsp("fill", [on ? 1 : 0]); }
function scaleLen() { return SCALES[scale].steps.length; }
function kbHeld() { const c = keyHold.current; return c === null ? null : keyTranspose(keyOf(c), kbOct, scaleLen()); }
function kbNow() { const v = kbHeld(); return v !== null ? v : kbLock[sel] || null; }
function sendKeyboard() {
    const v = kbHeld();
    if (kbTrack >= 0 && (v === null || kbTrack !== sel)) { dsp("ktr", [kbTrack, kbTrack === dryTrack ? 0 : kbLock[kbTrack]]); kbTrack = -1; }
    if (v !== null) { kbTrack = sel; dsp("ktr", [sel, v]); }
}
function setKbLock(t, v) {
    v = clamp(v, -KB_LOCK_MAX, KB_LOCK_MAX);
    kbLock[t] = v; markDirty();
    if (kbTrack !== t) dsp("ktr", [t, t === dryTrack ? 0 : v]);
    showToast(v ? "TRNSP LOCKED " + signed(v) : "TRNSP UNLOCKED");
    paintLeds(); needsDraw = true;
}
function onKeyPad(i, on) {
    if (keyOf(i) === null) return;
    if (on && deleteHeld) { deleteUsed = true; if (kbLock[sel]) setKbLock(sel, 0); return; }   /* Delete + a key: unlock */
    if (on && shift) {                /* Shift + key: lock it (the same key again, or the first key: unlock) */
        const v = keyTranspose(keyOf(i), kbOct, scaleLen());
        setKbLock(sel, v === kbLock[sel] ? 0 : v);
        return;
    }
    if (on) keyHold.press(i); else keyHold.release(i);
    sendKeyboard();
}
function setKbOctave(d) {
    if (shift) { setKbLock(sel, kbLock[sel] + scaleLen() * d); return; }   /* Shift + Up / Down: lock an octave (a whole scale) */
    const o = clamp(kbOct + d, KB_OCT_MIN, KB_OCT_MAX);
    if (o === kbOct) return;
    kbOct = o;
    sendKeyboard();
    showToast("KEYBOARD OCT " + signed(kbOct));
    paintLeds();
}
/* Panic: the locks go too (the DSP drops every transpose). */
function clearKbLocks() { kbLock.fill(0); kbTrack = -1; keyHold.clear(); markDirty(); }
/* A Performance pad that is doing something now (its release must reach it
 * even if a step is held meanwhile). */
function perfPadActive(i) {
    const r = REPEAT_PADS.indexOf(i);
    return (r >= 0 && repHeld.includes(r)) || (i === FILL_PAD && fillOn) || keyHold.has(i) || ((i === LFO_ON_PAD || i === LFO_DEST_PAD) && lfoPadHeld === i) || (i === EVOL_PAD && evoPadDown);
}
function onPerfPad(i, on) {
    if (i >= SLOT_PADS_FIRST && i < SLOT_PADS_FIRST + 8) { if (on) onSlotPad(i - SLOT_PADS_FIRST); return; }   /* the bottom row: pattern slots */
    const r = REPEAT_PADS.indexOf(i);
    if (r >= 0) onRepeatPad(r, on);
    else if (i === FILL_PAD) setFill(on);
    else if (i === LFO_ON_PAD || i === LFO_DEST_PAD) onLfoHoldPad(i, on);
    else if (isDrum(tracks[sel]) && i >= FOLLOW_PAD && i < FOLLOW_PAD + 6) {   /* a drum track: ROLE, HUM, SHIZ under their knobs */
        if (on) [toggleRole, toggleHum, toggleSpice, null, null, null][i - FOLLOW_PAD]?.();
    }
    else if (i === FOLLOW_PAD) { if (on) toggleFollow(); }
    else if (i === EVOL_PAD) onEvolPad(on);
    else if (i === SPICE_PAD) { if (on) toggleSpice(); }
    else if (keyOf(i) !== null && !isDrum(tracks[sel])) onKeyPad(i, on);
}
/* The EVOL pad: tap = on / off (back at its last amount, a fresh run); held,
 * knob 7 = DRIFT and a tapped step locks / unlocks (Notes / Chords). On a
 * kit: HUM on / off. */
let evoPadDown = false, evoPadUsed = false, evoPadAt = 0;
const evoLast = new Array(16).fill(25), spiceLast = new Array(16).fill(30), humLast = new Array(16).fill(8);
function onEvolPad(on) {
    if (on) { evoPadDown = true; evoPadUsed = false; evoPadAt = Date.now(); paintLeds(); return; }
    evoPadDown = false;
    if (!evoPadUsed && Date.now() - evoPadAt < 600) toggleEvol();
    paintLeds(); needsDraw = true;
}
/* A drum track's switches (Performance pads 1-2; 3 is SHIZ's). */
function toggleHum() {
    const tr = tracks[sel];
    if (tr.hum) { humLast[sel] = tr.hum; tr.hum = 0; } else tr.hum = humLast[sel] || 8;
    sendHum(sel); markDirty(); showToast(tr.hum ? "HUM " + tr.hum : "HUM OFF");
}
function toggleRole() {                                  /* off: GROOVE and HUM leave it as written (a kit: every drum) */
    const tr = tracks[sel];
    tr.roleOn = tr.roleOn === 0 ? 1 : 0;
    sendHum(sel); if (tr.mode === MODE_DRUM) sendDrum(sel);
    markDirty(); showToast(tr.roleOn ? "ROLE ON" : "ROLE OFF: AS WRITTEN");
}
function toggleEvol() {
    const tr = tracks[sel];
    if (isDrum(tr)) { toggleHum(); return; }
    if (liveWarning("mut")) return;
    if (tr.mutAmt) { evoLast[sel] = tr.mutAmt; tr.mutAmt = 0; }
    else { tr.mutAmt = evoLast[sel] || 25; freshEvol(sel); }
    applyMutation(sel); sendLive(sel);
    markDirty(); showToast(tr.mutAmt ? "EVOL " + tr.mutAmt + "%" : "EVOL OFF");
}
function toggleSpice() {
    const tr = tracks[sel];
    if (liveWarning("spice")) return;
    if (tr.spice) { spiceLast[sel] = tr.spice; tr.spice = 0; } else tr.spice = spiceLast[sel] || 30;
    sendLive(sel); markDirty(); showToast(tr.spice ? "SHIZ " + tr.spice + "%" : "SHIZ OFF");
}
/* A Performance pad's colour (the layout above). */
function perfPadColor(i) {
    const tr = tracks[sel], lf = tr.lfo, col = trackColor(sel);
    const row = i >> 3, col8 = i & 7;
    if (row === 0) return slotColor(col8);
    if (row === 3) {                                     /* the switches, under their knobs */
        if (isDrum(tr) && i >= FOLLOW_PAD && i < FOLLOW_PAD + 6) {   /* a drum track: ROLE, HUM, SHIZ */
            const lit = [tr.roleOn !== 0, !!tr.hum, !!tr.spice, null, null, null][i - FOLLOW_PAD];
            return lit === null ? C_OFF : lit ? col : C_DARKGREY;
        }
        if (i === FOLLOW_PAD) return !canFollow(sel) ? C_OFF : chordSrc >= 0 && tr.follow ? C_FOLLOW : C_DARKGREY;   /* off: dark grey, as the others */
        if (i === LFO_ON_PAD) return i === lfoPadHeld ? C_WHITE : lf.on ? (lfoHigh(sel) ? C_LFO : C_LFO_DIM) : C_DARKGREY;   /* on: pulses at the LFO's rate; off: both pads dark grey */
        if (i === LFO_DEST_PAD) return i === lfoPadHeld ? C_WHITE : lf.on ? C_LFO : C_DARKGREY;
        if (i === EVOL_PAD) return evoPadDown ? C_WHITE : (isDrum(tr) ? tr.hum : tr.mutAmt) ? col : C_DARKGREY;
        if (i === SPICE_PAD) return !spiceOk(tr) ? C_OFF : tr.spice ? col : C_DARKGREY;
        return C_OFF;
    }
    if (row === 2) {                                     /* rhythm: beat repeat, Fill */
        const r = REPEAT_PADS.indexOf(i);
        return r >= 0 ? (r === repeatNow() ? C_WHITE : repHeld.includes(r) ? C_REPEAT : C_REPEAT_DIM)
            : i === FILL_PAD ? (fillOn ? C_WHITE : C_LIGHTGREY) : C_OFF;
    }
    /* the keyboard (scale degrees): the root's keys in the track colour, the others light grey */
    if (isDrum(tr)) return C_OFF;                        /* a drum track: no keyboard */
    const k = keyOf(i);
    return k === null ? C_OFF
        : i === keyHold.current ? C_WHITE
        : kbLock[sel] && keyTranspose(k, kbOct, scaleLen()) === kbLock[sel] ? (transFlashOn() ? C_WHITE : C_OFF)   /* the key it's transposed to: flashes */
        : k % scaleLen() === 0 ? col : C_LIGHTGREY;
}
/* LFO pads: held, the knob above edits them (pad 5 + knob 5 = shape, pad 6 +
 * knob 6 = destination), shown big while held. A quick tap on pad 5 turns
 * the LFO on / off; a longer press (to look) or a turn doesn't. */
let lfoPadHeld = -1, lfoPadAt = 0, lfoPadUsed = false, lfoShowUntil = 0, lfoShowPad = -1;
const LFO_SHOW_MS = 1200, LFO_TAP_MS = 350;
function onLfoHoldPad(i, on) {
    if (on) { lfoPadHeld = i; lfoPadAt = Date.now(); lfoPadUsed = false; lfoShowPad = i; lfoShowDest = i === LFO_DEST_PAD; lfoKnobShown = false; lfoCcPick = null; needsDraw = true; paintLeds(); return; }
    if (lfoPadHeld !== i) return;
    lfoPadHeld = -1;
    if (lfoCcPick) {                                         /* the CC chosen with the jog: now */
        const l = tracks[sel].lfo;
        if (lfoCcPick.cc !== l.cc || lfoCcPick.ch !== l.ccch) { l.cc = lfoCcPick.cc; l.ccch = lfoCcPick.ch; sendLfo(sel); markDirty(); }
        lfoCcPick = null;
    }
    if (i === LFO_ON_PAD && !lfoPadUsed && Date.now() - lfoPadAt < LFO_TAP_MS) { toggleLfo(); lfoShowUntil = 0; }
    else lfoShowUntil = Date.now() + 400;                    /* the screen lingers a moment */
    needsDraw = true; paintLeds();
}
/* Knob 5 / 6 while its pad is held: the shape / the destination. */
function onLfoPadKnob(role, delta) {
    const l = tracks[sel].lfo;
    lfoPadUsed = true; lfoShowUntil = Date.now() + LFO_SHOW_MS; needsDraw = true;
    lfoShowDest = role === "ldest"; lfoKnobShown = false;
    if (!delta) return;
    if (role === "lshape") {
        if (lfoNoShape(l)) return;                           /* DRIFT has no shape: nothing to change */
        const n = LFO_SHAPES.length; l.shape = (((l.shape + delta) % n) + n) % n;
    }
    else l.dest = clamp(l.dest + delta, 0, LFO_DESTS.length - 1);   /* VELO .. CC: stops at both ends */
    sendLfo(sel); markDirty();
}
/* DRIFT slides steadily: no shape, no polarity. */
function lfoNoShape(l) { return LFO_DESTS[l.dest] === "DRIFT"; }
function lfoScreenShown() { return perfView() && (lfoPadHeld >= 0 || Date.now() < lfoShowUntil) && !lfoKnobShown; }
let lfoShowDest = false, lfoKnobShown = false;   /* the big LFO screen: shape or destination; a polarity / sync turn shows on the knob screen */
/* A device's parameters as a list, the chosen one in the middle (inverted),
 * the ones above and below it around it. */
function drawParamList(title, list, idx) {
    clear_screen();
    print(drawBadge(title), 1, "JOG: CHOOSE", 1);
    print(128 - text_width("T" + (sel + 1)), 0, "T" + (sel + 1), 1);
    const rows = 5, rowH = 10, y0 = 12;
    for (let r = 0; r < rows; r++) {
        const k = idx + r - 2;
        if (k < 0 || k >= list.length) continue;
        const x = list[k], y = y0 + r * rowH, num = (x.ch >= 0 ? "C" + (x.ch + 1) + " " : "") + x.cc;
        if (r === 2) fill_rect(0, y - 1, 128, rowH, 1);
        print(2, y, fitText(x.name, 124 - text_width(num)), r === 2 ? 0 : 1);
        print(126 - text_width(num), y, num, r === 2 ? 0 : 1);
    }
}
/* Choosing a parameter with the jog only moves through the list: nothing
 * changes until the knob (or pad 6) is let go, so no other parameter moves. */
let ccPick = null;                /* a CC knob held + jog: { knob, cc, ch } chosen so far */
let lfoCcPick = null;             /* pad 6 held + jog on CC: { cc, ch } chosen so far */
function applyCcPick() {
    if (!ccPick) return;
    const tr = tracks[sel], slot = tr.cc[ccPick.knob];
    if (slot && (ccPick.cc !== slot.num || ccPick.ch !== slot.ch)) {
        const x = paramOf(tr.device, ccPick.cc, ccPick.ch);
        slot.num = x.cc; slot.ch = x.ch; slot.name = x.name; markDirty(); if (anyMotion(tr)) sendMotionCc(sel);
        showToast("K" + (ccPick.knob + 1) + ": " + x.name);
    }
    ccPick = null; needsDraw = true; paintLeds();
}
/* The destination, big. */
function drawLfoDest() {
    const l = tracks[sel].lfo;
    if (lfoCcPick && lfoPadHeld === LFO_DEST_PAD && LFO_DESTS[l.dest] === "CC") {
        const list = deviceOf(tracks[sel].device).params;
        return drawParamList("LFO CC", list, Math.max(0, list.findIndex((x) => x.cc === lfoCcPick.cc && x.ch === lfoCcPick.ch)));
    }
    clear_screen();
    print(drawBadge("LFO"), 1, "DESTINATION", 1);
    print(128 - text_width("T" + (sel + 1)), 0, "T" + (sel + 1), 1);
    useFont(FONT_BIG);
    const ccx = paramOf(tracks[sel].device, l.cc, l.ccch === undefined ? -1 : l.ccch);
    const name = LFO_DESTS[l.dest];
    print(Math.floor((128 - text_width(name)) / 2), 18, name, 1);
    useFont(FONT_DEFAULT);
    const sub = ["VELOCITY", "NOTE LENGTH", "PITCH, IN KEY", "TIMING, SWAYS", "SLIDES AWAY (PHASING)", ccx.name + " (CC" + l.cc + (ccx.ch >= 0 ? " CH" + (ccx.ch + 1) : "") + ")"][l.dest];
    print(Math.max(0, Math.floor((128 - text_width(sub)) / 2)), 44, sub, 1);
    if (!l.on) print(Math.floor((128 - text_width("(LFO OFF)")) / 2), 55, "(LFO OFF)", 1);
}
/* The shape, big, with a picture of it (two cycles; S&H / smooth four). */
function drawLfoShape() {
    const l = tracks[sel].lfo;
    clear_screen();
    print(drawBadge("LFO"), 1, "SHAPE", 1);
    print(128 - text_width("T" + (sel + 1)), 0, "T" + (sel + 1), 1);
    if (lfoNoShape(l)) {                                     /* DRIFT: a steady slide, no shape */
        useFont(FONT_BIG);
        print(Math.floor((128 - text_width("STEADY")) / 2), 18, "STEADY", 1);
        useFont(FONT_DEFAULT);
        const t = "DRIFT HAS NO SHAPE";
        print(Math.floor((128 - text_width(t)) / 2), 46, t, 1);
        return;
    }
    useFont(FONT_BIG);
    const name = fitText(LFO_SHAPES[l.shape], 127);
    print(Math.max(0, Math.floor((128 - text_width(name)) / 2)), 10, name, 1);
    useFont(FONT_DEFAULT);
    const x0 = 4, w = 120, yMid = 49, amp = 12;
    for (let x = x0; x < x0 + w; x += 4) fill_rect(x, yMid, 1, 1, 1);   /* the centre line, dotted */
    let px = -1, py = 0;
    const cycles = l.shape >= 5 ? 4 : 2;                     /* S&H / smooth: four, to show the randomness */
    for (let x = 0; x < w; x++) {
        const p = (x / w) * cycles;
        const y = yMid - Math.round(lfoShape(l.shape, p, Math.floor(p)) * amp);
        if (px >= 0) draw_line(x0 + px, py, x0 + x, y, 1);
        px = x; py = y;
    }
}
/* The track's LFO on / off (a quick tap on pad 7 of the top row). */
function toggleLfo() {
    const l = tracks[sel].lfo;
    l.on = l.on ? 0 : 1;
    showToast("LFO " + (l.on ? "ON: " + LFO_DESTS[l.dest] : "OFF"));
    sendLfo(sel); markDirty(); paintLeds(); needsDraw = true;
}
/* Leaving Performance, changing track, going to Move: let go of it all. */
function perfRelease() {
    stopMoveLayer();
    lfoPadHeld = -1; lfoShowUntil = 0; lfoCcPick = null; ccPick = null;
    repHeld = []; sendRepeat();
    if (fillOn) setFill(false);
    keyHold.clear(); sendKeyboard();
}

/* ---- Move's own editor (Sample on a MOVE track; Schwung co-run) ----
 * A track playing Move's own instrument (Output MOVE, MIDI channel 1-4 =
 * Move track 1-4): Sample (any page) and the knobs, their touch, the jog,
 * Back, Shift and the screen go to Move's own editor for that Move track
 * (Schwung co-run, CORUN_TARGET_MOVE_NATIVE), so its parameters and their
 * pages are Move's, named and drawn by Move. seque keeps the pads, steps,
 * transport and mode buttons and keeps playing. Sample (or mode button 4)
 * comes back to the page you were on. */
let moveLayer = null;             /* { t, mt, ticks } while the knobs are Move's */
const KNOB_CCS = [71, 72, 73, 74, 75, 76, 77, 78, 51];   /* the knob rings, and Back (Move's while it has the screen) */
const corunGrp = (name, bit) => (typeof globalThis[name] === "number" ? globalThis[name] : bit);
function startMoveLayer() {
    const tr = tracks[sel], mt = moveTrackOf(tr);
    if (mt < 0) { showWarning(["MOVE KNOBS:", "OUTPUT: MOVE T1-T4"]); return; }
    if (typeof shadow_corun_begin_cede !== "function") { showWarning(["MOVE KNOBS:", "NEEDS NEWER SCHWUNG"]); return; }
    /* a Drum track: the pads go to Move too (tap one to pick that drum in
     * Move's editor: its own pan, sample...; they play Move's kit) */
    const pads = tr.mode === MODE_DRUM;
    const cede = (pads ? corunGrp("CORUN_GRP_PADS", 1 << 1) : 0)
        | corunGrp("CORUN_GRP_OLED", 1 << 0) | corunGrp("CORUN_GRP_KNOBS", 1 << 6) | corunGrp("CORUN_GRP_TOUCH", 1 << 11)
        | corunGrp("CORUN_GRP_JOG", 1 << 4) | (typeof CORUN_GRP_JOG_CLICK === "number" ? CORUN_GRP_JOG_CLICK : 0)
        | corunGrp("CORUN_GRP_BACK", 1 << 9) | corunGrp("CORUN_GRP_SHIFT", 1 << 8);
    try { shadow_corun_begin_cede(corunGrp("CORUN_TARGET_MOVE_NATIVE", 2), mt, cede, corunGrp("CORUN_F_OWN_BACK", 1 << 1)); }
    catch (_e) { showWarning(["MOVE KNOBS:", "NOT AVAILABLE"]); return; }
    /* and their lights: Move's knob rings (and pads on a kit) reach the hardware */
    try { if (typeof shadow_corun_set_led_cede_mask === "function") shadow_corun_set_led_cede_mask(cede); } catch (_e) { /* older Schwung: lights follow input */ }
    moveLayer = { t: sel, mt, ticks: 0, pads };
    if (pads) { padsHeld.fill(0); leds.pausePads(true, drumPadsAtRest()); }
    leds.pauseButtons(KNOB_CCS, true);                   /* Move's knob rings: Move draws them */
    if (typeof shadow_set_overtake_suppress_sysex === "function") shadow_set_overtake_suppress_sysex(0);   /* and its RGB colours get through */
    shift = false; holdBackVolume(false);                /* Shift is Move's now (its release goes there): the volume knob back */
    rerouteIfNeeded();
    paintLeds();
}
/* The kit's pads as Move lays them out, at rest, to show while Move has the
 * pads (it only lights one as it's pressed): the drums in the track colour
 * (the selected one white), the right half dark. */
function drumPadsAtRest() {
    const tr = tracks[sel], col = trackColor(sel), dim = trackDim(sel);
    return Array.from({ length: 32 }, (_, i) => {
        const pl = padLane(i);
        if (!pl) return C_OFF;
        const l = tr.drum.lanes[pl.lane];
        return pl.lane === tr.drum.sel ? C_WHITE : l.mute ? C_OFF : l.hits > 0 || laneHasHits(tr, pl.lane) ? col : dim;
    });
}
function stopMoveLayer() {
    if (!moveLayer) return;
    moveLayer = null;
    leds.pausePads(false); leds.pauseButtons(KNOB_CCS, false);   /* ours again: redrawn */
    ownRgbLeds();
    shift = false; holdBackVolume(false);                /* (Shift may have gone up while it was Move's) */
    rerouteIfNeeded();
    try { if (typeof shadow_corun_end === "function") shadow_corun_end(); } catch (_e) { /* already ended */ }
    leds.refreshButtons(MODE_BUTTON_CCS);
    paintLeds(); needsDraw = true;
}
/* Each tick: point Move at the track once co-run is live (a few ticks in,
 * Shift released first so the press isn't Shift + track); notice an end we
 * didn't make. */
function moveLayerTick() {
    if (!moveLayer) return;
    const k = ++moveLayer.ticks;
    const inject = (p) => { if (typeof move_midi_inject_to_move === "function") move_midi_inject_to_move(p); };
    /* Move repaints its pads and knob rings only when something changes:
     * select a neighbouring Move track first, then this one, so it redraws
     * them all in its own colours (a kit's pads, the device's rings). */
    const other = (moveLayer.mt + 1) % 4;
    if (k === 6) inject([0x0B, 0xB0, CC_SHIFT, 0]);
    if (k === 8) inject([0x0B, 0xB0, 43 - other, 127]);
    if (k === 10) inject([0x0B, 0xB0, 43 - other, 0]);
    if (k === 14) inject([0x0B, 0xB0, 43 - moveLayer.mt, 127]);
    if (k === 16) inject([0x0B, 0xB0, 43 - moveLayer.mt, 0]);
    if (k > 16 && k % 20 === 0) {
        let st = null;
        try { st = typeof shadow_corun_state === "function" ? shadow_corun_state() : { id: 0 }; } catch (_e) { st = null; }
        if (!st) { moveLayer = null; leds.pausePads(false); leds.pauseButtons(KNOB_CCS, false); ownRgbLeds(); rerouteIfNeeded(); leds.refreshButtons(MODE_BUTTON_CCS); paintLeds(); needsDraw = true; return; }
    }
    if (k % 40 === 0) paintLeds();                       /* mode button 4 blinks */
}

/* ---- Move sending its own MIDI clock (Settings.json) as well as seque ---- */
let moveClock = null, moveClockAt = 0;
function readMoveClock(force = false) {
    if (!force && Date.now() - moveClockAt < 1000) return;
    moveClockAt = Date.now();
    try { moveClock = moveSendsClock(typeof host_read_file === "function" ? host_read_file(MOVE_SETTINGS) : null); } catch (_e) { moveClock = null; }
}
function doubleClock() { return !!clockOut && moveClock === true; }
function warnDoubleClock() { if (doubleClock()) showWarning(["MOVE SENDS CLOCK TOO", "TURN ONE OFF"], 4000); }

const MUT_MAX = 100;              /* EVOL (was MUT): 0 = the sequence as written .. 100 */
/* MUT: each position a fixed seeded mutation, stronger as it goes up. */
/* GEARS' played notes, per track object (polyPlayed); cleared here: DRIFT changes the run in place */
const polyCache = new WeakMap();
/* Session macros (user 2026-12-04): knobs 1-4 in Session view, song-wide and live, on top of
 * each track's own (its knobs still show its own). TRNS: the engine (gtr), every MEL track.
 * EVOL+ / SHIZ+ / HUM+: added to each track's EVOL / SHIZ / HUM where it can have them.
 * Saved with the project; Capture writes a track's own layers, not these. */
let gTrans = 0, gEvol = 0, gShiz = 0, gHum = 0;   /* gTrans: the Session keyboard's lock */
function evolAmt(tr) { return clamp(tr.mutAmt + (gEvol && !tr.noPerf && evolOk(tr) && !isDrum(tr) ? gEvol : 0), 0, MUT_MAX); }
function shizAmt(tr) { return clamp((tr.spice || 0) + (gShiz && !tr.noPerf && spiceOk(tr) ? gShiz : 0), 0, 100); }
function humAmt(tr) { return clamp((tr.hum || 0) + (gHum && !tr.noPerf && isDrum(tr) ? gHum : 0), 0, HUM_MAX); }
/* The track as heard: its EVOL / SHIZ / HUM with the macros in (reads fall through to the track). */
function heard(tr) {
    if (!gEvol && !gShiz && !gHum) return tr;
    const o = Object.create(tr);
    o.mutAmt = evolAmt(tr); o.spice = shizAmt(tr); o.hum = humAmt(tr);
    return o;
}
/* A macro turned: HUM at once; EVOL / SHIZ (every track again) at most every 150 ms. */
/* Session STUTTER (user 2026-12-04): its pad (under knob 4) held = every track repeats its
 * last notes at knob 4's rate (Shift + knob 4: all tracks / drums). The rate is saved. */
let gStut = STUTTER_DEFAULT, gStutOn = false, gStutDrums = 0;
/* Its pad's pressure (aftertouch) after the strike scales every repeat: harder = louder, lighter
 * = softer (10% at least); the strike itself changes nothing (user 2026-12-04). The engine: rpv %. */
let stutPct = 100;
function stutterLevel(pressure) { return clamp(Math.round(pressure * 100 / 127), 10, 100); }
function sendStutterLevel(pct) { if (Math.abs(pct - stutPct) < 3 && pct !== 100) return; stutPct = pct; dsp("rpv", [pct]); }
function stutterOf(t) { return gStutOn && !tracks[t].noPerf && (!gStutDrums || isDrum(tracks[t])) ? STUTTER_RATES[gStut].pulses : 0; }
function sendStutter() {
    for (let t = 0; t < TRACKS; t++) if (t !== repTrack) dsp("rpt", [t, stutterOf(t)]);   /* (a track's own repeat pad wins) */
}
/* Session keyboard (row 3, user 2026-12-04): as the Performance one, for every MEL track:
 * a held key moves them while held, Shift + key locks it (gTrans, saved), Delete + key unlocks;
 * Up / Down its octave (Shift: lock an octave). NoPerf tracks stay put (the engine, nopf). */
const sKeyHold = createKeyHold();
let sKbOct = 0;
function sessionHeldKey() { const c = sKeyHold.current; return c === null ? null : keyTranspose(sessionKeyOf(c), sKbOct, scaleLen()); }
function sendSessionKeys() { const v = sessionHeldKey(); dsp("gtr", [v !== null ? v : gTrans]); }
function setSessionLock(v) {
    gTrans = clamp(v, -KB_LOCK_MAX, KB_LOCK_MAX); markDirty();
    sendSessionKeys();
    showToast(gTrans ? "SONG TRNSP LOCKED " + signed(gTrans) : "SONG TRNSP UNLOCKED");
    paintLeds(); needsDraw = true;
}
function onSessionKey(i, on) {
    if (on && deleteHeld) { deleteUsed = true; if (gTrans) setSessionLock(0); return; }   /* Delete + a key: unlock */
    if (on && shift) { const v = keyTranspose(sessionKeyOf(i), sKbOct, scaleLen()); setSessionLock(v === gTrans ? 0 : v); return; }
    if (on) sKeyHold.press(i); else sKeyHold.release(i);
    sendSessionKeys();
}
function setSessionKbOctave(d) {
    if (shift) { setSessionLock(gTrans + scaleLen() * d); return; }
    const o = clamp(sKbOct + d, KB_OCT_MIN, KB_OCT_MAX);
    if (o === sKbOct) return;
    sKbOct = o; sendSessionKeys(); showToast("SONG KEYBOARD OCT " + signed(sKbOct)); paintLeds();
}
/* The selected track muted: its Session pad and the Mute button blink. */
const MUTE_BLINK_MS = 350;
function muteBlinkOn() { return Math.floor(Date.now() / MUTE_BLINK_MS) % 2 === 0; }
const LEAD_PULSE_MS = 400;
let leadPulseWas = -1;
/* A transpose locked on the keyboard (Performance; Session for the song): its key flashes (user 2026-12-13). */
function transFlashOn() { return Math.floor(Date.now() / 250) % 2 === 0; }
let transFlashWas = -1;
function leadPulseOn() { return Math.floor(Date.now() / LEAD_PULSE_MS) % 2 === 0; }
let muteBlinkWas = -1;
function sessionPadColor(i) {
    if (i === STUTTER_PAD) return gStutOn ? C_WHITE : C_PERFORMANCE_DIM;
    const k = sessionKeyOf(i);
    if (k === null) return C_OFF;
    if (i === sKeyHold.current) return C_WHITE;
    if (gTrans && keyTranspose(k, sKbOct, scaleLen()) === gTrans) return transFlashOn() ? C_WHITE : C_OFF;   /* the song's transpose: flashes */
    return k === 0 ? C_LIGHTGREY : C_DARKGREY;
}
let macroDirty = false, macroAt = 0;
function sendMacroHum() { tracks.forEach((tr, t) => { if (isDrum(tr)) dsp("hum", [t, humAmt(tr)]); }); }
function macroTick() {
    if (!macroDirty || Date.now() - macroAt < 150) return;
    macroDirty = false; macroAt = Date.now();
    tracks.forEach((tr, t) => { if (evolOk(tr) || spiceOk(tr)) { applyMutation(t); sendLive(t); } });
}
function applyMutation(t) {
    const tr = tracks[t];
    polyCache.delete(tr);
    if (tr.mode === MODE_ARP) { tr.mut = tr.mut2 = null; return; }   /* Arp: EVOL changes notes inside its runs (the engine), its chords stay */
    const own = evolAmt(tr);                             /* (+ Session EVOL+) */
    const amt = own;
    tr.mut = amt ? makeEvolution(tr.steps, tr.evo, tr.start, tr.length, evoRun(t), 0, amt, root, scale) : null;   /* EVOL: this run's layer */
    /* A-B-A-C: C is a second variation, same strength, another family */
    tr.mut2 = amt && mutMode === 2 ? makeEvolution(tr.steps, tr.evo, tr.start, tr.length, evoRun(t), 1, amt, root, scale) : null;
}
const STATUS_EVERY = 4;           /* ticks between status reads (~40 Hz at 160 Hz ticks) */
const SRC_FOLLOW = 0, SRC_INTERNAL = 1;
const MENU_ROWS = 5;

/* ---- state (the DSP is the truth; this mirrors what we told it) ---- */
const tracks = createTracks();
let sel = 0;                      /* selected track */
let view = "note";                /* "note" | "session" */
const chord = createChordCapture([60]);
const hold = createStepHold();
const usedChannels = new Set([0]);

let src = SRC_FOLLOW, bpm10 = 1200, clockOut = 0, swing = 62;   /* swing: SWING's, 50..75% */
/* GROOVE (Shift + Step 7): its name ("" none) and amount; the list: grooves.json beside the projects, else seque's own. */
let groove = "", grooveAmt = 100, grooveMel = 1, grooves = BUILTIN_GROOVES;
/* Your devices: devices.json beside the projects (GENERIC is always there). */
let myDevices = [];                     /* devices.json's entries as written (the browser page edits them) */
function loadDevices() {
    let text = null;
    try { text = typeof host_read_file === "function" ? host_read_file(SAVE_DIR + "/" + DEVICE_FILE) : null; } catch (_e) { text = null; }
    myDevices = libRead(text);
    setDevices(deviceList(text));
}
/* The page changed the list: write it, reload, and tracks on a device follow (gone: GENERIC; the
 * knobs keep their CCs and values, with the device's names). false: not written. */
function saveDevices(list) {
    if (typeof host_write_file !== "function") return false;
    if (typeof host_ensure_dir === "function") host_ensure_dir(SAVE_DIR);
    if (!host_write_file(SAVE_DIR + "/" + DEVICE_FILE, libText(list))) return false;
    loadDevices();
    tracks.forEach((tr) => {
        if (!DEVICES.some((d) => d.id === tr.device)) { tr.device = "generic"; tr.mdev = 0; }
        tr.cc = tr.cc.map((sl) => { const x = paramOf(tr.device, sl.num, sl.ch === undefined ? -1 : sl.ch); return { ...sl, name: x.name, short: x.short }; });
    });
    markDirty(); needsDraw = true;
    return true;
}
function loadGrooves() {
    try { grooves = grooveList(typeof host_read_file === "function" ? host_read_file(SAVE_DIR + "/" + GROOVE_FILE) : null); } catch (_e) { grooves = BUILTIN_GROOVES; }
}
function grooveIndex() { return grooves.findIndex((g) => g.name === groove); }   /* -1: none (or no longer in the list) */
/* SWING is one of the grooves (user 2026-12-04): its Amount 0..100% = the classic 50..75%. */
function grooveOn() { return groove === SWING_GROOVE || grooveIndex() >= 0; }
function sendGroove() {
    dsp("swg", [groove === SWING_GROOVE ? swing : 50]);
    for (const [op, a] of grooveCommands(grooves[grooveIndex()] || null, grooveAmt, grooveMel)) dsp(op, a);
    tracks.forEach((tr, t) => { if (dfamTrack(tr)) sendDfamFeel(t); });
}
/* A DFAM track plays the song's feel (user 2026-12-15): seque's swing, or its GROOVE; in Sync, and in Free (user
 * 2026-12-18) unless its own SWING knob is up. "swing on amount len nud x32 vel x32" */
function sendDfamFeel(t) {
    if (typeof host_module_set_param !== "function") return;
    const g = grooves[grooveIndex()] || null, pad = (a) => Array.from({ length: 32 }, (_, i) => (a && a[i]) || 0);
    const v = [groove === SWING_GROOVE ? swing : 50, g ? 1 : 0, grooveAmt, g ? g.len : 16, ...pad(g && g.nud), ...pad(g && g.vel)];
    host_module_set_param("mno:" + t + ":df_feel", v.join(" "));
}
let fullVel = 0;          /* Full Velocity (Shift + Step 10): pads play at 127 */
let quant = 100;          /* Workflow: how far Quantize (Shift + Step 16) pulls notes onto the grid, % */
let metro = 0, metroLevel = 50;   /* metronome (Shift + Step 6) and its level (Workflow) */
let countIn = 1;          /* Workflow: count in one bar before recording from stopped (Move: on) */
let recMode = 0;          /* Workflow: 0 Overdub (Move), 1 Replace */
/* Pattern slots (Performance, top pad row). Setup: when a switch happens
 * (0 the end of the longest loop switching, 1 the next bar, 2 right away),
 * and whether switching / copy-paste-clear act on all tracks (linked). */
let patQuant = 0, linkSwitch = 1, linkCopy = 1;
/* Workflow: Mutate phrasing. 0 every loop plays the variation; 1 A-B and
 * 2 A-B-A-C (KeyStep-style): the original, then a variation, (then the
 * original, then a second variation). The DSP picks per pass. */
let mutMode = 0;
let chordSrc = -1;                /* FOLLOW: the project's chord source track (-1 = none) */
let repRates = REPEAT_DEFAULTS.slice();   /* Setup: beat repeat pads 1-4, REPEAT_RATES indices */
/* A take: from punch-in to punch-out. One undo. */
let take = null;          /* { gid } */
let recSeen = -1;         /* recorded events already written (DSP rn) */
/* Record: "idle", "counting" (the count-in), or "rec" (recording). */
let recState = "idle";
let velocity = VELOCITY_DEFAULT, length = LENGTH_DEFAULT;   /* for new steps */
let root = 0, scale = 0;          /* global key: the Move Set's, else C Major */
let padMap = [];                  /* note per pad for the selected track, -1 = none
                                   * (Chords mode: each pad's chord root) */
let padChords = [];               /* Chords mode: each pad's voiced chord, or null */
let lastChordName = "";           /* Chords mode: the chord last played */
const colourHeld = new Set();      /* Chords mode: the colour buttons (top pad row) held */
let padUpper = [];                 /* Chords mode: each pad's chord without its bass (voice leading follows these) */
let chordPrev = [];                /* per track: the last chord played on the pads, for voice leading */
let sentChords = [];               /* what each pad's pchd last said (only changes are sent) */
let sentHold = -1;                 /* the DSP's HOLD, as last sent */
/* Chords: the chord types held now (none: plain triads) */
function chordColours() { return COLOURS.filter((c) => colourHeld.has(c)); }
const menu = createMenu();

/* ---- saving ---- */
const SAVE_AFTER_MS = 2000;
/* Projects (Shift + Step 1): autosave goes to the open one. */
const projects = createProjects({
    read: (p) => (typeof host_read_file === "function" ? host_read_file(p) : null),
    write: (p, text) => (typeof host_write_file === "function" ? !!host_write_file(p, text) : false),
    ensureDir: (p) => { if (typeof host_ensure_dir === "function") host_ensure_dir(p); },
}, SAVE_DIR);
let dirty = false, changedAt = 0;
const SAVED_OPS = new Set(["stp", "mute", "pads", "pmap", "src", "bpm", "clko", "loop", "spd", "rout", "och", "mutm", "svar", "dir", "swg", "grv", "arp", "latch", "scl", "fvel", "met", "cc", "sstm", "pstr"]);   /* not pchd: voice leading resends pads on every chord (the knobs mark it) */
function markDirty() { dirty = true; changedAt = Date.now(); }
function settingsNow() { return { root, scale, src, bpm10, clockOut, swing, groove, grooveAmt, gTrans, gEvol, gShiz, gHum, gStut, gStutDrums, grooveMel, velocity, length, sel, fullVel, quant, metro, metroLevel, countIn, recMode, patQuant, linkSwitch, linkCopy, mutMode, chordSrc, repRates: repRates.slice(), kbLock: kbLock.slice() }; }
function saveNow() {
    if (!dirty) return;
    moono.readSounds();
    try { if (projects.save(settingsNow(), tracks, pats)) dirty = false; } catch (_e) { /* retry on the next change */ }
}

/* ---- seque: the built-in Moono ----
 * A MOONO track is an instance of Moono's slot synth inside the DSP ("mno:<track>:<key>" reaches
 * it). Sample on it hands the screen and the knobs to Moono's own interface (its pages,
 * pictures, Shift layers and rings) while seque keeps the pads, steps and transport; Sample or
 * Back (Moono's own Back first: its preset list, an assignment) comes back. */
const MOONO_G = {
    clear_screen: (...a) => clear_screen(...a), print: (...a) => print(...a),
    fill_rect: (...a) => fill_rect(...a), draw_rect: (...a) => draw_rect(...a),
    draw_line: (...a) => draw_line(...a), text_width: (...a) => text_width(...a),
    set_pixel: (x, y, c) => (typeof set_pixel === "function" ? set_pixel(x, y, c) : fill_rect(x, y, 1, 1, c)),
    set_font: (p) => useFont(p),
};
const moono = createMoonoHost({
    tracks, hold, sel: () => sel, view: () => view, heldSteps: () => heldSteps(), playheadStep: (t) => playheadStep(t), trackPul: (t) => trackPul(t),
    history: () => history, dsp: (op, a) => dsp(op, a), flushOutbox: () => flushOutbox(), markDirty: () => markDirty(),
    redraw: () => { needsDraw = true; }, paintLeds: () => paintLeds(), showToast: (text, ms) => showToast(text, ms),
    leds: () => leds, tickCount: () => tickCount, menuOpen: () => menu.open, ccRecording: () => ccRecording(), ccRecSendMs: CC_REC_SEND_MS,
    stopMoveLayer: () => { if (moveLayer) stopMoveLayer(); }, shiftHeld: () => shift,
    setShift: (on) => { shift = on; shiftUsed = true; }, clearDelete: () => { deleteHeld = false; },
    deleteMode: (cc) => { const i = MODE_BUTTON_CCS.indexOf(cc); if (i < 0) return false; deleteModeButton(i); return true; },
    dfamGiven: (t) => { dfam.forget(t); if (tracks[t].dfam) sendDfamFeel(t); if (t === sel) { paintLeds(); needsDraw = true; } },
});
/* A DFAM track (Output DFAM: a MOONO track on the DFAM engine; lib/dfamview.mjs): its own track view */
const dfam = createDfam({
    get: (t, k) => { if (typeof host_module_get_param !== "function") return null; const v = host_module_get_param("mno:" + t + ":" + k); return v === undefined || v === null || v === "" ? null : String(v); },
    set: (t, k, v) => { if (typeof host_module_set_param === "function") host_module_set_param("mno:" + t + ":" + k, v); },
    now: () => Date.now(),
    bpm: () => ((status && status.bpm) || bpm10) / 10,   /* (the delay's time in ms, synced) */
    scale: () => ({ root, scale }),                      /* the key and scale: Copy + a VCO's FRQ steps by it */
    toast: (text) => showToast(text, 1500),
    presets: createDromoPresets({                        /* yours, for every project (user 2026-12-18) */
        read: (p) => (typeof host_read_file === "function" ? host_read_file(p) : null),
        write: (p, text) => (typeof host_write_file === "function" ? host_write_file(p, text) : false),
    }, SAVE_DIR + "/dromo-presets.json"),
});
let dfRestored = false;                                  /* the track picked last: a DFAM one back on its own page */
function dfamTrack(tr) { return tr.output === OUT_MOONO && !!tr.dfam; }
function dfamOn() { return view === "note" && dfamTrack(tracks[sel]) && !moono.layer && !moveLayer; }
let rollPress = null;                                    /* a kit's roll pad's pressure, to send: [pad, pressure] */
let moonoPressure = -1;                                  /* a pad's pressure for the MOONO track, to send (-1: none) */

/* ---- knobs, buttons and what they're holding ---- */
let touched = -1;                 /* knob being touched, 0-7 */
/* EVOL (Performance knob 5, was MUT): each track's run (drawn fresh each
 * time EVOL comes up from 0), the pass DRIFT last looked at, the steps tapped
 * while touching EVOL (their release isn't a step tap). */
const evoRuns = new Array(16).fill(null);
const evoPass = new Array(16).fill(null);
const evoTaps = new Set();
function evoRun(t) { return evoRuns[t] || (evoRuns[t] = seededRun(tracks[t].evoSeed)); }   /* the saved variation */
function freshEvol(t) { tracks[t].evoSeed = 1 + Math.floor(Math.random() * 4294967294); evoRuns[t] = seededRun(tracks[t].evoSeed); }
/* Touching EVOL (Performance, Notes / Chords, no step held): steps = their locks. */
function evolTouched() { return evoPadDown && hold.held < 0 && perfView() && (tracks[sel].mode === MODE_NOTES || tracks[sel].mode === MODE_CHORDS); }
/* DRIFT: once a pass, each changed step may get new dice, so EVOL keeps moving. */
function evoDriftTick() {
    if (!status || !status.play || !(status.pul >= 0)) { evoPass.fill(null); return; }
    for (let t = 0; t < TRACKS; t++) {
        const tr = tracks[t];
        const gears = tr.mode === MODE_POLY, gen = tr.mode === MODE_GEN || gears, notes = tr.mode === MODE_NOTES || tr.mode === MODE_CHORDS || tr.mode === MODE_ARP;
        if (!evolAmt(tr) || !tr.evolDrift || !(gen || notes)) { evoPass[t] = null; continue; }
        const pps = SPEEDS[gears ? tr.poly.rate : gen ? tr.gen.rate : tr.speed].pps, len = gears ? 4 : gen ? tr.gen.steps : tr.length;
        const pass = Math.floor(Math.max(0, trackPul(t)) / pps / Math.max(1, len));
        if (evoPass[t] === null || pass < evoPass[t]) { evoPass[t] = pass; continue; }
        if (pass === evoPass[t]) continue;
        evoPass[t] = pass;
        if (tr.mode === MODE_ARP) continue;              /* the arp: the engine drifts it, each round */
        const active = gen ? Array.from({ length: gears ? 8 : Math.min(len, STEPS) }, (_, i) => i) : changedSteps(tr.mut || { src: [], deg: [], oct: [], add: [] });
        if (!driftRun(evoRun(t), active, tr.evolDrift / 100 * 0.6).length) continue;
        applyMutation(t);
        sendLive(t);
    }
}
let tuneMoved = 0;                /* scale steps a TUNE has moved this touch (shown: +3, -1 OCT) */
function tuneStep(delta) { return shift ? delta * SCALES[scale].steps.length : delta; }   /* (applyStepRole's: Shift = an octave) */
const arpShift = new Array(16).fill(0);   /* Arp, latched: TUNE's live move of the pads' arp, scale steps */               /* Arp TUNE: scale steps moved since the knob was touched */
const detents = createDetents();  /* few-value settings need several detents per value */
let overlayKnob = -1, overlayUntil = 0;   /* knob shown full-screen, and until when */
let heldOverlay = -1;             /* shown while the step stays held (jog = length) */
let transTouchStart = null;       /* momentary transpose: the value when knob 3 was touched */
let transHeldByShift = false;     /* knob 3 let go with Shift down: snap back when Shift goes up */
function snapTransposeBack() {
    const tr = tracks[sel];
    if (transTouchStart !== null && tr.transMomentary && tr.trans !== transTouchStart) { tr.trans = transTouchStart; resendTrack(sel); paintLeds(); }
    transTouchStart = null;
    transHeldByShift = false;
}
const OVERLAY_LINGER_MS = 400;    /* after a turn without a touch (release: hide at once) */

/* Fonts: Schwung's default and a large one for knob values. The font is
 * shared with Schwung's own UI, so every draw ends on the default. */
const FONT_DEFAULT = "/data/UserData/schwung/host/font.png";
const FONT_BIG = "/data/UserData/schwung/host/fonts/tamzen-20.png";
const FONT_MID = "/data/UserData/schwung/host/fonts/tamzen-14.png";
function useFont(path) { if (typeof set_font === "function") set_font(path); }
let shift = false, muteHeld = false;
/* Note/Session: a tap toggles Session view; held, it is momentary (quick select). */
let sessionHeld = false, sessionPressAt = 0, sessionOpened = false, sessionPicked = false;
const SESSION_HOLD_MS = 400;
let allHeld = false;              /* Copy held: knobs edit ALL filled steps */
let holdShownLong = false;
const VALUES_AFTER_MS = 900;      /* a step held this long: the knob grid shows its values */        /* the knob grid has switched to the held step's values */
const sessionAud = new Array(32).fill(null);   /* Session view, stopped: the note each track pad sounds */
let shiftUsed = false;    /* Shift was a modifier this time (not a tap) */
let dfModeHeld = -1, dfCapHeld = -1;   /* DFAM: the mode button down; the track Capture went down on */
let deleteHeld = false, deleteUsed = false;   /* Delete HELD alone = clear the track; Shift + Delete = panic */
let deletePressAt = 0;
const DELETE_HOLD_MS = 600;       /* hold Delete (or Delete + a Session pad) this long to clear (user, 2026-11-28) */
let sessionClear = null;          /* Session view, Delete + a pad held: { t, pad, at } */
const history = createHistory();
/* Loop mode: tap Loop to latch it, or hold Loop for as long as you need it. */
const loopEdit = createLoopEdit(PAGES, PAGE);
/* Step pages (Move's schema): the step buttons show page `page` of the track.
 * While playing, the view follows the playhead's page, until you page by hand;
 * paging back to the playing page follows again. */
let page = 0, pageFollow = true;
/* Steps whose notes the DSP has (sent with notes): empty steps it never had
 * need not be sent, so 64-step tracks re-send quickly. */
const sentFilled = Array.from({ length: TRACKS }, () => new Uint8Array(STEPS));
let loopMode = false, loopPressAt = 0, loopUsed = false, loopTurnedOn = false;
const LOOP_HOLD_MS = 400;
/* Sample (user 2026-12-15, seque-wide, as Loop): a tap latches the sound's knobs (CC knobs, Moono, Move's
 * editor); held (LOOP_HOLD_MS, or a knob turned while it's down), letting go goes back to where you were */
let samplePressAt = 0, sampleUsed = false, sampleOpened = false, sampleFrom = null, sampleHeld = false;
function onSampleRelease() {
    const was = sampleOpened; sampleOpened = false;
    if (!was || !(sampleUsed || Date.now() - samplePressAt >= LOOP_HOLD_MS)) return;
    if (moono.layer) moono.stop();
    else if (moveLayer) stopMoveLayer();
    else if (dfam.ui.panel && dfamTrack(tracks[sel])) { dfam.openPanel(false); paintLeds(); }
    else if (ccAll) { ccAll = false; paintLeds(); }
    if (sampleFrom === "session" && view !== "session") setView("session");
    needsDraw = true;
}
/* Copy: hold Copy, press a source, press targets. Releasing Copy forgets it. */
let copyHeld = false, clip = null;
let gid = 0;                      /* gesture id: edits in one gesture undo together */
let toast = null, toastUntil = 0; /* short message: "UNDO", "T3 CLEARED" */
const TOAST_MS = 900;
function showToast(text, ms = TOAST_MS) { toast = text; toastUntil = Date.now() + ms; needsDraw = true; }
/* A warning: up to two lines, bold, blinking (the box flips black / white),
 * over the middle of the screen for longer than a toast. */
let warning = null, warningUntil = 0;
const WARNING_MS = 2500, WARNING_BLINK_MS = 300;
let warningAt = 0;                /* when it started: it blinks on first */
let warningKnob = -1;             /* a EVOL / SPICE warning: up while that knob is held */
function showWarning(lines, ms = WARNING_MS) {
    warning = Array.isArray(lines) ? lines.slice(0, 2) : [lines];
    warningAt = Date.now(); warningKnob = -1;
    warningUntil = Date.now() + ms; toast = null; needsDraw = true;
}
/* Text cut to fit `w` pixels (whole characters). */
function fitText(text, w) { let t = String(text); while (t.length > 1 && text_width(t) > w) t = t.slice(0, -1); return t; }
/* Bold: the text drawn twice, a pixel apart (Move has no bold font). */
function printBold(x, y, text, color) { print(x, y, text, color); print(x + 1, y, text, color); }

let tickCount = 0;
let needsDraw = true;
let lastDraw = 0;
const outbox = createOutbox();
let status = null;
const padsHeld = new Uint8Array(32);

/* After a resume, Move redraws its own LEDs while control switches back and
 * can overwrite ours AFTER we repaint. Repaint again at these delays (ms). */
const RESUME_REPAINTS_MS = [150, 500, 1000];
let modeRefreshAt = 0;
let repaintAt = [];

const leds = createLedSurface({
    sendNote: (n, c) => move_midi_internal_send([0x09, 0x90, n, c]),
    sendCC: (cc, c) => move_midi_internal_send([0x0b, 0xB0, cc, c]),
    perFlush: 12,
});

/* ---- helpers ---- */

function dsp(op, args) {
    outbox.queue(encodeCommand(op, args));
    if (SAVED_OPS.has(op)) markDirty();
}
function decodeDelta(v) { return v === 0 ? 0 : (v < 64 ? v : v - 128); }
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
/* Pulses since track t's steps started counting (a pattern switch restarts them). */
function trackPul(t = sel) { return status.pul - origin[t] - ((status.drf && status.drf[t]) || 0); }   /* DRIFT: where it has slid to */
function playheadStep(t) {
    if (!status || !status.play || !(status.pul >= 0)) return -1;
    const tr = tracks[t];
    return tr.start + dirIndex(tr.dir, Math.floor(Math.max(0, trackPul(t)) / SPEEDS[tr.speed].pps), tr.length);
}

/* Note view: pads light while the selected track's sequence plays their note. */
function soundingNote(n) {
    if (!status || n < 0 || n > 127) return false;
    const w = status["snd" + (n >> 5)] | 0;
    return ((w >>> (n & 31)) & 1) === 1;
}

/* Session view: a track's pad flashes when it plays a note. */
const FLASH_MS = 90;
const flashUntil = new Array(TRACKS).fill(0);

function flushOutbox() {
    const text = outbox.nextSend(tickCount);
    if (text !== null && typeof host_module_set_param === "function") host_module_set_param("cmd", text);
}

function readStatus() {
    if (typeof host_module_get_param !== "function") return;
    const s = parseStatus(host_module_get_param("status"));
    if (!s) return;
    const before = status;
    status = s;
    outbox.onAck(s.ack, tickCount);
    /* Move's editor has a kit's pads: a pad pressed there selects that drum
     * here too, silently (seque's own pad handler never sees it) */
    if (moveLayer && moveLayer.pads && before && s.pon !== before.pon && s.lpad >= 0 && view === "note" && drumOn()) {
        const pl = padLane(s.lpad);
        if (pl && pl.lane !== tracks[sel].drum.sel) { selectDrum(pl.lane); paintLeds(); needsDraw = true; }
    }
    if (s.trig) {
        const now = Date.now();
        for (let t = 0; t < TRACKS; t++) if (s.trig & (1 << t)) flashUntil[t] = now + FLASH_MS;
        if (view === "session") paintLeds();
    }
    if (before && before.play !== s.play) {
        /* Move repaints its track buttons when its transport starts or stops:
         * put the mode buttons back, now and a little later. */
        leds.refreshButtons(MODE_BUTTON_CCS);
        const t = Date.now();
        repaintAt = [100, 300, 700].map((d) => t + d);
    }
    const sndChanged = !before || ["snd0", "snd1", "snd2", "snd3"].some((k) => (before[k] | 0) !== (s[k] | 0));
    if (sndChanged && view === "note") paintLeds();
    if (before && !before.play && s.play) pageFollow = true;
    if (recState === "counting" && s.play && !(s.cin > 0)) setRec("rec");
    if (s.rn !== undefined) readRecorded(s.rn | 0);
    if (s.cps !== undefined) captureDone(s.cps | 0, s.cpn | 0);
    if (!s.play) origin.fill(0);                         /* a start counts every track from 0 */
    if (s.psi && patQueue.has(s.psi)) applySwitch(s.psi, s.psp | 0);
    if (recState === "rec" && erasePads.size && s.play && s.pul >= 0) eraseAsPlayed(s.pul - origin[sel]);
    if (before && before.play && !s.play && recState !== "counting") { if (recState !== "idle") setRec("idle"); }
    if (pageFollow && s.play && !loopMode && hold.held < 0 && !entry) {
        const pp = playingPage();
        if (pp >= 0 && pp !== page) { page = pp; paintLeds(); needsDraw = true; }
    }
    if (!before || before.pul !== s.pul || before.play !== s.play || before.bpm !== s.bpm) {
        paintLeds();
        needsDraw = true;
    }
}

/* ---- edits ---- */

/* Set a step's notes. A step that was empty takes the current velocity and
 * length; a filled one keeps its own. */
function setStep(t, i, notes) {
    const tr = tracks[t];
    history.checkpoint(t, gid, tr);
    if (tr.follow && tr.frange) shapeDirty.add(t);       /* RNGE: the zone's centre follows the notes (sent next tick) */
    const wasAuto = tr.mode === MODE_ARP && tr.steps[i].length && tr.len[i] === arpAutoLen(tr, i, tr.steps[i].length);
    if (!tr.steps[i].length && notes.length) {
        if (tr.mode === MODE_DRUM) { const l = tr.drum.lanes[tr.drum.sel]; resetStepValues(tr, i, l.vel, l.len); tr.prob[i] = l.prob; }   /* a new hit: the drum's VELO LEN PROB */
        else resetStepValues(tr, i, velocity, length);
    }
    /* Arp: a new step is as long as one pass through its notes; it keeps
     * fitting as notes are added, until you set its length yourself. */
    if (tr.mode === MODE_ARP && notes.length && (!tr.steps[i].length || wasAuto)) tr.len[i] = arpAutoLen(tr, i, notes.length);
    tr.steps[i] = notes;
    if (notes.length) usedChannels.add(t);
    sendStep(t, i);
}

/* What a step plays: its notes moved by the track's transpose, through the
 * scale. A step that would leave MIDI range plays untransposed. */
/* A step as written (no Mutate / Spice). */
function rawStep(tr, i) {
    return { notes: tr.steps[i], vel: tr.vel[i], len: tr.len[i], nud: tr.nud[i], cond: tr.cond[i], prob: tr.prob[i], rat: tr.rat[i], rvel: tr.rvel[i], aptn: tr.aptn[i], arng: tr.arng[i], strm: tr.strm[i] };
}
/* EVOL / SPICE on a mode they don't work in: warn (on touch and on turn) -> true. */
/* Up while the knob is held; let go: one more flash. */
/* Where EVOL (pitches) and SPICE (rhythm / feel) work (user 2026-12-03: all
 * that make sense). EVOL: not Euclid (PLAY varies it) or drums; SPICE: not
 * Gen or GEARS (their rhythm is generated). */
/* EVOL / SPICE changed: what the track plays, again. */
/* A live layer changed (EVOL, SPICE, transpose, DRY): what the track plays, again: its steps / kit, then its generator's own (Gen's line, GEARS' notes, Euclid's SPICE). */
function sendLive(t) {
    const m = tracks[t].mode;
    resendAll(t);
    if (m === MODE_GEN) sendGen(t); else if (m === MODE_POLY) sendPoly(t); else if (m === MODE_EUCLID) sendEuc(t); else if (m === MODE_ARP) sendArpEvol(t);
}
function liveWarning(role) {
    const tr = tracks[sel];
    const lines = role === "mut" && !evolOk(tr) ? ["EVOL:", EVOL_NOT]
        : role === "spice" && !spiceOk(tr) ? ["SHIZ:", SPICE_NOT] : null;
    if (!lines) return false;
    const k = touched;
    if (k < 0) { showWarning(lines, WARNING_BLINK_MS * 2); return true; }   /* turned without a touch: a flash */
    const same = warning && warningKnob === k && warning[0] === lines[0] && Date.now() < warningUntil;
    if (!same) showWarning(lines, 60000);              /* turning while held: keeps blinking as it was */
    warningKnob = k;
    return true;
}
function liveWarningReleased(k) {
    if (warningKnob !== k) return;
    warningKnob = -1;
    if (warning && Date.now() < warningUntil) { warningAt = Date.now(); warningUntil = warningAt + WARNING_BLINK_MS; needsDraw = true; }   /* one flash */
}
/* Your notes are being changed live: transpose, Mutate or Spice (the mode
 * button pulses and the top bar says what). */
function notesChanged(tr) {
    const ti = tracks.indexOf(tr);
    if (ti >= 0 && kbLock[ti]) return true;     /* a locked keyboard transpose */
    if (tr.lfo && tr.lfo.on && tr.lfo.depth) return true;   /* the track's LFO, any mode */
    if (isDrum(tr) && tr.hum) return true;               /* a drum track: HUM */
    if (tr.mode === MODE_DRUM) return false;
    if (tr.mode === MODE_NOTES || tr.mode === MODE_CHORDS) return !!(tr.trans || evolAmt(tr) || shizAmt(tr));
    if ((evolOk(tr) && evolAmt(tr)) || (spiceOk(tr) && shizAmt(tr))) return true;
    return tr.mode === MODE_ARP && !!tr.trans;
}
/* What changes the track live, for the top bar: the transposes with their
 * amount (left), and MUT / SPC / LFO as flags, each always in its own place
 * at the right (user, 2026-11-29). */
function changedTags(tr) {
    const notesSeq = tr.mode === MODE_NOTES || tr.mode === MODE_CHORDS;
    const t = [];
    if (tr.trans && (notesSeq || tr.mode === MODE_ARP)) t.push("TR" + signed(tr.trans));
    const ti = tracks.indexOf(tr);
    if (ti >= 0 && kbLock[ti]) t.push("TRNSP" + signed(kbLock[ti]));
    return t.join(" ");
}
const LIVE_FLAGS = ["EVL", "SHZ", "LFO"];
function liveFlags(tr) {
    return [(evolOk(tr) && !isDrum(tr) && !!evolAmt(tr)) || (isDrum(tr) && !!humAmt(tr)), spiceOk(tr) && !!shizAmt(tr), !!(tr.lfo && tr.lfo.on && tr.lfo.depth)];
}
/* The first flag is HUM on a kit (knob 7 there). */
function liveFlagLabel(tr, k) { return k === 0 && isDrum(tr) ? "HUM" : LIVE_FLAGS[k]; }
/* Delete + mode button 4: transpose, MUT and SPICE back to none. */
function resetLiveChanges(t) {
    const tr = tracks[t];
    tr.trans = 0; tr.mutAmt = 0; tr.spice = 0;
    if (tr.hum) { tr.hum = 0; dsp("hum", [t, humAmt(tr)]); }
    applyMutation(t); sendLive(t); markDirty();
    showToast(isDrum(tr) ? "HUM / SHIZ OFF" : "TRANSPOSE / EVOL / SHIZ OFF");
}
/* Performance: Delete held = DRY (user 2026-12-02): the track's live layers
 * (FOLLOW, LFO, EVOL, SPICE, transpose, the keyboard lock, HUM) bypassed while
 * held; nothing is changed, so letting go brings them all back. */
let dryTrack = -1, drySwapping = false;
function dryView(t, fn) {
    const tr = tracks[t], keep = { trans: tr.trans, mutAmt: tr.mutAmt, mut: tr.mut, mut2: tr.mut2, spice: tr.spice, hum: tr.hum };
    drySwapping = true;
    Object.assign(tr, { trans: 0, mutAmt: 0, mut: null, mut2: null, spice: 0, hum: 0 });
    try { return fn(); } finally { Object.assign(tr, keep); drySwapping = false; }
}
function sendDry(t) {                                    /* the track as it is now: dry or not */
    sendLive(t); sendHum(t);
    sendFollow(t); sendLfo(t);
    if (kbTrack !== t) dsp("ktr", [t, t === dryTrack ? 0 : kbLock[t]]);
}
function startDry() {
    if (dryTrack >= 0 || !performanceOn || view !== "note") return;   /* the Performance page itself (not a Session pad hold) */
    dryTrack = sel; sendDry(sel);
    showToast("DRY: LIVE LAYERS OFF", 600000);
}
function stopDry() {
    if (dryTrack < 0) return;
    const t = dryTrack;
    dryTrack = -1; sendDry(t);
    toast = null; needsDraw = true;
}

function transposed(tr, notes) {
    if (!tr.trans || !notes.length) return notes;
    return transposeInScale(notes, root, scale, tr.trans) || notes;
}

function sendStep(t, i) {
    if (t === dryTrack && !drySwapping) return dryView(t, () => sendStep(t, i));
    const tr = tracks[t];
    if (tr.mode === MODE_DRUM) {                         /* Drum: the selected lane's hit (its accents follow its hits) */
        const k = tr.drum.sel;
        if (tr.spice && tr.drum.lanes[k].hits === 0) {   /* SPICE: a hit moves its neighbours' dice too: the lane again */
            sendLaneHits(t, k, spicedLane(heard(tr), k, tr));
        } else dsp("dh", hitArgs(tr, t, k, i));
        if (tr.drum.lanes[k].acnt) dsp("dln", laneArgs(tr, t, k));
        paintLeds(); needsDraw = true;
        return;
    }
    if (t === chordSrc) chordDirty = true;               /* FOLLOW: the chord source's roots go again (home may move) */
    /* what plays: the step, then (your notes only: Notes / Chords) the Mutate /
     * Spice layers, then the live transpose (Notes / Chords and Arp) */
    const notesSeq = tr.mode === MODE_NOTES || tr.mode === MODE_CHORDS;
    const phrase = notesSeq && mutMode && tr.mut;        /* A-B(-A-C): the step as written is A */
    const p = notesSeq || tr.mode === MODE_ARP ? playedStep(heard(tr), i, root, scale, phrase ? null : tr.mut) : rawStep(tr, i);   /* Arp: EVOL bends its chords, SPICE its accents */
    if (!p.notes.length && !sentFilled[t][i]) return;   /* the DSP has it empty already */
    sentFilled[t][i] = p.notes.length ? 1 : 0;
    const keyed = inKey(tr, p.notes);                    /* a MEL track: in today's key / scale */
    const notes = notesSeq || tr.mode === MODE_ARP ? transposed(tr, keyed) : keyed;
    dsp("stp", [t, i, p.vel, p.len, p.nud, p.cond, p.prob, p.rat, p.rvel, p.aptn, p.arng, ...notes]);
    if (notes.length > 1 && p.strm) dsp("sstm", [t, i, p.strm]);   /* the step's strum (stp cleared it) */
    if (phrase && notes.length) {                        /* its B (and C) notes, when they differ */
        [[0, tr.mut], [1, mutMode === 2 ? tr.mut2 : null]].forEach(([v, layer]) => {
            if (!layer) return;
            const vn = transposed(tr, inKey(tr, playedStep(heard(tr), i, root, scale, layer).notes));
            if (vn.join() !== notes.join()) dsp("svar", [t, i, v, ...vn]);
        });
    }
    paintLeds();
    needsDraw = true;
}

function toggleMute(t) {
    tracks[t].muted = !tracks[t].muted;
    dsp("mute", [t, tracks[t].muted ? 1 : 0]);
    paintLeds();
    needsDraw = true;
}

/* ---- loop ---- */

function setLoop(start, len) {
    const tr = tracks[sel];
    start = clamp(start, 0, STEPS - 1);
    len = clamp(len, 1, STEPS - start);
    if (start === tr.start && len === tr.length) return;
    tr.start = start; tr.length = len;
    dsp("loop", [sel, start, len]);
    paintLeds();
    needsDraw = true;
}

/* ---- pages ---- */

/* Euclid / Gen page through their own steps (the current voice's, or the
 * line's); Notes / Chords / Arp through the track's (with the + page). */
function genSteps(tr) { return tr.mode === MODE_EUCLID ? tr.euc.v[eucVoice].steps : tr.mode === MODE_GEN ? tr.gen.steps : tr.mode === MODE_DRUM && drumLane(tr).hits > 0 ? drumLane(tr).steps : 0; }
function viewMaxPage(tr) { const n = genSteps(tr); return n ? pageOf(n - 1) : maxPage(tr); }
function playingPage() {
    const tr = tracks[sel];
    const h = tr.mode === MODE_EUCLID ? eucPlayhead(tr.euc.v[eucVoice]) : tr.mode === MODE_GEN ? genPlayhead(tr.gen)
        : tr.mode === MODE_DRUM && drumLane(tr).hits > 0 ? drumEucHead(drumLane(tr)) : playheadStep(sel);
    return h < 0 ? -1 : pageOf(h);
}
function setPage(p) {
    const tr = tracks[sel];
    p = clamp(p, 0, viewMaxPage(tr));
    if (p === page) return;
    page = p;
    const pp = playingPage();
    pageFollow = pp < 0 || pp === page;
    showToast(genSteps(tr) ? "PAGE " + (page + 1) + " OF " + (viewMaxPage(tr) + 1)
        : page > loopLastPage(tr) ? "PAGE " + (page + 1) + " +" : "PAGE " + (page + 1) + " OF " + (loopLastPage(tr) + 1));
    paintLeds();
    needsDraw = true;
}
/* A step with notes on the "+" page: the loop grows to take that page in. */
function growLoopFor(i) {
    const tr = tracks[sel];
    if (pageOf(i) > loopLastPage(tr) && i >= tr.start) setLoop(tr.start, (pageOf(i) + 1) * PAGE - tr.start);
}
/* Shift + Step 15 (Move): double the loop, notes and values, up to 4 pages. */
function doubleLoop() {
    const tr = tracks[sel];
    if (tr.start + 2 * tr.length > STEPS) { showToast("MAX " + PAGES + " PAGES"); return; }
    history.checkpoint(sel, gid, tr);
    const sets = drumOn(tr) ? Array.from({ length: DRUM_LANES }, (_, k) => laneSet(tr, k)) : [tr];   /* a kit: every drum's lane */
    for (const st of sets) {
        for (let k = 0; k < tr.length; k++) {
            const a = tr.start + k, b = a + tr.length;
            st.steps[b] = st.steps[a].slice();
            for (const f of STEP_FIELDS) st[f][b] = st[f][a];
            if (st === tr) sendStep(sel, b);
        }
    }
    if (drumOn(tr)) sendDrum(sel);
    const len = tr.length * 2;
    tr.length = len;                                 /* not setLoop: a generated track keeps what was doubled */
    dsp("loop", [sel, tr.start, len]);
    showToast("LOOP DOUBLED: " + len + " STEPS");
    paintLeds();
    needsDraw = true;
}

function setLoopMode(on) {
    loopMode = on;
    loopEdit.reset();
    paintLeds();
    needsDraw = true;
}

/* Loop button: a tap latches Loop mode (tap again to leave); a long hold, or
 * a hold you used, is momentary. */
let loopRotGid = 0;                /* one undo per Loop hold's rotations */
function onLoopButton(down) {
    if (down) {
        loopRotGid = ++gid;
        loopPressAt = Date.now(); loopUsed = false;
        loopTurnedOn = !loopMode;
        if (loopMode) setLoopMode(false); else setLoopMode(true);
        return;
    }
    if (loopTurnedOn && loopMode && (loopUsed || Date.now() - loopPressAt >= LOOP_HOLD_MS)) setLoopMode(false);
}

/* Loop mode: the pages sit on the last step buttons: 9-16 for 8 pages. */
const LOOP_PAGE_FIRST = PAGE - PAGES;
function onLoopStep(i) {
    loopUsed = true;
    if (i >= PAGES) return;                          /* the step buttons are pages here */
    const next = loopEdit.press(i, Date.now());
    if (next && cycleOwner(tracks[sel])) setCycleSteps(sel, next.start + next.len);   /* Euclid / Gen: up to that page's end */
    else if (next) setLoop(next.start, next.len);
    paintLeds();
    needsDraw = true;
}

/* ---- copy / paste ---- */

/*
 * Copy + steps. The first step pressed is the source; holding it and pressing
 * another makes the source a range (as Loop does). Once the source steps are
 * let go, each step pressed pastes the copy starting there (past step 16 is
 * dropped). Each paste is one undo.
 */
let copySrcHeld = -1;             /* first source step, while still held */
let extendTarget = -1;            /* the step pressed to stretch a held step's length to */
/* More filled steps pressed while one is held: they join it, so knobs and arrows edit them all (Move). */
const heldMore = new Set();
/* Steps pressed together (within this of the first), or while an empty step
 * is held: each a tap of its own (toggled when let go), as if pressed alone.
 * Not a filled step, then a later empty one: however quick, that's its length (user 2026-12-18). */
const STEP_TOGETHER_MS = 150;
const stepTaps = new Map();       /* step -> when pressed */
function heldSteps() { return hold.held < 0 ? [] : [hold.held, ...[...heldMore].filter((x) => x !== hold.held)]; }

/* Loop mode + Copy: the step buttons are pages. The first page pressed is
 * copied; each one after it gets it pasted (a page past the loop grows it). */
function onCopyPage(p) {
    if (p >= PAGES) return;
    const tr = tracks[sel];
    if (!clip || clip.kind !== "page") {
        clip = { kind: "page", steps: Array.from({ length: PAGE }, (_, k) => stepData(tr, p * PAGE + k)) };
        showToast("PAGE " + (p + 1) + " COPIED");
        return;
    }
    history.checkpoint(sel, gid, tr);
    clip.steps.forEach((d, k) => {
        const j = p * PAGE + k;
        tr.steps[j] = d.notes.slice();
        for (const f of STEP_FIELDS) tr[f][j] = d[f];
        sendStep(sel, j);
    });
    usedChannels.add(sel);
    if (p > loopLastPage(tr) && p * PAGE >= tr.start) setLoop(tr.start, (p + 1) * PAGE - tr.start);
    showToast("PASTED TO PAGE " + (p + 1));
    paintLeds();
}
function stepData(tr, i) {
    const d = { notes: tr.steps[i].slice() };
    for (const f of STEP_FIELDS) d[f] = tr[f][i];
    return d;
}
function onCopyStep(i, on) {
    const tr = tracks[sel];
    if (!on) { if (i === copySrcHeld) copySrcHeld = -1; return; }
    if (!clip) {
        clip = { kind: "steps", steps: [stepData(tr, i)] };
        copySrcHeld = i;
        showToast(tr.steps[i].length ? "STEP " + (i + 1) + " COPIED" : "STEP " + (i + 1) + " COPIED (EMPTY)");
    } else if (clip.kind === "steps" && copySrcHeld >= 0) {
        const a = Math.min(copySrcHeld, i), b = Math.max(copySrcHeld, i);
        clip.steps = [];
        for (let k = a; k <= b; k++) clip.steps.push(stepData(tr, k));
        showToast("STEPS " + (a + 1) + "-" + (b + 1) + " COPIED");
    } else if (clip.kind === "steps") {
        history.checkpoint(sel, gid, tr);
        let n = 0;
        clip.steps.forEach((d, k) => {
            const j = i + k;
            if (j >= STEPS) return;
            tr.steps[j] = d.notes.slice();
            if (d.notes.length) growLoopFor(j);
            for (const f of STEP_FIELDS) tr[f][j] = d[f];
            sendStep(sel, j);
            n++;
        });
        usedChannels.add(sel);
        showToast(n === 1 ? "PASTED TO STEP " + (i + 1) : "PASTED TO " + (i + 1) + "-" + (i + n));
    }
    paintLeds();
}

function copyTrack(t) {
    if (!clip) {
        clip = {
            kind: "track", from: t, snap: snapTrack(tracks[t]), start: tracks[t].start, len: tracks[t].length, mode: tracks[t].mode,
            euc: { op: tracks[t].euc.op, v: tracks[t].euc.v.map(copyVoice) },
            gen: { ...tracks[t].gen, pool: tracks[t].gen.pool.slice() }, genBase: tracks[t].genBase,
            poly: JSON.parse(JSON.stringify(tracks[t].poly)), cperf: JSON.parse(JSON.stringify(tracks[t].cperf)), strum: tracks[t].strum,
            drum: { accent: tracks[t].accent, lanes: JSON.parse(JSON.stringify(tracks[t].drum.lanes)) },
        };
        showToast("T" + (t + 1) + " COPIED");
    } else if (clip.kind === "track") {
        if (t === clip.from) return;
        const tr = tracks[t];
        if (tr.mode !== clip.mode) {                    /* the copy plays as it did: its mode (and so its sequence) too */
            switchGroup(tr, groupOf(tr.mode), groupOf(clip.mode));
            tr.mode = clip.mode;
            sendArp(t);
            if (t === sel) updatePads();
        }
        history.checkpoint(t, gid, tr);
        applySnap(tr, clip.snap);
        tr.euc = { op: clip.euc.op, v: clip.euc.v.map(copyVoice) };
        tr.gen = { ...clip.gen, pool: clip.gen.pool.slice() }; tr.genBase = clip.genBase;
        if (clip.poly) tr.poly = JSON.parse(JSON.stringify(clip.poly));
        if (clip.cperf) { tr.cperf = JSON.parse(JSON.stringify(clip.cperf)); tr.strum = clip.strum; }
        if (clip.drum) { tr.accent = clip.drum.accent; tr.drum.lanes = JSON.parse(JSON.stringify(clip.drum.lanes)); }
        sendEuc(t); sendGen(t); sendPoly(t); sendDrum(t);
        if (tr.start !== clip.start || tr.length !== clip.len) {
            tr.start = clip.start; tr.length = clip.len;
            dsp("loop", [t, tr.start, tr.length]);
        }
        usedChannels.add(t);
        resendAll(t);
        showToast("PASTED TO T" + (t + 1));
    }
    paintLeds();
}

/* Re-send EVERY step of a track, empty ones too (after undo, redo, clear). */
function resendAll(t) {
    if (tracks[t].mode === MODE_DRUM) { sendDrum(t); return; }   /* Drum: the whole kit */
    for (let i = 0; i < STEPS; i++) sendStep(t, i);
}

/* Clear a track's steps (notes and step values); its settings stay. */
/* Session view, Delete + a track's pad: the WHOLE track back to new: every
 * sequence (Notes, Arp's, ...) emptied and Arp / Euclid / Gen / POLY settings,
 * EVOL / SPICE / transpose / a keyboard lock back to the defaults. It keeps its
 * mode, loop, rate, output, channel, mute, pads, CC knobs and LFO. One undo. */
function clearWholeTrack(t, toNotes = false) {
    const tr = tracks[t], before = clonePattern(tr), d = createTrack();
    gid++;
    if (toNotes && tr.mode !== MODE_DRUM) tr.mode = tr.b1 = MODE_NOTES;
    for (let i = 0; i < STEPS; i++) { tr.steps[i] = []; resetStepValues(tr, i); }
    tr.sets = {};
    tr.arp = d.arp; tr.latch = 0; dsp("latch", [t, 0]);
    tr.euc = d.euc; tr.eucNotes = d.eucNotes;
    tr.gen = d.gen; tr.genBase = d.genBase;
    tr.poly = polyCleared();
    tr.drum = drumDefaults();                            /* the live steps (lane 1's) were emptied above */
    tr.trans = 0; tr.mutAmt = 0; tr.spice = 0;
    if (clearMotion(tr)) dsp("mclr", [t, -1]);
    if (tr.mlocks && Object.keys(tr.mlocks).length) { tr.mlocks = {}; moono.sendLocks(t); }
    if (kbLock[t]) { kbLock[t] = 0; dsp("ktr", [t, 0]); }
    applyMutation(t);
    resendAll(t);
    sendArp(t); sendEuc(t); sendGen(t); sendPoly(t); sendDrum(t);
    markDirty();
    const after = clonePattern(tr);
    history.custom(() => restoreWhole(t, before), () => restoreWhole(t, after));
    paintLeds(); needsDraw = true;
    showToast("T" + (t + 1) + " CLEARED");
}

/* A track made a DFAM: what it played before goes (user 2026-12-18: an old Euclid pattern went on into the DFAM, unseen);
 * Undo brings it back. Not while the Output row is being turned: DFAM is only the last one passed until then. */
let dfDitch = -1;
function ditchOldSequence() {
    if (dfDitch < 0 || menu.editing) return;
    const t = dfDitch, tr = tracks[t];
    dfDitch = -1;
    if (!dfamTrack(tr) || isEmptyPattern(tr)) return;
    clearWholeTrack(t, true);
    if (t === sel) updatePads();
    showToast("OLD SEQUENCE CLEARED: UNDO = BACK", 1500);
}

/* a MOONO track's automation: cleared with the track, whatever its mode (user 2026-12-12) */
function clearMoonoAuto(t) {
    const tr = tracks[t];
    if (!tr.mlocks || !Object.keys(tr.mlocks).length) return false;
    tr.mlocks = {}; moono.sendLocks(t); markDirty();
    return true;
}
/* Delete + a mode button (user 2026-12-14; Delete held alone cleared by accident): Performance, its
 * live changes back; Gen, a new line (a new VARY, the rest kept); the rest, cleared (Euclid, GEARS:
 * reset). Moono's screen too. */
function deleteModeButton(i) {
    if (i === MODE_PERFORMANCE) { resetLiveChanges(sel); return; }
    if (tracks[sel].mode === MODE_GEN) { regenGen(sel); return; }
    clearTrack(sel);
    if (entry) { entry.cursor = tracks[sel].start; entry.ties = 0; entry.pending = false; entryShowCursor(); }   /* step entry: start again from step 1 */
}
function regenGen(t) {
    const g = tracks[t].gen, [lo, hi] = GEN_LIMITS.seed;
    let s = g.seed;
    while (s === g.seed) s = lo + Math.floor(Math.random() * (hi - lo + 1));
    g.seed = s;
    g.mute = [];                                         /* (muted steps belonged to the old line) */
    sendGen(t); markDirty(); paintLeds(); needsDraw = true;
    showToast("T" + (t + 1) + " NEW LINE #" + s);
}
function clearTrack(t) {
    const tr = tracks[t];
    /* Arp / Euclid / Gen: clearing also puts every knob back to its default,
     * and Gen's / Euclid's notes too (Gen: C2, walking the scale; Euclid: the
     * voices' C2 / G2). Euclid's hits and Gen's density go to 0, so the track
     * is silent until you turn them up. */
    if (tr.mode === MODE_DRUM) { clearMoonoAuto(t); clearLane(t, tr.drum.sel); return; }   /* Drum: the selected drum's lane (the kit: Session view) */
    if (tr.mode === MODE_POLY) {
        clearMoonoAuto(t);
        tr.poly = polyCleared();
        sendPoly(t); markDirty(); paintLeds();
        showToast("T" + (t + 1) + " CLEARED, KNOBS RESET");
        return;
    }
    if (tr.mode === MODE_GEN) {
        clearMoonoAuto(t);
        tr.gen = { ...GEN_DEFAULTS, ...GEN_LINE_DEFAULTS, pool: [], dens: 0 };
        tr.genBase = -1;
        delete tr.gen.base;
        sendGen(t); markDirty(); paintLeds();
        showToast("T" + (t + 1) + " CLEARED, KNOBS RESET");
        return;
    }
    if (tr.mode === MODE_EUCLID) {
        clearMoonoAuto(t);
        tr.euc.op = 0;
        tr.euc.v = tr.euc.v.map((v, k) => ({ ...copyVoice(EUC_VOICE_DEFAULTS[k]), hits: 0 }));
        sendEuc(t); markDirty(); paintLeds();
        showToast("T" + (t + 1) + " CLEARED, KNOBS RESET");
        return;
    }
    if (tr.mode === MODE_ARP) {
        arpLive[t] = []; dsp("aclr", [t]);              /* the latched / held arp's notes too */
        if (arpShift[t]) { arpShift[t] = 0; dsp("ash", [t, 0]); }
        tr.arp = { ...ARP_DEFAULTS };
        sendArp(t);
        if (tr.speed !== SPEED_DEFAULT) { tr.speed = SPEED_DEFAULT; dsp("spd", [t, SPEEDS[SPEED_DEFAULT].pps]); }
        markDirty();
    }
    const auto = !!(tr.mlocks && Object.keys(tr.mlocks).length);   /* a MOONO track's automation goes with it (user 2026-12-11) */
    if (!tr.steps.some((n) => n.length) && !auto) { showToast("T" + (t + 1) + (tr.mode === MODE_ARP ? " KNOBS RESET" : " EMPTY")); return; }
    const before = auto ? clonePattern(tr) : null;
    if (!auto) history.checkpoint(t, gid, tr);
    for (let i = 0; i < STEPS; i++) {
        tr.steps[i] = [];
        resetStepValues(tr, i);
    }
    if (auto) {                                          /* one undo: the notes and the automation back */
        tr.mlocks = {}; moono.sendLocks(t); markDirty();
        const after = clonePattern(tr);
        history.custom(() => restoreWhole(t, before), () => restoreWhole(t, after));
    }
    resendAll(t);
    showToast("T" + (t + 1) + (tr.mode === MODE_ARP ? " CLEARED, KNOBS RESET" : " CLEARED"));
}

/* Delete + step: wipe it completely, notes and every step value. */
function clearStep(i) {
    const tr = tracks[sel];
    const auto = !!tr.mlocks && Object.values(tr.mlocks).some((l) => l.slice(i * MOONO_SUB, i * MOONO_SUB + MOONO_SUB).some((x) => x !== null));   /* its Moono values too */
    if (!tr.steps[i].length && !auto) return;
    const before = auto ? clonePattern(tr) : null;
    if (!auto) history.checkpoint(sel, gid, tr);
    tr.steps[i] = [];
    resetStepValues(tr, i);
    if (auto) {
        for (const [k, l] of Object.entries(tr.mlocks)) { l.fill(null, i * MOONO_SUB, i * MOONO_SUB + MOONO_SUB); if (!l.some((v) => v !== null)) delete tr.mlocks[k]; }
        moono.sendLocks(sel); markDirty();
        const t = sel, after = clonePattern(tr);
        history.custom(() => restoreWhole(t, before), () => restoreWhole(t, after));
    }
    sendStep(sel, i);
    showToast("STEP " + (i + 1) + " CLEARED");
}

function undoRedo(redo) {
    const t = redo ? history.redo(tracks) : history.undo(tracks);
    if (t === -2) { showToast(redo ? "REDO" : "UNDO"); return; }   /* a pattern slot paste / clear */
    if (t < 0) { showToast(redo ? "NOTHING TO REDO" : "NOTHING TO UNDO"); return; }
    dsp("loop", [t, tracks[t].start, tracks[t].length]);
    if (t === sel) page = Math.min(page, maxPage(tracks[t]));
    applyMutation(t);                                    /* MUT worked out from the notes now there */
    resendAll(t);
    showToast((redo ? "REDO" : "UNDO") + (t !== sel ? " T" + (t + 1) : ""));
}

/* Re-send every filled step of a track (after its transpose changes). */
function resendTrack(t) {
    tracks[t].steps.forEach((n, i) => { if (n.length) sendStep(t, i); });
}

/* Key or scale changed: transposed tracks move with it. */
/* ---- FOLLOW ----
 * One chord source per project (Keys & Scales): the DSP gets each of its
 * steps' chord root as a scale degree; a track with Follow on moves its
 * notes by it (+ its own HARMony interval) as they play. Session view:
 * knob 5 = HARM, top-row pad 5 = Follow on / off (the selected track). */
const C_FOLLOW = 7;               /* Vivid Yellow: Chords' colour (FOLLOW follows chords), no track's */
/* The chord source's roots, in scale steps from home (follow.mjs). */
function sendChordDegs() {
    chordDirty = false;
    const tr = tracks[chordSrc];
    if (!tr) return;
    const d = tr.mode === MODE_NOTES || tr.mode === MODE_CHORDS ? chordSteps(tr.steps, tr.start, tr.length, root, scale) : new Array(STEPS).fill(CHORD_REST);
    for (let f = 0; f < STEPS; f += 16) dsp("cdg", [f, ...d.slice(f, f + 16)]);
}
let chordDirty = false;           /* the source's steps changed: its roots go again next tick */
function sendChordSrc() {
    dsp("csrc", [chordSrc]);
    if (chordSrc >= 0) sendChordDegs();
}
function sendFollow(t) {
    const tr = tracks[t];
    dsp("fol", [t, tr.follow && t !== dryTrack ? 1 : 0, tr.harm, tr.fmode ? 1 : 0]);   /* DRY: off for now */
    sendFollowShape(t);
    markDirty(); paintLeds(); needsDraw = true;
}
/* RNGE's zone (round the middle of the track's own notes) and PHRS. */
function followCentre(t) {
    const tr = tracks[t];
    const lists = tr.mode === MODE_GEN ? [[tr.genBase >= 0 ? tr.genBase + 6 : 54]]
        : tr.mode === MODE_EUCLID ? tr.euc.v.map((v) => voiceNotes(v, tr))
        : tr.mode === MODE_POLY ? [0, 1].map((s) => [0, 1, 2, 3].map((k) => polyNote(tr, s, k)))
        : tr.steps;
    return notesCentre(lists) + (tr.mode === MODE_NOTES || tr.mode === MODE_CHORDS ? tr.trans * 2 : 0);
}
function sendFollowShape(t) {
    const tr = tracks[t];
    if (!tr.frange && !tr.fphrase && !sentShape[t]) return;
    sentShape[t] = 1;
    dsp("fshp", [t, tr.frange * 2, followCentre(t), tr.fphrase]);   /* (the DSP takes the whole width) */
}
const sentShape = new Uint8Array(16);
const shapeDirty = new Set();
/* Performance's FOLLOW pad: tap = on / off for the selected track. */
function toggleFollow() {
    if (chordSrc < 0) {                                  /* none picked yet: straight to picking it (user 2026-12-18) */
        menu.openAt(MENU_PAGES.keys, chordSrcItem); followWant = sel;
        showToast("PICK A FOLLOW TRACK", 1000);
        needsDraw = true; paintLeds();
        return;
    }
    if (!canFollow(sel)) { showToast(sel === chordSrc ? "T" + (sel + 1) + " IS THE FOLLOW TRACK" : dfamTrack(tracks[sel]) ? "DROMO DOESN'T FOLLOW" : "DRUM TRACKS DON'T FOLLOW", 1500); return; }
    tracks[sel].follow = tracks[sel].follow ? 0 : 1;
    sendFollow(sel);
    if (tracks[sel].follow && cantLead(chordSrc)) showToast("T" + (chordSrc + 1) + " IS " + cantLead(chordSrc) + ": FOLLOW NEEDS NOTES / CHORDS", 2000);
    else showToast("T" + (sel + 1) + (tracks[sel].follow ? " FOLLOWS T" + (chordSrc + 1) : " FOLLOW OFF"));
}
/* The Performance view's knobs and top pads: in Performance, or in Session
 * view while a track's pad is held (that track's, until it's let go). */
/* A Dromo track's pad held in Session view (user 2026-12-18): it opens Dromo, on the page it was left on, and stays there
 * (a tap only picks the track) */
let dfHold = null;                /* { pad, t, at } */
function dfHoldTick() {
    if (!dfHold) return;
    if (view !== "session" || !padsHeld[dfHold.pad] || sel !== dfHold.t || !dfamTrack(tracks[sel]) || sessionHeld) { dfHold = null; return; }
    if (Date.now() - dfHold.at < LONG_HOLD_MS || menu.open) return;
    const a = sessionAud[dfHold.pad];
    if (a) { dsp("aud", [a.t, a.note, 0, 0]); sessionAud[dfHold.pad] = null; }   /* (its release won't come to Session) */
    dfHold = null;
    setView("note"); paintLeds(); needsDraw = true;
}
/* (Dromo has no Performance) */
function sessionPerf() { if (view !== "session" || dfamTrack(tracks[sel])) return false; for (let i = 0; i < 16; i++) if (padsHeld[i]) return true; return false; }
function perfView() { return (performanceOn && view === "note") || sessionPerf(); }
function canFollow(t) { return !isDrum(tracks[t]) && !dfamTrack(tracks[t]) && t !== chordSrc; }

function resendTransposed() {
    sendChordSrc();                                      /* the roots' degrees are in the scale */
    tracks.forEach((tr, t) => {
        if (tr.mutAmt) applyMutation(t);                 /* Mutate works in scale steps of the key */
        if (tr.trans || tr.mutAmt || (!isDrum(tr) && (tr.mode === MODE_NOTES || tr.mode === MODE_CHORDS || tr.mode === MODE_ARP))) resendTrack(t);   /* MEL tracks move into the new key / scale */
        if (tr.mode === MODE_GEN) sendGen(t);
        if (tr.mode === MODE_POLY) sendPoly(t);
        if (tr.mode === MODE_EUCLID) sendEuc(t);         /* its notes snap into the new key / scale (what you played is kept) */
    });
}

/* The pads' fixed velocities and roll rates (Drum's right 4x4; none
 * otherwise), sent when they change. */
let sentPadTools = "";
function sendPadTools(drum) {
    const tr = tracks[sel];
    const v = drum ? padVels() : new Array(32).fill(0), r = drum ? padRolls() : new Array(32).fill(0);
    const key = v.join(",") + "/" + r.join(",");
    if (key === sentPadTools) return;
    sentPadTools = key;
    for (let first = 0; first < 32; first += 8) { dsp("pvel", [first, ...v.slice(first, first + 8)]); dsp("prol", [first, ...r.slice(first, first + 8)]); }
}
/* Recompute the pad notes for the selected track and send them to the DSP. */
function updatePads() {
    const tr = tracks[sel];
    sendPadTools(tr.mode === MODE_DRUM && !dfamTrack(tr));
    if (dfamTrack(tr)) {
        /* DFAM: every pad the UI's (rows 1-2 play its voice only with the song stopped: lib/dfamview.mjs) */
        padMap = new Array(32).fill(-1);
        padChords = [];
        for (let first = 0; first < 32; first += 8) dsp("pmap", [first, ...padMap.slice(first, first + 8)]);
        sentChords = [];
        dsp("pstr", [0]);
    } else if (tr.mode === MODE_DRUM) {
        /* Drum: the left 4x4 are the drums (Move's layout), the right 4x4 the
         * selected drum at 8 velocities (pvel) and 8 roll rates (prol) */
        padMap = Array.from({ length: 32 }, (_, i) => { const pl = padLane(i); return laneOut(tr, pl ? pl.lane : tr.drum.sel); });   /* USB: each drum's own note */
        padChords = [];
        for (let first = 0; first < 32; first += 8) dsp("pmap", [first, ...padMap.slice(first, first + 8)]);
        sentChords = [];
        dsp("pstr", [0]);
    } else if (tr.mode === MODE_CHORDS) {
        /* Chords: the bottom three rows are octaves, columns scale degrees;
         * each pad plays the chord on its degree, with the chord types held
         * on the top row, voiced from the last chord played (VOIC LEAD). */
        padMap = padNotes(LAYOUT_OCTAVES, root, scale, tr.octave);
        const cp = tr.cperf, colours = chordColours();
        const voiced = padMap.map((r, i) => (r < 0 || i >= COLOUR_PAD0 ? null : padVoicing(r, root, scale, {
            inv: cp.lead ? VOICE_LEAD : 0, bass: cp.bass, spread: cp.spread, colours, prev: chordPrev[sel], anchor: padMap[i & ~7] })));
        padUpper = voiced.map((v) => v && v.base);
        padChords = voiced.map((v) => v && v.notes);
        padChords.forEach((c, i) => {
            const key = sel + ":" + (c || []).join(",");
            if (sentChords[i] !== key) { sentChords[i] = key; dsp("pchd", [i, ...(c || [])]); }
        });
        dsp("pstr", [tr.strum]);
    } else {
        padMap = padNotes(tr.layout, root, scale, tr.octave);
        padChords = [];
        for (let first = 0; first < 32; first += 8) dsp("pmap", [first, ...padMap.slice(first, first + 8)]);
        sentChords = [];
        dsp("pstr", [0]);
    }
    const h = tr.mode === MODE_CHORDS && tr.cperf.hold ? 1 : 0;   /* Chords' HOLD (off anywhere else) */
    if (h !== sentHold) { sentHold = h; dsp("phold", [h]); }
    paintLeds();
    needsDraw = true;
}


const MODE_NAMES = ["NOTES", "CHORDS", "ARP", "EUCLID", "GEN", "GEARS", "DRUM"];

function setMode(m) {
    const tr = tracks[sel];
    overlayUntil = 0;                                    /* the last knob's overlay was the old mode's */
    if (tr.mode !== m) {
        const from = groupOf(tr.mode), to = groupOf(m);
        tr.mode = m;
        lastChordName = "";
        if (m === MODE_CHORDS || m === MODE_NOTES) tr.b1 = m;
        if (MODES_2.includes(m)) tr.b2 = m;
        if (m === MODE_GEN && tr.genBase < 0) tr.genBase = Math.min(...chord.chord);
        /* Notes and Chords share your notes; Arp, Euclid and Gen each play their
         * own sequence: switching puts one away and brings the other back. */
        const sw = switchGroup(tr, from, to);
        if (sw.changed) {
            resendAll(sel);
        }
        sendArp(sel);                                    /* Arp on or off for this track */
        sendEuc(sel);                                    /* Euclid on or off */
        sendGen(sel);                                    /* Gen on or off */
        sendPoly(sel);                                   /* POLY on or off */
        sendDrum(sel);                                   /* Drum on (the kit) or off */
        polyHeld = -1;
        updatePads();
        markDirty();
    }
    showToast(MODE_NAMES[m]);
}

/* Mode buttons, top to bottom (user 2026-12-19; changing mode takes Shift; a plain tap shows it):
 *   1 NOTES: your notes; again = the Chords pad layout (one sequence)
 *   2 ARP -> EUCLID -> GEN -> GEARS -> ARP, each its own sequence (a tap in Arp: latch; in Euclid: voice A <-> B)
 *   3 FX: a synth's (Moono's FX page; Dromo has its own buttons). Nothing on the others
 *   4 PERFORMANCE (and back out of Move's editor) */
const MODES_2 = [MODE_ARP, MODE_EUCLID, MODE_GEN, MODE_POLY], FX_BUTTON = 2;
let fxPress = null;                                      /* button 3 down on a Moono track: { t, at, used, from } */
function onFxButton() {
    if (tracks[sel].output !== OUT_MOONO) { if (shift) showToast("ARP EUCLID GEN GEARS: BUTTON 2", 1500); return; }
    if (menu.open) return;
    if (!moono.layer && view === "note" && hold.held >= 0) return;   /* (as Sample) */
    const from = view;
    if (view === "session") { setView("note"); routePads(); }
    fxPress = moono.fxDown(sel) ? { t: sel, at: Date.now(), used: false, from } : null;
    paintLeds(); needsDraw = true;
}
/* let go after a hold, or a knob turned: back where you were (as Sample) */
function onFxRelease() {
    const p = fxPress; fxPress = null;
    if (!p || !(p.used || Date.now() - p.at >= LOOP_HOLD_MS) || !moono.layer || moono.layer.t !== p.t) return;
    moono.fxLeave();
    if (p.from === "session" && view !== "session") setView("session");
    paintLeds(); needsDraw = true;
}
function onModeButton(i) {
    if (i === FX_BUTTON) { onFxButton(); return; }
    const tr = tracks[sel], left = !!moono.layer;
    if (left) moono.stop();                              /* off Moono's screen (FX or any page), to the button's own (user 2026-12-19) */
    if (i === MODE_PERFORMANCE) {
        if (moveLayer) { stopMoveLayer(); return; }      /* the Move knob layer: back to seque's */
        if (!performanceOn) togglePerformance(true);     /* again: stays (another mode button leaves) */
        return;
    }
    if (performanceOn) {                                 /* another mode button: back to the track's mode */
        togglePerformance(false);
        if (modeButtonOf(tr.mode) === i || !shift) return;   /* just back; changing mode needs Shift */
    }
    if (left && !shift) return;                          /* just back: no latch, no voice change */
    if (tr.mode === MODE_DRUM) { showToast(tr.output === 1 ? "DRUM KIT: TRACK SETTINGS > TYPE" : "DRUM TRACK: TRACK SETTINGS > TYPE", 1500); return; }   /* a drum track plays drums only */
    if (i === 1 && tr.mode === MODE_EUCLID && !shift) { toggleVoice(); return; }   /* in Euclid, a tap: voice A <-> B (Shift + it: on to Gen) */
    if (i === 1 && tr.mode === MODE_ARP && !shift) { toggleLatch(); return; }   /* in Arp, a tap: latch (not a mode change) */
    /* Changing mode takes Shift + the button (user, 2026-11-28: stray taps
     * were swapping the track's sequence); a plain tap only says so. */
    if (!shift) { showToast(MODE_NAMES[tr.mode] + ": SHIFT+BUTTON CHANGES", 1500); return; }
    if (i === 0) {
        if (tr.mode === MODE_NOTES || tr.mode === MODE_CHORDS) setMode(tr.mode === MODE_NOTES ? MODE_CHORDS : MODE_NOTES);
        else setMode(tr.b1);
        return;
    }
    const k = MODES_2.indexOf(tr.mode);                  /* button 2 again: the next of the four; from Notes the one last used */
    setMode(k >= 0 ? MODES_2[(k + 1) % MODES_2.length] : tr.b2);
}
function toggleLatch() {
    const tr = tracks[sel];
    tr.latch = tr.latch ? 0 : 1;
    dsp("latch", [sel, tr.latch]);
    if (!tr.latch && arpShift[sel]) { arpShift[sel] = 0; dsp("ash", [sel, 0]); }   /* unlatched: back as played */
    /* unlatched: the arp stops but keeps its notes (lit dim); latched again: they play */
    markDirty();
    showToast(tr.latch ? "LATCH ON" : "LATCH OFF");
    paintLeds();
}
/* Which mode button lights for a mode: Drum on the top one, with Notes (user, 2026-11-30). */
function modeButtonOf(mode) { return mode <= MODE_CHORDS || mode === MODE_DRUM ? 0 : 1; }

/* ---- Arp ---- */

/* After the arp speed, pattern or octaves change: those steps fit again. One undo. */
function refitArp(t, autos) {
    const tr = tracks[t];
    const change = autos.filter((i) => tr.len[i] !== arpAutoLen(tr, i, tr.steps[i].length));
    if (!change.length) return;
    history.checkpoint(t, gid, tr);
    for (const i of change) { tr.len[i] = arpAutoLen(tr, i, tr.steps[i].length); sendStep(t, i); }
}

function sendArp(t) {
    const tr = tracks[t], a = tr.arp;
    dsp("arp", [t, tr.mode === MODE_ARP ? 1 : 0, a.ptrn, ARP_SPEEDS[a.spd].pps, a.range, a.dist, a.steps, a.gate]);
    sendArpEvol(t);
}
/* EVOL on an Arp (user 2026-12-04): the engine changes notes inside its runs, step and pads' arps alike. */
function arpEvolSeed(tr) { return (tr.evoSeed || 1) & 0x7fffffff; }
function sendArpEvol(t) {
    const tr = tracks[t];
    dsp("aevo", [t, tr.mode === MODE_ARP ? evolAmt(tr) : 0, arpEvolSeed(tr), tr.evolDrift | 0]);
    dsp("ashz", [t, tr.mode === MODE_ARP ? shizAmt(tr) : 0, (tr.spiceSeed | 0) & 0x7fffffff]);   /* SHIZ inside the runs, new each round */
}

/* The key, for Arp distance: root and a 12-bit mask of the scale's pitch classes. */
function sendScale() {
    let mask = 0;
    for (const k of SCALES[scale].steps) mask |= 1 << k;
    dsp("scl", [root, mask]);
}

/* ---- Euclid: a two-voice rhythm generator (the DSP plays it) ----
 * Knobs: the current voice's VEL LEN TUNE RATE HITS ROT STEPS, + BOOL (shared).
 * A tap of Euclid's mode button (3) toggles voice A / B (the screen says which, big, for a moment).
 * Step buttons show the current voice and mute its hits. Pads set its notes
 * (pads held together = a chord); TUNE moves them through the scale. */
let eucVoice = 0;                  /* the current voice: 0 = A, 1 = B */
let voiceFlashUntil = 0;           /* "VOICE A / B" on the whole screen until then */
const VOICE_FLASH_MS = 700;
/* The notes a voice plays: its chord moved `tune` steps through the scale. */
function voiceNotes(v, tr) {                           /* tr: the voice's track (a DRUM track's notes stay as played) */
    const n = inKey(tr, v.notes);                        /* the notes you played, in today's scale, in the order added (PLAY: PLAYED) */   /* the notes you played, in today's scale, in the order added (PLAY: PLAYED) */
    return v.tune ? transposeInScale(n, root, scale, v.tune) || n : n;
}
function sendEuc(t) {
    if (t === dryTrack && !drySwapping) return dryView(t, () => sendEuc(t));   /* DRY: its live layers off */
    const tr = tracks[t], e = tr.euc;
    dsp("euc", [t, tr.mode === MODE_EUCLID ? 1 : 0, e.op]);
    dsp("acc", [t, tr.accent]);                         /* ACC's accent */
    dsp("espc", [t, shizAmt(tr), tr.spiceSeed | 0, tr.spiceEnd || 0]);   /* SPICE on its hits */
    e.v.forEach((v, k) => { dsp("ev", [t, k, v.hits, v.steps, v.rot, v.vel, v.len, SPEEDS[v.rate].pps, ...maskPieces(v.mute), ...voiceNotes(v, tr)]); dsp("eplay", [t, k, v.play || 0, v.oct || 1]); });
}
/* Euclid's colours: voice A blue, voice B red (pads, knob rings, steps). */
/* A / B (Euclid's voices, GEARS' sequencers): Pale Cyan and Light Amber, no
 * track's colour, so they never clash with a root in the track colour
 * (user, 2026-11-28); their dim shades: Azure dim, Bright Yellow dim. */
/* A / B: Blue-Violet and Muted Orange, saturated (the white playhead stands out
 * even at low brightness) and no track's colour. */
const VOICE_COLORS = [18, 4];
function voiceCol(v) { return VOICE_COLORS[v]; }
function voiceDimOf(v) { return 63 + 2 * voiceCol(v); }
function voiceColor() { return voiceCol(eucVoice); }
function voiceDim() { return voiceDimOf(eucVoice); }
function toggleVoice() {
    eucVoice = eucVoice ? 0 : 1;
    voiceFlashUntil = Date.now() + VOICE_FLASH_MS;
    paintLeds();
    needsDraw = true;
}
function eucOn(tr) { return tr.mode === MODE_EUCLID; }
/* The current voice's step under the playhead, or -1. */
function eucPlayhead(v) {
    if (!status || !status.play || !(status.pul >= 0)) return -1;
    return Math.floor(Math.max(0, trackPul()) / SPEEDS[v.rate].pps) % v.steps;
}

/* Euclid / Gen: Loop sets the steps (of the voice shown / of the line),
 * always from step 1; the track's own loop is Notes' (user, 2026-11-27). */
function cycleOwner(tr) { return tr.mode === MODE_EUCLID ? tr.euc.v[eucVoice] : tr.mode === MODE_GEN ? tr.gen : null; }
function cycleHead(tr) { return tr.mode === MODE_EUCLID ? eucPlayhead(tr.euc.v[eucVoice]) : tr.mode === MODE_GEN ? genPlayhead(tr.gen) : -1; }
function setCycleSteps(t, n) {
    const tr = tracks[t], o = cycleOwner(tr);
    n = clamp(n, 1, EUC_MAX_STEPS);                  /* Euclid and Gen: up to 4 pages of their own */
    if (!o || o.steps === n) return;
    o.steps = n;
    if (tr.mode === MODE_EUCLID) { o.hits = Math.min(o.hits, n); sendEuc(t); } else sendGen(t);
    page = Math.min(page, pageOf(n - 1));
    markDirty();
}

/* ---- Gen: a live melody line (the DSP loops it) ----
 * Knobs: VEL LEN TUNE RATE DENS RNGE STEPS VARY. Pads: one = the lowest note
 * (the whole scale up from it); several held together = only those notes.
 * TUNE moves them through the scale. Steps show the line and mute its notes. */
const GEN_COLOR = 10;                                 /* Dull Green (no track's colour) */
const GEN_DIM = 63 + 2 * GEN_COLOR;
function genLine(tr) {
    const base = snapToScale(tr.genBase >= 0 ? tr.genBase : 48, root, scale);   /* the notes you played, in today's scale */
    /* MOVE has no knob: the biggest jump grows with RNGE (2..7 scale steps), so a wide range sounds wide */
    const move = Math.max(tr.gen.move, Math.min(7, Math.round(tr.gen.range / 6)));
    const line = generateLine({ ...tr.gen, move }, tr.gen.steps, base, root, scale, snapNotes(tr.gen.pool, root, scale)).map((n) => (n === null ? -1 : n));
    const r = tr.gen.rot ? line.length - (tr.gen.rot % line.length) : 0;   /* Loop + Left / Right: the line rotated */
    const turned = r ? [...line.slice(r), ...line.slice(0, r)] : line;
    return evolAmt(tr) ? evolveLine(turned, evoRun(tracks.indexOf(tr)), evolAmt(tr), root, scale) : turned;   /* EVOL bends the line */
}
let genLineCache = null;          /* the selected track's line, for the step LEDs */
function sendGen(t) {
    if (t === dryTrack && !drySwapping) return dryView(t, () => sendGen(t));
    genLineCache = null;
    const tr = tracks[t], g = tr.gen;
    const line = genLine(tr);
    for (let off = 0; off < line.length; off += 16) dsp("gl", [t, off, ...line.slice(off, off + 16)]);   /* the line, 16 at a time */
    dsp("gen", [t, tr.mode === MODE_GEN ? 1 : 0, g.vel, g.len, SPEEDS[g.rate].pps, g.steps, ...maskPieces(g.mute)]);
}
/* ---- POLY (poly.mjs): 4 dividers moving two 4-step sequencers ----
 * Step buttons 1-4 / 5-8: sequencer 1 / 2 (tap = mute; hold + pad = its note,
 * 9-12 / 13-16: rhythm 1-4 -> A / B toggles, like the panel's SEQ 1 / 2 buttons.
 * The sequencers are A and B on screen. */
const POLY_ROUTE_FIRST = 8;
const POLY_ROUTE_TEXT = ["--", "A", "B", "AB"];
let polyHeld = -1, polyHeldUsed = false;   /* the POLY step button held (0-7) */
const POLY_COLORS = { get 0() { return voiceCol(0); }, get 1() { return voiceCol(1); } };   /* A teal, B amber (as Euclid's voices) */
/* GEARS' 8 notes as played ([A, B]): in the key (a MEL track), EVOL bending
 * them as one line. Worked out once per change, not per note. */
function polyPlayed(tr) {
    const run = evolAmt(tr) ? evoRun(tracks.indexOf(tr)) : null;
    const key = JSON.stringify([tr.poly.notes, tr.mutAmt, tr.dtype, root, scale]);
    const c = polyCache.get(tr);
    if (c && c.key === key && c.run === run) return c.notes;
    const keyed = tr.poly.notes.map((q) => (isDrum(tr) ? q.slice() : q.map((x) => snapToScale(x, root, scale))));
    const notes = evolAmt(tr) ? polyEvolved(keyed, run, evolAmt(tr), root, scale) : keyed;
    polyCache.set(tr, { key, run, notes });
    return notes;
}
function polyNote(tr, s, k) { return polyPlayed(tr)[s][k]; }
function sendPoly(t) {
    if (t === dryTrack && !drySwapping) return dryView(t, () => sendPoly(t));
    const tr = tracks[t], p = tr.poly;
    dsp("poly", [t, tr.mode === MODE_POLY ? 1 : 0, p.vel, p.len, SPEEDS[p.rate].pps, ...p.div, ...p.route]);
    for (let s = 0; s < 2; s++) dsp("pn", [t, s, ...[0, 1, 2, 3].map((k) => (p.mute[s].includes(k) ? -1 : polyNote(tr, s, k)))]);
    if (!p.svel) p.svel = [[0, 0, 0, 0], [0, 0, 0, 0]];
    for (let s = 0; s < 2; s++) dsp("psv", [t, s, ...p.svel[s]]);
}
/* Where each sequencer is now (step 0-3, -1 stopped), counted like the DSP:
 * fires since the origin, by inclusion-exclusion over the dividers routed to it. */
function polyPositions(p) {
    if (!status || !status.play || !(status.pul >= 0)) return [-1, -1];
    const pps = SPEEDS[p.rate].pps, tick = Math.floor(Math.max(0, trackPul()) / pps);
    const g = (a, b) => (b ? g(b, a % b) : a), l = (a, b) => (a / g(a, b)) * b;
    return [1, 2].map((bit) => {
        const ds = p.div.filter((d, k) => p.route[k] & bit);
        if (!ds.length) return -1;
        let fires = 0;                                   /* fires in [0, tick] */
        for (let mask = 1; mask < 1 << ds.length; mask++) {
            let m = 1, n = 0;
            ds.forEach((d, k) => { if (mask & (1 << k)) { m = l(m, d); n++; } });
            fires += (n % 2 ? 1 : -1) * (Math.floor(tick / m) + 1);
        }
        return (fires - 1) % 4;                          /* the step it last played */
    });
}
function polyTick() {
    if (!status || !status.play || !(status.pul >= 0)) return -1;
    return Math.floor(Math.max(0, trackPul()) / SPEEDS[tracks[sel].poly.rate].pps);
}
function onPolyStep(i, on) {
    const tr = tracks[sel], p = tr.poly;
    if (i < 8) {
        if (on) { polyHeld = i; polyHeldUsed = false; rerouteIfNeeded(); }
        else if (polyHeld === i) {
            if (!polyHeldUsed) {                         /* a tap: mute / unmute it */
                const s = i >> 2, k = i & 3;
                p.mute[s] = p.mute[s].includes(k) ? p.mute[s].filter((x) => x !== k) : [...p.mute[s], k];
                sendPoly(sel); markDirty();
            }
            polyHeld = -1;
            rerouteIfNeeded();
        }
    } else if (i >= POLY_ROUTE_FIRST && on) {            /* rhythm k -> SEQ 1 (9-12) / SEQ 2 (13-16): a toggle */
        const k = (i - POLY_ROUTE_FIRST) & 3, bit = i < 12 ? 1 : 2;
        p.route[k] ^= bit;
        sendPoly(sel); markDirty();
        showToast("RHYTHM " + (k + 1) + ": " + POLY_ROUTE_TEXT[p.route[k]]);
    }
    paintLeds(); needsDraw = true;
}
/* ---- Drum mode (drum.mjs): a Move drum kit, 16 lanes ----
 * Pads: the left 4x4 = the drums (tap = select; the DSP sounds it), the right
 * 4x4 = their mutes. The steps are the selected drum's lane (a Euclidean lane:
 * its pattern). Knobs: that drum's VELO LEN PROB, the kit's RATE, its Euclid
 * HITS STPS ROT, accents. */
function drumOn(tr = tracks[sel]) { return tr.mode === MODE_DRUM; }
/* A drum's name: a Move kit DRUM n; one sound its pitch (C3); a USB kit its
 * device's name for the note (KICK), else DRUM n and its note (DRUM 1 C1). */
function laneTitle(tr, k) {
    if (tr.output === 1) return "DRUM " + (k + 1);
    const n = laneOut(tr, k);
    if (oneSound(tr)) return noteName(n);
    return drumName(tr.device, n) || "DRUM " + (k + 1) + " " + noteName(n);
}
/* Track Type on a USB track (user 2026-12-05): MEL, DRUM (one sound at 16
 * pitches, chromatic from C3 = 60) or KIT (16 sounds: 36 up, or the device's
 * drum map): both the 16-pad drum layout (Drum mode), each pad a note on the
 * track's channel. Into an empty kit the track's notes come along (DRUM:
 * each on its own pitch's pad; KIT: each pitch a drum). DRUM <-> KIT keeps
 * the hits, lays the unused pads out again. Nothing is lost: the notes wait,
 * and MEL brings them back (the kit waits in turn). */
/* Output + channel (Track settings' Output). */
function setTrackOutput(o, ch, df = 0) {
    const tr = tracks[sel];
    if (o === OUT_MOONO && tr.output !== OUT_MOONO && tracks.filter((x) => x.output === OUT_MOONO).length >= MOONO_MAX) {
        showToast("MOONO / DROMO: " + MOONO_MAX + " TRACKS AT MOST", 1500); return;   /* each is a whole synth (CPU) */
    }
    const wantDf = o === OUT_MOONO && df ? 1 : 0;        /* DFAM: Moono's plugin on its DFAM engine */
    if (wantDf !== (tr.dfam ? 1 : 0)) {
        tr.dfam = wantDf; dfDitch = wantDf ? sel : -1; dfam.forget(sel); dfam.dropTemp(sel); dfam.openPanel(false);
        if (moono.layer) moono.stop();
        if (o === tr.output && typeof host_module_set_param === "function") host_module_set_param("mno:" + sel + ":engine", wantDf ? "dfam" : "moono");   /* (a new route: moono.tick gives it with the sound) */
    }
    if (o !== tr.output) {
        /* MOONO: the built-in synth; its CC knobs and the LFO's CC are its controls, by name.
         * Otherwise a device that doesn't live on the new output goes back to GENERIC (Move's own) */
        const was = tr.output;
        if (o === OUT_MOONO) { tr.device = "moono"; tr.mdev = 0; }
        else {
            const d = DEVICES.find((x) => x.id === tr.device);
            if (was === OUT_MOONO || !d || d.on !== (o === 1 ? "move" : "usb")) tr.device = "generic";
            tr.mdev = o === 1 && tr.device !== "generic" ? 1 : 0;
        }
        tr.cc = deviceSlots(tr.device); if (anyMotion(tr)) sendMotionCc(sel);
        if (was === OUT_MOONO) { moono.readSound(sel); if (moono.layer) moono.stop(); }   /* its sound kept for coming back */
        tr.output = o; dsp("rout", [sel, OUTPUTS[o].bits]);
        moono.giveSound(sel);
        if (tr.mode === MODE_DRUM) {                 /* a drum track stays one: a Move kit's pads 36 up, USB its drums' notes (a Move kit comes back a KIT) */
            if (o !== 1 && tr.dtype !== TYPE_DRUM) tr.dtype = o === OUT_MOONO ? TYPE_DRUM : TYPE_KIT;   /* MOONO: no KIT */
            sendDrum(sel); sendHum(sel); updatePads();
        }
    }
    if (ch >= 0 && ch !== tr.midiCh) { tr.midiCh = ch; dsp("och", [sel, ch]); }
    if (o === 0) tr.usbCh = ch;
    updatePads();                                        /* (DFAM in or out: its pads) */
    markDirty(); paintLeds();
}
/* Type (Track settings): MEL / DRUM / KIT, on any output. */
function setTrackType(v) {
    const tr = tracks[sel];
    if (tr.output !== 1) { setUsbType(v); markDirty(); return; }    /* USB / MOONO: DRUM (one sound) / KIT = Drum mode */
    if (v === TYPE_KIT) {                                /* MOVE: KIT = Move's drum rack (Drum mode); Move's own knobs */
        if (tr.mdev) { tr.mdev = 0; tr.device = "generic"; tr.cc = deviceSlots(tr.device); }
        if (tr.mode !== MODE_DRUM) setMode(MODE_DRUM);
    } else {
        if (tr.mode === MODE_DRUM) setMode(tr.b1);
        tr.dtype = v;
        if (v && tr.follow) { tr.follow = 0; sendFollow(sel); }   /* a drum doesn't follow */
        if (v && kbLock[sel]) setKbLock(sel, 0);    /* nor transpose */
        sendHum(sel); sendLive(sel);
    }
    markDirty(); paintLeds();
}
function setUsbType(v) {
    const tr = tracks[sel], now = tr.mode !== MODE_DRUM ? 0 : tr.dtype === TYPE_KIT ? 2 : 1;
    if (v === now) return;
    if (!v) { tr.dtype = 0; setMode(tr.b1); }
    else if (now) {                                      /* DRUM <-> KIT: same hits */
        tr.dtype = v; layoutEmpty(tr, deviceOf(tr.device).drums);
        sendDrum(sel); updatePads(); showToast(v === TYPE_KIT ? "KIT: 16 SOUNDS" : "DRUM: ONE SOUND", 1500);
    } else {
        const made = notesToKit(tr, notesSet(tr), -1, v === TYPE_DRUM);
        tr.dtype = v;
        layoutEmpty(tr, deviceOf(tr.device).drums);       /* (the kit isn't live yet) */
        if (tr.follow) { tr.follow = 0; sendFollow(sel); }   /* a drum doesn't follow */
        if (kbLock[sel]) setKbLock(sel, 0);              /* nor transpose */
        setMode(MODE_DRUM);
        showToast(made ? made + (made === 1 ? " NOTE" : " NOTES") + " > DRUMS" : v === TYPE_KIT ? "KIT: 16 SOUNDS" : "DRUM: ONE SOUND", 1500);
    }
    sendHum(sel); sendLive(sel); markDirty(); paintLeds();
}
function isDrum(tr = tracks[sel]) { return isDrumTrack(tr); }
function drumType(tr = tracks[sel]) { return tr.mode !== MODE_DRUM ? tr.dtype === 1 : oneSound(tr); }   /* one ROLE for the track (Performance knob 1) */
/* A MEL track's notes in today's key / scale (the nearest scale note, in
 * their order; what you wrote is kept, so switching back brings it back). */
function inKey(tr, notes) { return isDrum(tr) ? notes.slice() : [...new Set(notes.map((n) => snapToScale(n, root, scale)))]; }
/* HUM and ROLE to the DSP (a kit sends HUM with the kit). */
function sendHum(t) {
    if (t === dryTrack && !drySwapping) return dryView(t, () => sendHum(t));
    const tr = tracks[t];
    dsp("trole", [t, !isDrum(tr) ? -1 : tr.roleOn === 0 ? ROLE_TIGHT : tr.trole]);   /* -1: a MEL track (GROOVE: fully, or not at all on DRUMS only); ROLE off: as written */
    dsp("hum", [t, isDrum(tr) ? humAmt(tr) : 0]);
}
function drumLane(tr = tracks[sel]) { return tr.drum.lanes[tr.drum.sel]; }
function sendDrumLane(t, k) {
    const l = tracks[t].drum.lanes[k];
    dsp("dln", laneArgs(tracks[t], t, k));
    dsp("dck", [t, k, l.choke || 0]);
    if (l.hits > 0 && l.evel && l.evel.some(Boolean)) {   /* Euclid hits' own velocities (the DSP clears them when the hits move) */
        const v = eucVelSteps(l);
        for (let off = 0; off < 64; off += 16) dsp("dev", [t, k, off, ...v.slice(off, off + 16)]);
    }
}
/* A Euclidean drum hit held (its step button): -> { k, j, vel, own } or null. */
let eucHitHeld = -1, eucHitEdited = false;   /* (edited: VELO turned while held, so the release says nothing) */
function eucHitInfo() {
    const tr = tracks[sel];
    if (eucHitHeld < 0 || view !== "note" || !drumOn(tr)) return null;
    const k = tr.drum.sel, l = tr.drum.lanes[k], j = eucHitAt(l, eucHitHeld);
    if (j < 0) return null;
    const own = (l.evel && l.evel[j]) || 0;
    return { k, j, vel: own || l.vel, own: !!own };
}
/* The kit to the DSP: on / off; on: every lane and every hit (cleared first). */
function sendDrum(t) {
    if (t === dryTrack && !drySwapping) return dryView(t, () => sendDrum(t));   /* DRY: its live layers off */
    const tr = tracks[t], on = drumOn(tr);
    dsp("drum", [t, on ? 1 : 0, tr.accent]);
    if (!on) return;
    dsp("hum", [t, humAmt(tr)]);
    dsp("dclr", [t]);
    for (let k = 0; k < DRUM_LANES; k++) {
        sendDrumLane(t, k);
        const set = spicedLane(heard(tr), k, laneSet(tr, k));   /* SHIZ (+ Session SHIZ+; none: the lane as written) */
        for (let i = 0; i < STEPS; i++) if (set.steps[i].length) dsp("dh", hitArgs(set, t, k, i));
    }
}
/* A whole lane's hits: the filled ones, then the rest off in one command
 * (128 steps, 16 lanes: sending every step would flood the DSP). */
function sendLaneHits(t, k, set) {
    const on = [];
    for (let i = 0; i < STEPS; i++) if (set.steps[i].length) { on.push(i); dsp("dh", hitArgs(set, t, k, i)); }
    dsp("dlh", [t, k, ...maskPieces(on, STEPS)]);
}
/* A Euclidean lane's step under the playhead (it loops on its own length). */
function drumEucHead(l) {
    if (!status || !status.play || !(status.pul >= 0)) return -1;
    return Math.floor(Math.max(0, trackPul()) / SPEEDS[tracks[sel].speed].pps) % l.steps;
}
/* The hits accents spread over: a Euclidean lane's, else the hand hits in the loop. */
function drumHitCount(tr, k) {
    const l = tr.drum.lanes[k];
    if (l.hits > 0) return l.hits;
    const set = laneSet(tr, k);
    let n = 0;
    for (let i = tr.start; i < tr.start + tr.length && i < STEPS; i++) if (set.steps[i].length) n++;
    return n;
}
function selectDrum(k) {
    const tr = tracks[sel];
    if (!selectLane(tr, k)) return;
    page = Math.min(page, viewMaxPage(tr));
    updatePads();                                        /* the right 4x4 play the selected drum */
    markDirty();
}
/* Delete + the mode button / Delete + a drum pad: that drum's lane emptied (hand
 * hits and Euclid); the kit's other lanes stay. One undo. */
function clearLane(t, k) {
    const tr = tracks[t], l = tr.drum.lanes[k], set = laneSet(tr, k);
    if (!set.steps.some((n) => n.length) && !l.hits) { showToast("DRUM " + (k + 1) + " EMPTY"); return; }
    const before = clonePattern(tr);
    for (let i = 0; i < STEPS; i++) { set.steps[i] = []; resetStepValues(set, i, l.vel, l.len); }
    l.hits = 0; l.acnt = 0;
    sendDrum(t); markDirty(); paintLeds(); needsDraw = true;
    const after = clonePattern(tr);
    history.custom(() => restoreWhole(t, before), () => restoreWhole(t, after));
    showToast("DRUM " + (k + 1) + " CLEARED");
}
function onDrumPad(i, on) {
    const pl = padLane(i), tr = tracks[sel];
    if (deleteHeld && recState === "rec" && pl) {   /* recording, Delete held: the eraser (Move) */
        deleteUsed = true;
        if (on) { erasePads.add(i); eraseNext = null; } else erasePads.delete(i);
        return;
    }
    const tool = padTool(i);
    if (tool && on) onDrumTool(tool);
    if (pl && on) drumNudge = 0;
    if (!pl || !on) { paintLeds(); return; }
    gid++;
    const l = tr.drum.lanes[pl.lane];
    if (muteHeld) {                                      /* Mute + drum pad: that drum muted / back */
        l.mute = l.mute ? 0 : 1;
        sendDrumLane(sel, pl.lane); markDirty();
        showToast("DRUM " + (pl.lane + 1) + (l.mute ? " MUTED" : " ON"));
    } else if (deleteHeld) { deleteUsed = true; clearLane(sel, pl.lane); }
    else if (shift && hold.held < 0) { selectDrum(pl.lane); if (!laneMenuOpen()) openMenu("lane"); }   /* Shift + drum pad: its own settings */
    else if (hold.held < 0) selectDrum(pl.lane);         /* (a step held: its lane stays) */
    paintLeds(); needsDraw = true;
}
/* The right 4x4 (the DSP plays them): a velocity pad is also the selected
 * drum's velocity for new hits (a step held: that hit's); a roll pad says
 * its rate. */
function onDrumTool(tool) {
    const tr = tracks[sel], k = tr.drum.sel, l = tr.drum.lanes[k];
    if (muteHeld || deleteHeld || shift) return;
    if (tool.roll !== undefined) { showToast("ROLL " + ROLL_RATES[tool.roll].label); return; }
    const v = DRUM_VELS[tool.vel];
    if (hold.held >= 0) {
        const hits = heldSteps().filter((h) => tr.steps[h].length);
        if (!hits.length) return;
        history.checkpoint(sel, gid, tr);
        for (const h of hits) { tr.vel[h] = v; sendStep(sel, h); }   /* every held hit */
        markDirty();
        showToast((hits.length > 1 ? hits.length + " HITS VEL " : "HIT VEL ") + v);
        return;
    }
    if (l.vel === v) return;
    l.vel = v;
    sendDrumLane(sel, k); markDirty();
    showToast("DRUM " + (k + 1) + " VEL " + v);
}
/* Capture on a Drum track: the Euclidean lanes become hand hits over the
 * loop (Euclid off for them). One undo brings them back. */
/* Performance + Capture on a kit with SPICE on: each hand lane's spice
 * written into its hits (as heard), SPICE off. One undo brings it back. */
function bakeKitSpice(t) {
    const tr = tracks[t];
    gid++;
    const before = clonePattern(tr);
    for (let k = 0; k < DRUM_LANES; k++) {
        const set = laneSet(tr, k), sp = spicedLane(tr, k, set);
        if (sp === set) continue;
        set.steps.forEach((_, i) => { set.steps[i] = sp.steps[i]; });
        for (const f of STEP_FIELDS) if (sp[f]) sp[f].forEach((v, i) => { set[f][i] = v; });
    }
    tr.spice = 0;
    sendDrum(t); markDirty(); paintLeds(); needsDraw = true;
    const after = clonePattern(tr);
    history.custom(() => restoreWhole(t, before), () => restoreWhole(t, after));
    showToast("CAPTURED SHIZ");
}
function drumCapture() {
    const tr = tracks[sel];
    if (!tr.drum.lanes.some((l) => l.hits > 0)) { showToast("NO EUCLID LANES TO CAPTURE"); return; }
    gid++;
    const t = sel, before = clonePattern(tr);
    const ks = bakeEuclid(tr);
    sendDrum(t); markDirty(); paintLeds(); needsDraw = true;
    const after = clonePattern(tr);
    history.custom(() => restoreWhole(t, before), () => restoreWhole(t, after));
    showToast("CAPTURED " + ks.length + (ks.length === 1 ? " LANE" : " LANES"));
}
function paintDrumPads(col, dim) {
    const tr = tracks[sel], d = tr.drum;
    for (let i = 0; i < 32; i++) {
        const pl = padLane(i);
        if (!pl) {                                       /* the right 4x4: velocity levels (blue), rolls (orange; triplets lighter) */
            const tool = padTool(i), l = d.lanes[d.sel];
            if (tool.vel !== undefined) leds.pad(i, padsHeld[i] ? C_WHITE : DRUM_VELS[tool.vel] === l.vel ? C_VELPAD : C_VELPAD_DIM);
            else leds.pad(i, padsHeld[i] ? C_WHITE : tool.roll < 4 ? C_REPEAT_DIM : C_ROLL_T_DIM);
            continue;
        }
        const l = d.lanes[pl.lane], note = laneOut(tr, pl.lane);
        const has = l.hits > 0 || laneHasHits(tr, pl.lane);
        const one = oneSound(tr);                        /* one sound (user 2026-12-05): its roots in the track colour, as every mode; the selected drum light grey */
        leds.pad(i, padsHeld[i] || soundingNote(note) ? C_WHITE  /* the kit's groove: every drum flashes as it plays */
            : pl.lane === d.sel ? (one ? C_LIGHTGREY : col)
            : l.mute ? C_OFF
            : one && isRoot(note, root) ? col
            : has ? dim : C_DARKGREY);
    }
}

function genPlayhead(g) {
    if (!status || !status.play || !(status.pul >= 0)) return -1;
    return Math.floor(Math.max(0, trackPul()) / SPEEDS[g.rate].pps) % g.steps;
}

function selectTrack(t) {
    if (t === sel) return;
    perfRelease();
    sel = t;
    dfRestored = dfam.focus(t, dfamTrack(tracks[t]));    /* a DFAM track: back on the page it was left on (user 2026-12-17) */
    overlayUntil = 0;                                    /* the last knob's overlay was the old track's */
    if (laneMenuOpen() && tracks[t].mode !== MODE_DRUM) menu.close();   /* a drum's settings: kits only */
    lastChordName = "";
    const pp = playingPage();
    page = pp >= 0 ? pp : pageOf(tracks[t].start);
    pageFollow = true;
    usedChannels.add(t);
    if (view === "note") { sentPadsTarget = padsTarget(); dsp("pads", [sentPadsTarget, 0]); }
    updatePads();
    takeoverFollow(t);
}
/* A track picked while something else has the knobs (user 2026-12-13): Moono's screen / Move's
 * editor go with you to a track of the same kind, and close on any other (back to seque's).
 * CC mode is the USB track's own and simply isn't there on the others. */
function takeoverFollow(t) {
    const tr = tracks[t];
    if (moono.layer && moono.layer.t !== t) {
        const fx = moono.fxShown();                      /* (on FX: the next synth's FX) */
        moono.stop();
        if (tr.output === OUT_MOONO && view === "note") {
            if (!tr.dfam) { if (fx) moono.fxDown(t); else moono.start(t); }
            else if (!dfRestored) { if (fx) dfam.setPage(2); else dfam.openPanel(true); }
        }
    }
    else if (dfam.ui.panel && !tr.dfam && tr.output === OUT_MOONO && view === "note" && !moono.layer) { dfam.openPanel(false); moono.start(t); }
    if (moveLayer && moveLayer.t !== t) { stopMoveLayer(); if (tr.output === 1 && moveTrackOf(tr) >= 0 && view === "note") startMoveLayer(); }
    paintLeds();
}

function setView(v) {
    view = v;
    /* In Session view the pads pick tracks, so they must not play notes. */
    routePads();
}

/* A USB drum track's 16 notes an octave up / down (Up / Down), all or none. */
function drumOctaveOk(tr, d) { return tr.drum.lanes.every((_, k) => { const n = laneOut(tr, k) + 12 * d; return n >= 0 && n <= 127; }); }
function shiftDrumOctave(d) {
    const tr = tracks[sel];
    if (!drumOctaveOk(tr, d)) { showToast(d > 0 ? "DRUMS: HIGHEST" : "DRUMS: LOWEST"); return; }
    for (let k = 0; k < DRUM_LANES; k++) { tr.drum.lanes[k].note = laneOut(tr, k) + 12 * d; sendDrumLane(sel, k); }
    updatePads(); markDirty(); paintLeds(); needsDraw = true;
    showToast("DRUMS " + (d > 0 ? "+" : "-") + "1 OCT: " + noteName(laneOut(tr, 0)) + "-" + noteName(laneOut(tr, DRUM_LANES - 1)));
}
function shiftOctave(d) {
    const tr = tracks[sel];
    if (tr.mode === MODE_DRUM) { if (tr.output !== 1) shiftDrumOctave(d); return; }   /* a Move kit's pads are fixed */
    const o = clamp(tr.octave + d, OCTAVE_MIN, OCTAVE_MAX);
    if (o !== tr.octave) { tr.octave = o; updatePads(); }
}

/* A slot pad: playing bright, queued flashing, used dim, empty off; the
 * one copied (Copy held) white. */
function slotColor(k) {
    if (clip && clip.kind === "slot" && clip.k === k) return C_WHITE;
    if (patQueued && patQueued.slot === k) return Math.floor(Date.now() / 250) % 2 ? C_PERFORMANCE : C_OFF;
    if (pats[sel].cur === k) return C_PERFORMANCE;
    return slotUsed(tracks, pats, linkSwitch ? ALL_TRACKS : [sel], k) ? C_PERFORMANCE_DIM : C_OFF;
}

/* ---- menus ---- */

/* FOLLOW: the project's Follow track (a Notes or Chords track; the Chord source until user 2026-12-18,
 * chordSrc in the code and in saved projects); followers move with its roots. */
const chordSrcItem = {
    label: "Follow track", get options() { return ["OFF", ...tracks.map((_, t) => "T" + (t + 1) + (cantLead(t) ? " " + cantLead(t) : ""))]; },
    get: () => chordSrc + 1,
    set: (v) => {
        chordSrc = v - 1; sendChordSrc(); markDirty();
        if (followWant >= 0) { tracks[followWant].follow = v ? 1 : 0; sendFollow(followWant); }   /* opened by its FOLLOW pad: picking turns it on */
    },
};
let followWant = -1;              /* the track whose FOLLOW pad opened the setting (-1: opened from Keys & Scales) */
/* Why a track can't be followed: only Notes / Chords have chords to read ("" = it can). */
function cantLead(t) {
    const tr = tracks[t];
    return dfamTrack(tr) ? "DROMO" : tr.mode === MODE_NOTES || tr.mode === MODE_CHORDS ? "" : tr.mode === MODE_EUCLID ? "EUC" : MODE_NAMES[tr.mode];
}
const keyItem = { label: "Key", options: KEY_NAMES, get: () => root, set: (v) => { shiftRoot(v); sendScale(); updatePads(); resendTransposed(); markDirty(); } };
/* A new root: every MEL track (each pattern slot too) moves by the interval
 * (keyshift.mjs), so it plays the same tune in the new key. */
function shiftRoot(v) {
    const d = rootShift(root, v);
    root = v;
    if (!d) return;
    const done = new Set();
    const shift = (x) => { if (x && !done.has(x)) { done.add(x); shiftTrackNotes(x, d); } };
    tracks.forEach((tr, t) => { shift(tr); (pats[t] && pats[t].slots || []).forEach(shift); });
}
const scaleItem = { label: "Scale", options: SCALES.map((x) => x.name), get: () => scale, set: (v) => { scale = v; sendScale(); updatePads(); resendTransposed(); markDirty(); } };
const layoutItem = {
    label: "Layout", options: LAYOUTS,
    get: () => tracks[sel].layout, set: (v) => { tracks[sel].layout = v; updatePads(); },
};

/* Menus, Move's way: each Shift + step opens its own page (Move manual), and
 * nothing lives in two places. What a knob or button already does (octave,
 * rate, arp pattern...) isn't repeated here. Arp gate / repeats: track settings. */
const tempoItem = {
    /* Following Move: Move's tempo, shown but not changed here. */
    label: "Tempo", min: 300, max: 3000, step: 10,
    format: (v) => (src === SRC_FOLLOW ? "MOVE " + shownTempo() : (v / 10).toFixed(1)),
    get: () => bpm10, set: (v) => setTempo(v),
};
/* Shift + Step 1: Projects. New on top, then every project (the open one
 * marked); click one for Load / Rename / Duplicate / Delete. */
let deleteArmed = { id: 0, until: 0 };
function projectPage(id) {
    const name = () => (projects.list().find((p) => p.id === id) || { name: "" }).name;
    const cur = () => id === projects.current;
    return {
        id: "project", get title() { return name(); }, noTrack: true,
        items: [
            { label: "Load", visible: () => !cur(), value: () => "", action: () => openProject(id) },
            { label: "Rename", value: () => "", action: () => startRename(id, name()) },
            { label: "Duplicate", visible: cur, value: () => "", action: () => duplicateProject() },
            {
                label: "Delete", visible: () => !cur(),
                value: () => (deleteArmed.id === id && Date.now() < deleteArmed.until ? "CLICK AGAIN" : ""),
                action: () => {
                    if (deleteArmed.id !== id || Date.now() >= deleteArmed.until) { deleteArmed = { id, until: Date.now() + QUIT_CONFIRM_MS }; needsDraw = true; return; }
                    deleteArmed = { id: 0, until: 0 };
                    if (projects.remove(id)) { menu.back(); showToast("DELETED", 1200); }
                    needsDraw = true;
                },
            },
        ],
    };
}

/* Renaming (a project): the jog turns the letter at the cursor, Left / Right
 * move the cursor, Delete removes the letter; a click (enter) or Back keeps
 * the name (user 2026-12-04: a jog click is enter, in every menu). */
let renaming = null;                      /* { id, name, pos } */
function startRename(id, name) { renaming = { id, name, pos: 0 }; needsDraw = true; }
function endRename() {
    if (!renaming) return;
    projects.rename(renaming.id, renaming.name);
    renaming = null;
    needsDraw = true;
}
function onRenameInput(type, d1, d2) {
    if (type === 0xB0 && d1 === CC_SHIFT) { shift = d2 > 0; return; }
    if (type !== 0xB0) return;
    const r = renaming;
    if (d1 === CC_JOG) { r.name = nameTurn(r.name, r.pos, decodeDelta(d2) * (shift ? 10 : 1)); needsDraw = true; return; }
    if (d2 === 0) return;
    if (d1 === CC_JOG_CLICK) { endRename(); return; }
    if (d1 === CC_RIGHT) r.pos = Math.min(NAME_MAX - 1, Math.min(r.name.length, r.pos + 1));
    else if (d1 === CC_LEFT) r.pos = Math.max(0, r.pos - 1);
    else if (d1 === CC_DELETE) { r.name = r.name.slice(0, r.pos) + r.name.slice(r.pos + 1); r.pos = Math.min(r.pos, Math.max(0, r.name.length - 1)); }
    else if (d1 === CC_BACK) { endRename(); return; }
    needsDraw = true;
}
function drawRename() {
    const r = renaming;
    print(0, 0, "RENAME", 1);
    draw_line(0, 9, 127, 9, 1);
    useFont(FONT_MID);
    const shown = r.name.padEnd(r.pos + 1, " ");
    const w = text_width(shown), x0 = Math.max(0, Math.floor((128 - w) / 2));
    print(x0, 18, shown, 1);
    const cx = x0 + text_width(shown.slice(0, r.pos)), cw = Math.max(3, text_width(shown[r.pos] === " " ? "A" : shown[r.pos]));
    fill_rect(cx, 34, cw, 2, 1);
    useFont(FONT_DEFAULT);
    ["JOG: LETTER  < >: MOVE", "CLICK: DONE"].forEach((l, k) => print(Math.floor((128 - text_width(l)) / 2), 42 + k * 10, l, 1));
}

const MENU_PAGES = {
    projects: {                                      /* Shift + Step 1 */
        id: "projects", title: "PROJECTS", noTrack: true,
        get items() {
            /* the open project on top, then New, then the rest (user 2026-12-04) */
            const row = (p) => ({ label: p.name, value: () => (p.id === projects.current ? "OPEN" : ">"), open: () => projectPage(p.id) });
            const all = projects.list();
            return [
                ...all.filter((p) => p.id === projects.current).map(row),
                { label: "New project", value: () => "", action: () => newProject() },
                ...all.filter((p) => p.id !== projects.current).map(row),
            ];
        },
    },
    global: {                                        /* Shift + Step 2: Move's Setup */
        id: "global", title: "SETUP",
        items: [
            { label: "Clock", options: ["Move", "Internal"], get: () => src, set: (v) => { src = v; dsp("src", [src]); } },
            {
                label: "Clock out", options: ["Off", "On"], get: () => clockOut,
                value: () => (clockOut ? (doubleClock() ? "On! Move too" : "On") : "Off"),   /* both sending clock: say so */
                set: (v) => { clockOut = v; dsp("clko", [clockOut]); readMoveClock(true); warnDoubleClock(); },
            },
            { label: "Pat. switch", options: ["Loop end", "1 bar", "Right away"], get: () => patQuant, set: (v) => { patQuant = v; markDirty(); } },
            { label: "Link switch", options: ["Off", "On"], get: () => linkSwitch, set: (v) => { linkSwitch = v; markDirty(); paintLeds(); } },
            { label: "Link copy", options: ["Off", "On"], get: () => linkCopy, set: (v) => { linkCopy = v; markDirty(); } },
            ...[0, 1, 2, 3].map((k) => ({
                label: "Repeat " + (k + 1), options: REPEAT_RATES.map((r) => r.label),
                get: () => repRates[k], set: (v) => { repRates[k] = v; markDirty(); },
            })),
            {
                label: "Reset project", value: () => "",
                action: () => resetProject(),
            },
            {
                label: "Quit seque", value: () => "",
                action: () => quitSeque(),
            },
        ],
    },
    workflow: {                                      /* Shift + Step 3: Move's Workflow Settings */
        id: "workflow", title: "WORKFLOW",
        items: [
            {
                label: "Quantize", min: 0, max: 100, step: 5, format: (v) => v + "%",
                get: () => quant, set: (v) => { quant = v; markDirty(); },
            },
            { label: "Count-in", options: ["Off", "On"], get: () => countIn, set: (v) => { countIn = v; markDirty(); } },
            { label: "Record", options: ["Overdub", "Replace"], get: () => recMode, set: (v) => { recMode = v; markDirty(); } },
            {
                label: "Metronome lvl", min: 0, max: 100, step: 5, format: (v) => v + "%",
                get: () => metroLevel, set: (v) => { metroLevel = v; dsp("met", [metro, metroLevel]); },
            },
        ],
    },
    tempo: { id: "tempo", title: "TEMPO", items: [tempoItem] },          /* Shift + Step 5 */
    groove: {                                                            /* Shift + Step 7 */
        id: "groove", title: "GROOVE",
        items: [
            {
                label: "Groove", get options() { return ["OFF", SWING_GROOVE, ...grooves.map((g) => g.name)]; },
                get: () => (groove === SWING_GROOVE ? 1 : grooveIndex() >= 0 ? grooveIndex() + 2 : 0),   /* (none: OFF) */
                set: (v) => { groove = v === 1 ? SWING_GROOVE : v ? grooves[v - 2].name : ""; if (v > 1) grooveAmt = 100; sendGroove(); },   /* a groove picked: at full strength (user 2026-12-04) */
            },
            {   /* SWING: the swing itself, 50..75% (user 2026-12-04); a groove: its amount 0..100% */
                label: "Amount", get min() { return groove === SWING_GROOVE ? 50 : 0; }, get max() { return groove === SWING_GROOVE ? 75 : 100; },
                get step() { return groove === SWING_GROOVE ? 1 : 5; },   /* a groove: 5% a click (user 2026-12-05); SWING: 1%, each one is heard */
                format: (v) => v + "%", get: () => (groove === SWING_GROOVE ? swing : grooveAmt),
                set: (v) => { if (groove === SWING_GROOVE) swing = v; else grooveAmt = Math.round(v / 5) * 5; sendGroove(); },
            },
            {   /* drums: kits, DRUM-type tracks. SWING: every track, every mode */
                label: "Apply to", get options() { return groove === SWING_GROOVE ? ["ALL", "ALL"] : ["DRUMS", "DRUMS + MEL"]; },
                get: () => grooveMel, set: (v) => { grooveMel = v; sendGroove(); },
            },
        ],
    },
    keys: { id: "keys", title: "KEYS & SCALES", items: [keyItem, scaleItem, layoutItem, chordSrcItem] },   /* Shift + Step 9 */
    lane: {                                          /* Drum: Shift + a drum pad, that drum's own settings */
        id: "lane", get title() { return laneTitle(tracks[sel], tracks[sel].drum.sel); },
        items: [
            {
                /* USB: the note this drum plays (a drum machine's pad, or a pitch of one voice); a Move kit's pads are fixed */
                label: "Note", min: 0, max: 127, format: (v) => noteName(v) + " (" + v + ")",
                visible: () => tracks[sel].output !== 1,
                get: () => laneOut(tracks[sel], tracks[sel].drum.sel),
                set: (v) => { const tr = tracks[sel]; tr.drum.lanes[tr.drum.sel].note = v; sendDrumLane(sel, tr.drum.sel); updatePads(); markDirty(); },
            },
            {
                /* the whole lane a little early or late (a laid-back snare): a fixed feel, hand and Euclid hits alike */
                label: "Lane shift", min: -NUDGE_MAX, max: NUDGE_MAX,
                format: (v) => (v ? nudgeLabel(v) + " STEP" : "0"),
                get: () => tracks[sel].drum.lanes[tracks[sel].drum.sel].shift,
                set: (v) => { const tr = tracks[sel]; tr.drum.lanes[tr.drum.sel].shift = v; sendDrumLane(sel, tr.drum.sel); },
            },
            {
                /* how HUM (Performance knob 7) treats this drum: kick tight, snare drags, hats drift hand to hand; Tight: never. One sound: the track's (Performance knob 1) */
                label: "Role", options: ROLES, visible: () => !oneSound(tracks[sel]),
                get: () => tracks[sel].drum.lanes[tracks[sel].drum.sel].role,
                set: (v) => { const tr = tracks[sel]; tr.drum.lanes[tr.drum.sel].role = v; sendDrumLane(sel, tr.drum.sel); },
            },
            {
                /* choke group: a drum in A cuts the others in A as it plays (closed hat cuts open hat); B the same */
                label: "Choke", options: CHOKES,
                get: () => tracks[sel].drum.lanes[tracks[sel].drum.sel].choke || 0,
                set: (v) => { const tr = tracks[sel]; tr.drum.lanes[tr.drum.sel].choke = v; sendDrumLane(sel, tr.drum.sel); },
            },
        ],
    },
    track: {                                         /* Shift + Note/Session */
        id: "track", title: "TRACK",
        items: [
            /* Type / Output / channel / Device / Link / Direction / Arp (user 2026-12-04); FOLLOW is Performance's */
            /* Output (with the channel) / Type / Device, the same three on every output (user 2026-12-12) */
            {
                label: "Output", options: OUT_CHOICES.map((x) => x.label),
                get: () => outChoice(tracks[sel]),
                set: (v) => setTrackOutput(OUT_CHOICES[v].out, OUT_CHOICES[v].ch, OUT_CHOICES[v].dfam),
            },
            {
                label: "Type", get options() { return typeChoices(tracks[sel]); },
                get: () => trackType(tracks[sel]),
                set: (v) => setTrackType(v),
            },
            {
                /* the gear at the other end, so the CC knobs and the LFO's CC show its names (and a
                 * KIT on a drum machine gets its pads' notes). MOONO: itself; a Move kit: Move's own */
                label: "Device",
                get options() { return deviceLabels(tracks[sel]); },
                visible: () => deviceShown(tracks[sel]),
                get: () => deviceChoice(tracks[sel]),
                set: (v) => {
                    const tr = tracks[sel], d = deviceChoices(tr)[v];
                    if (!d) return;
                    if (tr.output === 1) tr.mdev = d.id === "generic" ? 0 : 1;   /* MOVE: Move's own, or a device in its slot */
                    tr.device = d.id; tr.cc = deviceSlots(tr.device); if (anyMotion(tr)) sendMotionCc(sel);
                    if (tr.mode === MODE_DRUM && !oneSound(tr) && d.drums.length) { applyDrumMap(tr, d.drums); sendDrum(sel); updatePads(); }   /* a KIT on a drum machine: its pads' notes */
                    markDirty(); paintLeds();
                },
            },
            {
                label: "Link switch", options: ["Off", "On"],    /* follows linked pattern switches */
                get: () => tracks[sel].linkSw, set: (v) => { tracks[sel].linkSw = v; markDirty(); },
            },
            {
                label: "Link copy", options: ["Off", "On"],      /* follows linked pattern copy / paste / clear */
                get: () => tracks[sel].linkCp, set: (v) => { tracks[sel].linkCp = v; markDirty(); },
            },
            {
                /* NoPerf (user 2026-12-04): the Session's song-wide changes (keyboard, EVOL+ / SHIZ+ / HUM+, STUTTER) leave it alone */
                label: "NoPerf", options: ["Off", "On"],
                get: () => tracks[sel].noPerf,
                set: (v) => { tracks[sel].noPerf = v; dsp("nopf", [sel, v]); sendMacroHum(); macroDirty = true; if (gStutOn) sendStutter(); markDirty(); },
            },
            {
                label: "Direction", options: DIRECTIONS,
                get: () => tracks[sel].dir,
                set: (v) => { tracks[sel].dir = v; dsp("dir", [sel, v]); paintLeds(); },
            },
            {
                label: "Arp gate", min: 10, max: 100, step: 10, format: (v) => v + "%", visible: () => tracks[sel].mode === MODE_ARP,
                get: () => tracks[sel].arp.gate, set: (v) => { tracks[sel].arp.gate = v; sendArp(sel); },
            },
            {
                label: "Arp repeats", min: 1, max: 8, visible: () => tracks[sel].mode === MODE_ARP,
                get: () => tracks[sel].arp.steps, set: (v) => { tracks[sel].arp.steps = v; sendArp(sel); },
            },
        ],
    },
};

/* Every menu change is saved (some items forgot to say so: Swing, Clock, Output...). */
for (const pg of Object.values(MENU_PAGES)) for (const it of pg.items) {
    if (typeof it.set !== "function") continue;
    const set = it.set;
    it.set = (v) => { set(v); markDirty(); };
}
const laneMenuOpen = () => menu.open && menu.page && menu.page.id === "lane";
function openMenu(id) { followWant = -1; menu.toggle(MENU_PAGES[id]); needsDraw = true; paintLeds(); }
/* The open page's icon LED follows the menu (it also closes with Back, clicks...). */
let iconMenuWas = "";

/* ---- tempo ---- */

function shownTempo() {
    const b = ((status && status.bpm) || bpm10) / 10;
    return Number.isInteger(b) ? String(b) : b.toFixed(1);
}

/* Internal clock: set seque's tempo. Following Move: Move owns it. */
function setTempo(v) {
    if (src === SRC_FOLLOW) { showToast("TEMPO FOLLOWS MOVE"); return; }
    bpm10 = clamp(v, 300, 3000);
    dsp("bpm", [bpm10]);
    needsDraw = true;
}

/* Shift + Volume: tempo, one BPM per detent, shown on the knob screen (index 8). */
const TEMPO_OVERLAY = 8;
const MOD_OVERLAY = 9;            /* the jog as mod wheel (Performance) */
const TEMPO_LINGER_MS = 800;      /* (longer than a knob's: it stays up from detent to detent) */
let tempoUntil = 0;
function onTempoKnob(delta) {
    tempoUntil = Date.now() + TEMPO_LINGER_MS; needsDraw = true; if (shift) shiftUsed = true;
    if (src === SRC_INTERNAL) setTempo(bpm10 + delta * 10);
}

/* While Shift is held, Volume is seque's tempo: keep it from Move's volume. */
/* Move paints its pads and track buttons with RGB sysex, which Schwung lets
 * through during a takeover by default; while Move's transport runs that
 * fights our LEDs (mode buttons flashing Move's colours). Ask Schwung to strip
 * it. Schwung clears this on every suspend/exit, so it is set on open and
 * on every resume. */
function ownRgbLeds() {
    if (typeof shadow_set_overtake_suppress_sysex === "function") shadow_set_overtake_suppress_sysex(1);
}

function holdBackVolume(on) {
    if (typeof shadow_set_overtake_suppress_master_volume === "function") shadow_set_overtake_suppress_master_volume(on ? 1 : 0);
}

/* More than 4 notes don't fit: show them 4 at a time, the next 4 after a
 * second, round and round. A new set of notes starts again from the first. */
const NOTES_PAGE_MS = 1000;
let notesKey = "", notesSince = 0;
function notesPage(notes) {
    const key = notes.join(",");
    if (key !== notesKey) { notesKey = key; notesSince = Date.now(); }
    if (notes.length <= 4) return notes.map(noteName).join(" ");
    const pages = Math.ceil(notes.length / 4);
    const p = Math.floor((Date.now() - notesSince) / NOTES_PAGE_MS) % pages;
    return notes.slice(p * 4, p * 4 + 4).map(noteName).join(" ");
}
function notesScrolling() { return notesKey.split(",").length > 4; }

/* The page row (shown once a track has more than one page): a box per page
 * that exists (in the loop, or with steps on it), filled = the page on the
 * step buttons; a dot = the "+" page. The line under it is the loop (what
 * plays), with a tick riding along it where the playhead is. */
function drawPages(tr) {
    const top = maxPage(tr);
    let pages = 0;
    for (let p = 0; p < PAGES; p++) if (pageExists(tr, p)) pages++;
    if (pages <= 1 && page === 0) return;
    const y = 14, pitch = top >= 4 ? 6 : 8, w = pitch - 1;   /* past 4 pages: narrower, so the label on the right still fits */
    for (let p = 0; p <= top; p++) {
        const x = p * pitch;
        if (p === page) fill_rect(x, y, w, 5, 1);
        else if (pageExists(tr, p)) draw_rect(x, y, w, 5, 1);
        else fill_rect(x + (w >> 1), y + 2, 1, 1, 1);
    }
    const sx = (s) => pageOf(s) * pitch + Math.floor((s % PAGE) * w / PAGE);   /* a step's x on the row */
    draw_line(sx(tr.start), y + 7, sx(tr.start + tr.length - 1), y + 7, 1);
    const h = playheadStep(sel);
    if (h >= 0) fill_rect(sx(h), y + 6, 1, 3, 1);
}

/* The pads' octave as the key: the lowest root on the pads, e.g. "F2". */
function padsRoot(tr) { return KEY_NAMES[root].toUpperCase() + tr.octave; }

/* Euclid / Gen: the page row as in Notes, for the whole cycle they play (the
 * length Capture turns into notes): a box per page it covers, the line its
 * length, the tick its playhead. In the track's steps (its rate). */
/* Euclid / Gen: the page row of the steps shown (the voice's / the line's):
 * boxes = pages (filled = shown), the line under = the steps, tick = playhead. */
function drawStepPages(steps, head) {
    const pages = Math.max(1, Math.ceil(steps / PAGE));
    if (pages < 2) return;
    const y = 14, shown = Math.min(page, pages - 1);
    for (let p = 0; p < pages; p++) { if (p === shown) fill_rect(p * 8, y, 7, 5, 1); else draw_rect(p * 8, y, 7, 5, 1); }
    const sx = (s) => pageOf(s) * 8 + Math.floor((s % PAGE) * 7 / PAGE);
    draw_line(0, y + 7, sx(steps - 1), y + 7, 1);
    if (head >= 0) fill_rect(sx(head), y + 6, 1, 3, 1);
}

/* Shift + step (Move): the steps that do something. Move has an icon LED
 * under each step button (CC 16-31, "LED only"): held Shift lights the
 * icons of these; Groove / Full Velocity stay lit while on, and the icon of
 * an open Shift + step page stays lit, as on Move. */
function paintIcons() {
    const openStep = menu.open && menu.page ? PAGE_STEP[menu.page.id] : -1;
    for (let b = 0; b < 16; b++) {
        let v = W_OFF;
        if (shift && shiftStepAvailable(b, tracks[sel])) v = W_BRIGHT;
        else if (b === openStep) v = W_BRIGHT;
        else if ((b === 5 && metro) || (b === 6 && grooveOn()) || (b === 9 && fullVel)) v = W_MED;
        leds.button(ICON_FIRST + b, v);
    }
}

function shiftOverlay() { return shift && view === "note" && !loopMode && hold.held < 0 && !allHeld; }

/* ---- LEDs ---- */

/* Something else has the knobs (CC mode, Move's editor, Moono's screen): Sample flashes the
 * takeover colour (user 2026-12-13); otherwise it's lit (it does something on every track). */
/* CC mode's title: the track's device and where it plays ("S4 POLY" / "CH 2"); no device: CC KNOBS. */
function ccTitle() {
    const tr = tracks[sel], d = deviceOf(tr.device);
    if (d.id === "generic") return ["CC KNOBS", ""];
    if (tr.output === OUT_MOONO) return [d.name, ""];
    if (tr.output === 1) { const mt = moveTrackOf(tr); return [d.name, mt >= 0 ? "MOVE T" + (mt + 1) : "MOVE CH " + (tr.midiCh + 1)]; }
    return [d.name, "CH " + (tr.midiCh + 1)];
}
function takeover() { return !!(moveLayer || moono.layer || ccMode() || (dfam.ui.panel && dfamTrack(tracks[sel]))); }
function sampleFlashOn() { return Math.floor(Date.now() / 250) % 2; }
let sampleFlashWas = -1;
function sampleLed() { leds.button(CC_SAMPLE, takeover() ? (sampleFlashOn() ? C_TAKEOVER : C_OFF) : C_LIGHTGREY); }
function paintLeds() {
    const col = trackColor(sel), dim = trackDim(sel);
    const cyc = cycleOwner(tracks[sel]);                 /* Euclid / Gen: Loop is their steps, from step 1 */
    const head = cyc ? cycleHead(tracks[sel]) : playheadStep(sel);
    const steps = tracks[sel].steps;
    const lo = cyc ? 0 : tracks[sel].start, hi = cyc ? cyc.steps - 1 : lo + tracks[sel].length - 1;
    /* Drum, a drum with accents: its accented hits bright, the rest dim */
    const accented = drumOn(tracks[sel]) && drumLane().acnt && tracks[sel].accent
        ? new Set(accentSteps(drumLane(), tracks[sel], tracks[sel].start, tracks[sel].length)) : null;
    const dfSteps = dfamOn() && !shiftOverlay() ? dfam.stepColors(sel, { col, dim }) : null;   /* (Shift: seque's menus lit) */
    for (let b = 0; b < PAGE; b++) {
        if (dfSteps) { leds.step(b, dfSteps[b]); continue; }   /* DFAM: its 8 steps */
        if (loopMode) {
            /* Loop mode: buttons 13-16 are the pages (Move: bars): in the
             * loop bright white, the others dim; the first of a two-page
             * press flashes. Buttons 1-12 off. */
            if (b < LOOP_PAGE_FIRST) { leds.step(b, C_OFF); continue; }
            const pg = b - LOOP_PAGE_FIRST, pLo = pg * PAGE, pHi = pLo + PAGE - 1;
            const inLoop = pHi >= lo && pLo <= hi;
            leds.step(b, pg === loopEdit.pending ? (Math.floor(Date.now() / 250) % 2 ? C_WHITE : C_OFF)
                : inLoop ? C_WHITE : C_DARKGREY);
            continue;
        }
        if (shiftOverlay()) { leds.step(b, shiftStepAvailable(b, tracks[sel]) ? C_WHITE : C_OFF); continue; }
        if (tracks[sel].mode === MODE_POLY) {
            /* POLY: 1-4 / 5-8 the sequencers' steps (blue / red; the one playing
             * white; muted dim; held white); 9-12 / 13-16 rhythm 1-4 -> SEQ 1 / 2, lit when on, white as they fire */
            const p = tracks[sel].poly;
            if (b < 8) {
                const s = b >> 2, k = b & 3, pos = polyPositions(p)[s];
                leds.step(b, b === polyHeld || k === pos ? C_WHITE : p.mute[s].includes(k) ? C_OFF : POLY_COLORS[s]);   /* turned off: off */
            } else {
                const k = b & 3, bit = b < 12 ? 1 : 2, on = p.route[k] & bit, tk = polyTick();
                leds.step(b, !on ? C_DARKGREY : tk >= 0 && tk % p.div[k] === 0 ? C_WHITE : POLY_COLORS[bit - 1]);
            }
            continue;
        }
        if (tracks[sel].mode === MODE_GEN) {
            /* Gen: the line over its steps: notes lit green, muted dim, rests dark; its playhead white */
            const g = tracks[sel].gen, i = Math.min(page, viewMaxPage(tracks[sel])) * PAGE + b;
            if (i >= g.steps) { leds.step(b, C_OFF); continue; }
            if (!genLineCache || genLineCache.t !== sel) genLineCache = { t: sel, line: genLine(tracks[sel]) };
            const n = genLineCache.line[i];
            leds.step(b, i === genPlayhead(g) ? C_WHITE : n < 0 ? C_DARKGREY : g.mute.includes(i) ? GEN_DIM : GEN_COLOR);
            continue;
        }
        if (eucOn(tracks[sel])) {
            /* Euclid: the voice shown, over its steps: hits lit, muted hits dim,
             * the rest dark; its playhead white */
            const v = tracks[sel].euc.v[eucVoice], pat = voicePattern(v), i = Math.min(page, viewMaxPage(tracks[sel])) * PAGE + b;
            if (i >= v.steps) { leds.step(b, C_OFF); continue; }
            leds.step(b, i === eucPlayhead(v) ? C_WHITE : !pat[i] ? C_DARKGREY : v.mute.includes(i) ? voiceDim() : voiceColor());
            continue;
        }
        if (drumOn(tracks[sel]) && drumLane().hits > 0) {
            /* Drum, a Euclidean lane: its pattern over its own steps, the playhead white */
            const l = drumLane(), pat = lanePattern(l), i = Math.min(page, viewMaxPage(tracks[sel])) * PAGE + b;
            if (i >= l.steps) { leds.step(b, C_OFF); continue; }
            /* in Euclid's colour (voice A's), not the track's: a Euclidean drum at a glance */
            leds.step(b, i === drumEucHead(l) || i === eucHitHeld ? C_WHITE : pat[i] ? (accented && !accented.has(i) ? voiceDimOf(0) : voiceCol(0)) : C_DARKGREY);
            continue;
        }
        const i = page * PAGE + b;
        const inLoop = i >= lo && i <= hi;
        if (evolTouched()) {                             /* EVOL touched: which steps evolve (track colour) and which are locked (light grey) */
            const e = tracks[sel].evo[i];
            leds.step(b, !steps[i].length ? C_OFF : e === 0 ? C_LIGHTGREY : col);
            continue;
        }
        if (accented && !accented.has(i) && inLoop && steps[i].length && i !== head && i !== hold.held) { leds.step(b, dim); continue; }   /* Drum accents: the rest dim */
        leds.step(b, !inLoop ? (steps[i].length ? dim : C_OFF)
            : entry && i === entry.cursor ? (Math.floor(Date.now() / 250) % 2 ? C_WHITE : C_DARKGREY)   /* step entry: the cursor flashes */
            : i === head ? C_WHITE
            : i === hold.held || heldMore.has(i) ? C_WHITE
            : steps[i].length ? (tracks[sel].len[i] === LEN_INF && Math.floor(Date.now() / 600) % 2 ? dim : col)   /* INF (a drone): breathes slowly */
            : C_DARKGREY);
    }

    if (keysPadsOn()) {
        for (let i = 0; i < 32; i++) leds.pad(i, keysPadColor(i));
    } else if (dfamOn()) {
        const pc = dfam.padColors(sel, { col, dim, octave: tracks[sel].octave, held: padsHeld, shift });
        for (let i = 0; i < 32; i++) leds.pad(i, pc[i]);
    } else if (view === "session") {
        for (let i = 0; i < 32; i++) {
            const t = sessionPadTrack(i);
            if (t < 0) { leds.pad(i, sessionPerf() ? perfPadColor(i) : sessionPadColor(i)); continue; }   /* a track's pad held: its Performance pads; else the song's keyboard, STUTTER */
            /* Dim at rest, bright for a moment when the track plays a note.
             * Selected: light grey, white when it plays. Muted: off; selected +
             * muted: blinks light grey / off (user 2026-12-05: a steady grey was too
             * like the unmuted one). */
            const lit = Date.now() < flashUntil[t];
            if (tracks[t].muted) leds.pad(i, t === sel && muteBlinkOn() ? C_LIGHTGREY : C_OFF);
            else if (t === sel) leds.pad(i, lit ? C_WHITE : C_LIGHTGREY);
            else leds.pad(i, lit ? trackColor(t) : trackDim(t));
        }
    } else {
        /* Move's colours: root = track colour, in scale = light grey, else off.
         * White = pressed, or a note of the step being held. Chords mode:
         * the root chord's pads in the track colour, the others light grey. */
        const stepNotes = hold.held >= 0 ? steps[hold.held] : null;
        const chords = tracks[sel].mode === MODE_CHORDS;
        if (performanceOn && hold.held < 0) {
            for (let i = 0; i < 32; i++) leds.pad(i, perfPadColor(i));   /* Performance: the switches, rhythm, keyboard, slots */
        } else if (drumOn(tracks[sel])) {
            paintDrumPads(col, dim);
        } else {
        const gtr = tracks[sel];
        /* Euclid: the voice shown in its colour (and flashing as it plays);
         * the other voice's notes steady in its dim colour */
        const euc = gtr.mode === MODE_EUCLID
            ? { notes: voiceNotes(gtr.euc.v[eucVoice], gtr), col: voiceColor(), dim: voiceDim(),
                other: voiceNotes(gtr.euc.v[1 - eucVoice], gtr), otherDim: voiceDimOf(1 - eucVoice) }
            : gtr.mode === MODE_GEN
                ? { notes: gtr.gen.pool.length > 1 ? gtr.gen.pool : [gtr.genBase >= 0 ? gtr.genBase : 48], col: GEN_COLOR, dim: GEN_DIM }
                : null;
        for (let i = 0; i < 32; i++) {
            const note = padMap[i];
            if (chords && i === LEAD_PAD) {   /* LEAD on: pulsing white (so it can't be forgotten); off: dark */
                leds.pad(i, !tracks[sel].cperf.lead ? C_OFF : leadPulseOn() ? C_WHITE : C_DARKGREY);
                continue;
            }
            if (chords && i >= COLOUR_PAD0) {   /* the chord types: their hue, dim; full while held */
                const hue = COLOUR_HUES[COLOURS[i - COLOUR_PAD0]];
                leds.pad(i, colourHeld.has(COLOURS[i - COLOUR_PAD0]) ? hue : 63 + 2 * hue);
                continue;
            }
            if (chords) {
                const c = padChords[i];
                leds.pad(i, !c ? C_OFF
                    : padsHeld[i] ? C_WHITE
                    : c.every(soundingNote) ? C_WHITE                /* its chord is playing */
                    : (stepNotes && c.every((n) => stepNotes.includes(n))) ? C_WHITE
                    : isRoot(note, root) ? col : C_LIGHTGREY);
                continue;
            }
            leds.pad(i, note < 0 ? C_OFF
                : padsHeld[i] ? C_WHITE
                : soundingNote(note) ? C_WHITE                   /* the sequence is playing it (Euclid: either voice) */
                : (stepNotes && stepNotes.includes(note)) ? C_WHITE
                : gtr.mode === MODE_ARP && !stepNotes && chord.chord.includes(note) ? C_WHITE   /* Arp: what a tapped step will take, always (user 2026-12-18) */
                : gtr.mode === MODE_ARP && arpLive[sel].includes(note) ? (gtr.latch || padsHeld.some(Boolean) ? C_ARP : 63 + 2 * C_ARP)   /* Arp: its notes (dim: stopped, unlatched) */
                : euc && euc.notes.includes(note) ? euc.col                  /* Euclid: the voice's notes */
                : euc && euc.other && euc.other.includes(note) ? euc.otherDim   /* the other voice's */
                : isRoot(note, root) ? col                       /* roots: the track colour, in every mode */
                : isInScale(note, root, scale) ? C_LIGHTGREY : C_OFF);
        }
        }
    }

    /* Mode buttons: only the page you're on is lit (user 2026-12-19): the track's mode in the track colour
     * (Chords and Gen in its dim shade; off when the track is muted), a synth's FX, Performance in its own
     * colour. None in Session view or on Moono's other pages (Sample's). */
    const mode = tracks[sel].mode;
    const pageOn = view !== "note" ? -1 : moveLayer ? MODE_PERFORMANCE : moono.layer ? (moono.fxShown() ? FX_BUTTON : -1)
        : performanceOn ? MODE_PERFORMANCE : modeButtonOf(mode);
    if (dfamOn()) { const mc = dfam.modeColors(); MODE_BUTTON_CCS.forEach((cc, i) => leds.button(cc, mc[i])); }   /* DFAM: PITCH VELOCITY FX SETUP */
    else MODE_BUTTON_CCS.forEach((cc, i) => {
        if (i !== pageOn) leds.button(cc, C_OFF);
        else if (i === MODE_PERFORMANCE) leds.button(cc, moveLayer && Math.floor(Date.now() / 400) % 2 === 0 ? C_OFF : C_PERFORMANCE);   /* (Move's knobs: blinking) */
        else if (i === FX_BUTTON) leds.button(cc, H_FX);
        else if (tracks[sel].muted) leds.button(cc, C_OFF);
        else if (mode === MODE_ARP && tracks[sel].latch) leds.button(cc, Math.floor(Date.now() / 400) % 2 ? col : C_OFF);   /* Arp latched: blinking */
        else if (notesChanged(tracks[sel]) && Math.floor(Date.now() / 500) % 2) leds.button(cc, mode === MODE_CHORDS ? col : dim);   /* pulsing: your notes are changed live */
        else leds.button(cc, mode === MODE_CHORDS || mode === MODE_GEN ? dim : col);   /* Chords / Gen: the dim shade */
    });

    /* Up/Down: lit while they can move, brighter on the side we've moved to. */
    /* Buttons: lit = does something here; bright = held / active; off = unused. */
    const o = tracks[sel].octave;
    /* A step (or ALL) held: the arrows edit it -- Up/Down tune, Left/Right nudge. */
    const editing = view === "note" && (allHeld || (hold.held >= 0 && steps[hold.held].length > 0));
    if (editing) {
        for (const cc of [CC_UP, CC_DOWN, CC_LEFT, CC_RIGHT]) leds.button(cc, W_MED);
    } else {
        const kb = performanceOn && view === "note" && hold.held < 0;   /* Performance: the keyboard's octave */
        const dtr = tracks[sel], drums = !kb && view === "note" && dtr.mode === MODE_DRUM;   /* a drum track: USB its notes' octave, a Move kit nothing */
        if (drums) {
            leds.button(CC_UP, dtr.output !== 1 && drumOctaveOk(dtr, 1) ? W_MED : W_OFF);
            leds.button(CC_DOWN, dtr.output !== 1 && drumOctaveOk(dtr, -1) ? W_MED : W_OFF);
        } else {
        leds.button(CC_UP, kb ? (kbOct >= KB_OCT_MAX ? W_OFF : kbOct > 0 ? W_BRIGHT : W_MED) : o >= OCTAVE_MAX ? W_OFF : o > OCTAVE_DEFAULT ? W_BRIGHT : W_MED);
        leds.button(CC_DOWN, kb ? (kbOct <= KB_OCT_MIN ? W_OFF : kbOct < 0 ? W_BRIGHT : W_MED) : o <= OCTAVE_MIN ? W_OFF : o < OCTAVE_DEFAULT ? W_BRIGHT : W_MED);
        }
        /* Left / Right: lit while there is a page that way */
        const paging = view === "note" && !loopMode;
        const entering = !!entry && paging;              /* step entry: Left / Right move the cursor */
        leds.button(CC_LEFT, entering || (paging && page > 0) ? W_MED : W_OFF);
        leds.button(CC_RIGHT, entering || (paging && page < viewMaxPage(tracks[sel])) ? W_MED : W_OFF);
    }
    leds.button(CC_SHIFT, shift ? W_BRIGHT : W_MED);
    paintIcons();
    leds.button(CC_MUTE, muteHeld || (tracks[sel].muted && muteBlinkOn()) ? W_BRIGHT : W_MED);   /* the selected track muted: blinks */
    leds.button(CC_DELETE, deleteHeld ? W_BRIGHT : W_MED);
    leds.button(CC_SESSION, view === "session" ? W_BRIGHT : W_MED);
    leds.button(CC_BACK, W_MED);
    /* Knob rings: lit = does something; track colour (1-4), mode colour
     * (5-8), white while a step is held; brightness follows the value. */
    const kctx = knobCtx();
    if (moono.layer) { const want = moonoKnobColors(moono.layer.ctl); for (let k = 0; k < 8; k++) leds.button(CC_KNOB1 + k, want[k]); }
    const dfCols = dfamOn() ? dfam.knobColors(sel, shift) : null;
    for (let k = 0; k < 8 && !moono.layer; k++) {
        if (dfCols) { leds.button(CC_KNOB1 + k, dfCols[k] || C_OFF); continue; }   /* DFAM: the row's colour, or each knob its group's */
        const hue = ccMode() && !kctx.step ? C_TAKEOVER                       /* CC mode: Pale Cyan, any view */
            : kctx.perf && !kctx.step ? ( k < 4 ? (isDrum(tracks[sel]) ? trackColor(sel) : C_FOLLOW) : k < 6 ? trackColor(sel) : C_LFO)   /* Performance: FOLLOW teal, EVOL / SPICE the track's, LFO its colour; CC mode green */
            : tracks[sel].mode === MODE_EUCLID ? voiceColor()        /* Euclid: the voice's colour */
            : tracks[sel].mode === MODE_GEN ? GEN_COLOR                         /* Gen: green */
            : tracks[sel].mode === MODE_POLY ? (k < 4 ? trackColor(sel) : MODE_KNOB_HUE[MODE_POLY])
            : kctx.step ? KNOB_WHITE : k < 4 ? trackColor(sel) : MODE_KNOB_HUE[tracks[sel].mode] || 0;
        if (kctx.perf && !kctx.step && !ccMode() && k < 4 && !(tracks[sel].follow && chordSrc >= 0 && canFollow(sel)) && !isDrum(tracks[sel])) { leds.button(CC_KNOB1 + k, C_DARKGREY); continue; }   /* FOLLOW off: its knobs dim */
        if (kctx.perf && !kctx.step && !ccMode() && !shift && k >= 6 && !tracks[sel].lfo.on) { leds.button(CC_KNOB1 + k, C_DARKGREY); continue; }   /* LFO off: its knobs dim (Shift: polarity / sync still lit) */
        leds.button(CC_KNOB1 + k, knobLedColor(describeKnob(k, kctx), hue));
    }
    leds.button(CC_LOOP, loopMode ? (Math.floor(Date.now() / 300) % 2 ? W_BRIGHT : W_OFF) : W_MED);   /* Loop mode: blinking */
    sampleLed();
    leds.button(CC_COPY, clip ? W_BRIGHT : copyHeld ? W_BRIGHT : W_MED);
    leds.button(CC_UNDO, (shift ? history.canRedo : history.canUndo) ? W_MED : W_OFF);
    /* Play: green while the transport (seque's or Move's) runs. */
    leds.button(CC_PLAY, status && status.play ? C_GREEN : C_GREEN_DIM);
    leds.button(CC_CAPTURE, dfamOn() && dfam.isTemp(sel) ? W_BRIGHT : view === "note" ? W_MED : W_OFF);   /* (DFAM: TEMP on) */
    leds.button(CC_REC, entry ? C_GREEN                  /* step entry: green */
        : recState === "rec" ? C_RED
        : recState === "counting" ? (Math.floor(Date.now() / 125) % 2 ? C_RED : C_OFF)
        : C_OFF);                                        /* off, flashing or red: never ambiguous */
}

/* ---- screen ---- */

/* Copy held: the knobs edit every filled step together (ALL) -- where the
 * track has steps to edit. Euclid, Gen, GEARS and a Euclidean drum play no
 * steps: there Copy + a knob is the knob (GEARS: its VELO = every step's). */
function allSteps() {
    if (!allHeld || view !== "note") return false;
    const tr = tracks[sel];
    if (tr.mode === MODE_EUCLID || tr.mode === MODE_GEN || tr.mode === MODE_POLY) return false;
    if (tr.mode === MODE_DRUM && drumLane().hits > 0) return false;
    return filledSteps().length > 0;
}
function heldStepInfo() {
    const tr = tracks[sel];
    if (allSteps()) {
        const all = filledSteps();
        if (!all.length) return null;
        const info = { index: -1, notes: tr.steps[all[0]] };
        for (const f of STEP_FIELDS) info[f] = tr[f][all[0]];
        if (tr.mode === MODE_CHORDS) info.shape = chordShape(tr.steps[all[0]], root, scale);
        return info;
    }
    const h = view === "note" ? hold.held : -1;
    if (h < 0 || !tr.steps[h].length) return null;
    const info = { index: h, notes: tr.steps[h] };
    for (const f of STEP_FIELDS) info[f] = tr[f][h];
    if (tr.mode === MODE_CHORDS) info.shape = chordShape(tr.steps[h], root, scale);   /* SIZE / INV / SPRD */
    return info;
}

function knobCtx() {
    const tr = tracks[sel];
    return {
        step: heldStepInfo(), velocity, length, shift, trans: tr.trans, speed: tr.speed, motion: tr.motion,
        stepMs: 60000 / ((((status && status.bpm) || bpm10) / 10) || 120) * SPEEDS[tr.speed].pps / 24,
        mode: tr.mode, chord: { ...tr.cperf, strum: tr.strum },
        poly: tr.poly, polyHeld, polyNotes: [0, 1].map((s) => [0, 1, 2, 3].map((k) => polyNote(tr, s, k))),
        arpLatched: !!tr.latch, arpShift: arpShift[sel],
        tuneMoved, scaleSize: SCALES[scale].steps.length, atuneNotes: (tr.steps.find((n) => n.length) || []),
        drum: { lane: tr.drum.lanes[tr.drum.sel], k: tr.drum.sel, nhits: drumHitCount(tr, tr.drum.sel) }, eucHit: eucHitInfo(),
        drumPad: heldDrumPad() >= 0, drumNudge, evolDrift: tr.evolDrift, spiceEnd: tr.spiceEnd,
        moveTrack: moveTrackOf(tr), harm: tr.harm, follow: tr.follow, fmode: tr.fmode, frange: tr.frange, fphrase: tr.fphrase, chordSrc, canFollow: canFollow(sel), sel, session: view === "session" && !sessionPerf(),
        euc: tr.euc, eucVoice, loopLen: tr.length, gen: tr.gen, genBase: tr.genBase, arp: tr.arp,
        entry: !!entry && view === "note", entryAdv,
        allHeld: allHeld && view === "note", perf: perfView(), perfMove: moveOwn(tr), notesSeq: tr.mode === MODE_NOTES || tr.mode === MODE_CHORDS, spiceOk: spiceOk(tr), evolOk: evolOk(tr), cc: tr.cc, ccAll: ccMode(), ccOff: tr.output === OUT_MOONO, device: tr.device, hum: tr.hum, roleOn: tr.roleOn, gEvol, gShiz, gHum, gStut, gStutOn, gStutDrums, stutter: STUTTER_RATES[gStut].label,  drumType: drumType(tr), trole: tr.trole, mutAmt: tr.mutAmt, mutMax: MUT_MAX, spice: tr.spice, lfo: tr.lfo,
    };
}

/* The knob's role right now: the one table in knobview.mjs. */
function roleOf(i) {
    if (perfView() && hold.held < 0) {                   /* a switch pad held: its settings on the knobs */
        if (lfoPadHeld === LFO_ON_PAD) return i === 6 ? "lshape" : null;   /* the LFO pad held: knob 7 = shape */
        if (lfoPadHeld === LFO_DEST_PAD) return i === 7 ? "ldest" : null;   /* its destination pad held: knob 8 = destination */
    }
    const h = view === "note" ? hold.held : -1;
    const held = allSteps() || (h >= 0 && tracks[sel].steps[h].length > 0);
    return knobRole(i, { held, mode: tracks[sel].mode, perf: perfView(), entry: !!entry && view === "note", perfMove: moveOwn(tracks[sel]), shift, ccAll: ccMode(), eucHit: !!eucHitInfo(), drumPad: heldDrumPad() >= 0, session: view === "session" && !sessionPerf(), drumType: drumType(tracks[sel]), ccOff: tracks[sel].output === OUT_MOONO });
}

function knobShown() {
    if (heldOverlay >= 0 && hold.held < 0 && !allHeld) heldOverlay = -1;
    const k = Date.now() < tempoUntil ? TEMPO_OVERLAY : touched >= 0 ? touched
        : heldOverlay >= 0 ? heldOverlay
        : (Date.now() < overlayUntil ? overlayKnob : -1);
    if (k < 0) return null;
    if (k === MOD_OVERLAY) {
        const v = tracks[sel].modWheel;
        return { scope: "PERFORM, JOG", name: "MOD WHEEL", value: String(v), bar: { kind: "uni", frac: v / 127 } };
    }
    if (k === TEMPO_OVERLAY) {
        const follow = src === SRC_FOLLOW;
        return {
            scope: follow ? "FOLLOWING MOVE" : "INTERNAL CLOCK", name: "TEMPO", value: shownTempo(),
            bar: { kind: "uni", frac: (((status && status.bpm) || bpm10) - 300) / 2700 },
        };
    }
    const d = describeKnob(k, knobCtx());
    const mk = d && hold.held < 0 ? roleKey(roleOf(k), k) : null;
    if (mk && hasMotion(tracks[sel], mk)) d.scope = "AUTO  " + d.scope;   /* recorded motion plays it (not while touched) */
    return d;
}

/* Move-style knob screen: scope + track, name, big value, bar. */
/* An inverted label at the top left, like the track badge; -> where the text after it goes. */
function drawBadge(text) {
    const w = text_width(text) + 4;
    fill_rect(0, 0, w, 9, 1);
    print(2, 1, text, 0);
    return w + 4;
}
function drawKnobOverlay(d) {
    const tn = "T" + (sel + 1);
    if (/^LFO\b/.test(d.scope)) {                         /* the LFO's knobs: LFO inverted, so it stands out */
        const x = drawBadge("LFO"), rest = d.scope.replace(/^LFO,?\s*/, "");
        print(x, 1, fitText(rest, 124 - text_width(tn) - x), 1);
    } else print(0, 0, fitText(d.scope, 124 - text_width(tn)), 1);
    print(128 - text_width(tn), 0, tn, 1);
    print(Math.floor((128 - text_width(d.name)) / 2), 12, d.name, 1);
    if (d.graph) {
        /* bars, one per hit, as tall as its velocity; the shape name under them */
        const n = d.graph.length, gap = 3, maxH = 26, top = 22;
        const bw = Math.max(3, Math.floor((96 - gap * (n - 1)) / n));
        const x0 = Math.floor((128 - (n * bw + (n - 1) * gap)) / 2);
        d.graph.forEach((f, h) => {
            const hgt = Math.max(1, Math.round(maxH * f));
            fill_rect(x0 + h * (bw + gap), top + maxH - hgt, bw, hgt, 1);
        });
        print(Math.floor((128 - text_width(d.value)) / 2), 54, d.value, 1);
        return;
    }
    useFont(FONT_BIG);
    const w = text_width(d.value);
    print(Math.max(0, Math.floor((128 - w) / 2)), 24, d.value, 1);
    useFont(FONT_DEFAULT);
    if (d.sub && !d.bar) print(Math.max(0, Math.floor((128 - text_width(d.sub)) / 2)), 54, d.sub, 1);   /* a line under the value */
    if (d.bar) {
        const x0 = 8, x1 = 120, y = 53, h = 7, mid = 64;
        draw_rect(x0, y, x1 - x0, h, 1);
        if (d.bar.kind === "uni") {
            const fw = Math.round((x1 - x0 - 4) * d.bar.frac);
            if (fw > 0) fill_rect(x0 + 2, y + 2, fw, h - 4, 1);
        } else {
            draw_line(mid, y - 2, mid, y + h + 1, 1);
            const fw = Math.round((x1 - x0 - 4) / 2 * Math.abs(d.bar.frac));
            if (fw > 0) fill_rect(d.bar.frac > 0 ? mid + 1 : mid - fw, y + 2, fw, h - 4, 1);
        }
    }
}

/* Session view's cells: each track's mode in two letters (MODE_SHORT order). */
const SESSION_TAGS = ["NT", "CH", "AR", "EU", "GN", "GR", "DR"];

/* ---- Screen reader (Schwung's, when it's on): what the screen shows, said
 * as it changes: where you are (track, mode, view, recording), the knob
 * being touched or turned (its name and value with units), the Setup menus'
 * rows, toasts, warnings and confirms. ---- */
const speaker = createSpeaker((text) => announce(text));
let speechOn = false, speechCheckAt = 0;
function whereSpoken() {
    if (moveLayer) return "MOVE'S KNOBS";
    if (moono.layer) return "MOONO";
    const tr = tracks[sel];
    const parts = view === "session" ? ["SESSION", "T" + (sel + 1)]
        : ["T" + (sel + 1), performanceOn ? "PERFORMANCE" : MODE_NAMES[tr.mode]];
    if (tr.muted) parts.push("MUTED");
    if (loopMode) parts.push("LOOP");
    if (entry) parts.push("STEP ENTRY");
    if (recState === "rec") parts.push("RECORDING"); else if (recState === "counting") parts.push("COUNT IN");
    return parts.join(", ");
}
function speechTick() {
    const now = Date.now();
    if (now >= speechCheckAt) { speechCheckAt = now + 1000; speechOn = typeof tts_get_enabled !== "function" || !!tts_get_enabled(); }
    if (!speechOn) { speaker.reset(); return; }      /* (turned on later: the current state is said) */
    speaker.update("where", whereSpoken());
    let confirm = "";
    if (quitArmed()) confirm = "QUIT SEQUE? Click the jog to quit, Back to stay";
    else if (resetArmed()) confirm = "RESET ALL? Every track and pattern. Click the jog to reset, Back to keep";
    else if (renaming) { const c = renaming.name[renaming.pos]; confirm = "RENAME " + renaming.name.trim() + ", letter " + (!c || c === " " ? "space" : c); }
    speaker.update("confirm", confirm);
    const d = moveLayer || confirm ? null : knobShown();
    speaker.update("scope", d ? d.scope : "");
    speaker.update("knob", d ? d.name + ", " + d.value : "");
    if (menu.open && !d && !confirm) {
        const it = menu.rows()[menu.cursor];
        speaker.update("menu", menu.page.title);
        speaker.update("row", it ? it.label + ", " + menu.valueText(it) + (menu.editing ? ", EDITING" : "") : "");
    } else { speaker.update("menu", ""); speaker.update("row", ""); }
    speaker.update("toast", toast && now < toastUntil ? toast : "");
    speaker.update("warning", warning && now < warningUntil ? warning.join(" ") : "");
    speaker.flush(now);
}

function drawMenu() {
    print(0, 0, menu.page.title + (menu.page.id === "global" || menu.page.noTrack ? "" : " T" + (sel + 1)), 1);
    draw_line(0, 9, 127, 9, 1);
    const rows = menu.rows();
    const top = clamp(menu.cursor - MENU_ROWS + 1, 0, Math.max(0, rows.length - MENU_ROWS));
    for (let r = 0; r < MENU_ROWS && top + r < rows.length; r++) {
        const it = rows[top + r], y = 12 + r * 10;
        const on = top + r === menu.cursor;
        const value = menu.valueText(it);
        const vx = 127 - text_width(value) - 2;
        if (on && !menu.editing) fill_rect(0, y - 1, 128, 9, 1);
        if (on && menu.editing) fill_rect(vx - 2, y - 1, 128 - vx + 2, 9, 1);
        print(2, y, fitText(it.label, vx - 6), on && !menu.editing ? 0 : 1);
        print(vx, y, value, on ? 0 : 1);
    }
    needsDraw = false;
    lastDraw = Date.now();
}

/* A short message over the middle band: what just happened (seque's screen and Moono's). */
function drawToast() {
    if (toast && Date.now() < toastUntil) {
        /* too wide for one line: split at the space nearest the middle */
        let lines = [toast];
        if (text_width(toast) > 118) {
            const sp = [...toast].map((c, k) => (c === " " ? k : -1)).filter((k) => k > 0);
            const mid = sp.length ? sp.reduce((a, b) => (Math.abs(b - toast.length / 2) < Math.abs(a - toast.length / 2) ? b : a)) : -1;
            if (mid > 0) lines = [toast.slice(0, mid), toast.slice(mid + 1)];
        }
        lines = lines.map((l) => fitText(l, 118));
        const w = Math.max(...lines.map((l) => text_width(l))) + 10, h = lines.length * 10 + 5;
        const x0 = Math.floor((128 - w) / 2), y0 = lines.length > 1 ? 14 : 18;
        fill_rect(x0, y0, w, h, 1);
        lines.forEach((l, k) => print(x0 + 5 + Math.floor((w - 10 - text_width(l)) / 2), y0 + 4 + k * 10, l, 0));
    }
}

function draw() {
    if (Date.now() < tempoUntil && !moveLayer) {          /* Shift + Volume: the tempo, over every screen (Moono's, Dromo's, a menu: user 2026-12-18) */
        clear_screen(); drawKnobOverlay(knobShown()); needsDraw = false; lastDraw = Date.now();
        if (moono.layer) moono.layer.drawnAt = lastDraw;
        return;
    }
    if (moono.layer && !menu.open) {                      /* Moono's own screen (a menu opened over it: seque's) */
        try { drawMoono(MOONO_G, moono.layer.ctl); useFont(FONT_DEFAULT); drawToast(); }
        catch (e) { console.log("moono screen: " + (e && e.stack || e)); moono.drop(); showToast("MOONO SCREEN FAILED", 1500); }   /* never takes seque down */
        useFont(FONT_DEFAULT);
        if (!moono.layer) { needsDraw = true; paintLeds(); return; }
        needsDraw = false; lastDraw = moono.layer.drawnAt = Date.now();
        return;
    }
    if (moveLayer) { needsDraw = false; lastDraw = Date.now(); return; }   /* Move draws the screen */
    clear_screen();
    if (Date.now() < layerFlashUntil) {                  /* Performance: which CC layer, big */
        useFont(FONT_BIG);
        const cc = ccMode() ? ccTitle() : null;
        const w = cc ? cc[0] : view === "session" ? "SESSION" : perfView() ? "PERFORM" : MODE_NAMES[tracks[sel].mode];
        if (text_width(w) > 128) useFont(FONT_DEFAULT);
        print(Math.floor((128 - text_width(w)) / 2), cc && cc[1] ? 16 : 22, w, 1);
        useFont(FONT_DEFAULT);
        if (cc && cc[1]) print(Math.floor((128 - text_width(cc[1])) / 2), 40, cc[1], 1);
        needsDraw = false; lastDraw = Date.now();
        return;
    }
    if (Date.now() < voiceFlashUntil) {                  /* Euclid: which voice / POLY: which sequencer, big */
        useFont(FONT_BIG);
        const w = "VOICE " + (eucVoice ? "B" : "A");
        print(Math.floor((128 - text_width(w)) / 2), 22, w, 1);
        useFont(FONT_DEFAULT);
        needsDraw = false; lastDraw = Date.now();
        return;
    }
    if (renaming) { drawRename(); needsDraw = false; lastDraw = Date.now(); return; }
    if (quitArmed()) { drawQuitConfirm(); needsDraw = false; lastDraw = Date.now(); return; }
    if (lfoScreenShown()) { if (lfoShowDest) drawLfoDest(); else drawLfoShape(); needsDraw = false; lastDraw = Date.now(); return; }
    if (resetArmed()) { drawResetConfirm(); needsDraw = false; lastDraw = Date.now(); return; }
    if (dfamOn() && !menu.open) {                        /* DFAM: its own screen */
        dfam.draw(sel, { ...MOONO_G, shift, touched, FONT_DEFAULT, FONT_BIG });
        useFont(FONT_DEFAULT); drawToast(); needsDraw = false; lastDraw = Date.now();
        return;
    }
    const knob = knobShown();
    /* EVOL / SPICE where they don't work: the warning over the main screen, not their knob */
    const warned = warning && Date.now() < warningUntil && touched >= 0 && ["mut", "spice"].includes(roleOf(touched));
    if (ccPick && touched === ccPick.knob) {              /* choosing a CC knob's parameter (Performance or CC mode) */
        const list = deviceOf(tracks[sel].device).params;
        drawParamList("K" + (ccPick.knob + 1), list, Math.max(0, list.findIndex((x) => x.cc === ccPick.cc && x.ch === ccPick.ch)));
        needsDraw = false; lastDraw = Date.now(); return;
    }
    if (knob && !warned) { drawKnobOverlay(knob); needsDraw = false; lastDraw = Date.now(); return; }
    if (menu.open) { drawMenu(); return; }
    const st = status || {};
    const tr = tracks[sel];

    /* ---- top bar: where am I. Track badge (outlined + MUTE when muted), what the mode needs.
     * No tempo (user, 2026-11-29): it shows when you change it or the metronome. */
    const badge = "T" + (sel + 1);
    const bw = text_width(badge) + 4;
    if (tr.muted) draw_rect(0, 0, bw, 9, 1); else fill_rect(0, 0, bw, 9, 1);
    print(2, 1, badge, tr.muted ? 1 : 0);
    let x = bw + 4;
    if (tr.muted) { print(x, 1, "MUTE", 1); x += text_width("MUTE") + 5; }
    const errors = (st.ovf | 0) + (st.gov | 0) + (st.bad | 0) + (st.mvo | 0) + (st.unk | 0);   /* DSP trouble: top right */
    const trouble = errors ? "!" + errors : "";
    let tx = 128 - (trouble ? text_width(trouble) + 3 : 0);
    if (trouble) print(tx, 1, trouble, 1);
    /* MUT / SPC / LFO: each in its own place at the right, blinking inverted with the mode button */
    const blinkOn = Math.floor(Date.now() / 500) % 2 === 1;
    if (view === "note" && !performanceOn && !entry) {
        const on = liveFlags(tr);
        let fx = tx + 3;                                  /* flush right: the last box ends at the edge */
        for (let k = LIVE_FLAGS.length - 1; k >= 0; k--) {
            const lb = liveFlagLabel(tr, k), w = text_width(lb);
            fx -= w + 4;
            if (!on[k]) continue;
            if (blinkOn) { fill_rect(fx - 1, 0, w + 2, 9, 1); print(fx, 1, lb, 0); }
            else print(fx, 1, lb, 1);
        }
        if (on.some(Boolean)) tx = fx;
    }
    /* the middle of the top bar: what the mode needs (the key is on the pads'
     * octave label; the scale is a press away, Shift + Step 9) */
    let keyText = view === "session" ? "SESSION"
        : performanceOn ? "PERF"
        : changedTags(tr);   /* Euclid's voice: on the pads' label; Gen's VARY: knob 8; POLY: the knob labels */
    if (entry && view === "note") keyText = "STEP " + (entry.cursor + 1) + (entry.ties ? " TIE+" + entry.ties : "");
    if (view !== "session") keyText = [patTag(), keyText].filter(Boolean).join(" ");
    while (keyText.length > 1 && x + text_width(keyText) > tx - 4) keyText = keyText.slice(0, -1);
    print(x, 1, keyText, 1);
    /* your notes transposed live (TR / KEY): those tags blink, inverted, with the mode button */
    const tags = view === "note" && !performanceOn && !entry && notesChanged(tr) ? changedTags(tr) : "";
    if (tags && blinkOn) {
        const at = keyText.indexOf(tags.slice(0, 2));
        if (at >= 0) {
            const shown = keyText.slice(at), tx0 = x + text_width(keyText.slice(0, at));
            fill_rect(tx0 - 1, 0, text_width(shown) + 2, 9, 1);
            print(tx0, 1, shown, 0);
        }
    }

    if (view === "session") {
        /* 16 track cells laid out like the pads (tracks 1-8 on top): the
         * mode in two letters (an empty Notes / Chords / Arp track: a dot),
         * frame = selected, struck through = muted, inverted = the chord source */
        for (let t = 0; t < TRACKS; t++) {
            const x = (t % 8) * 16, y = t < 8 ? 12 : 25;
            const tr = tracks[t];
            const src = t === chordSrc;                  /* the chord source (Keys & Scales): inverted */
            if (src) { fill_rect(x, y, 15, 12, 1); if (t === sel) draw_rect(x + 1, y + 1, 13, 10, 0); }
            else if (t === sel) draw_rect(x, y, 15, 12, 1);
            const c = src ? 0 : 1;
            if (isEmptyPattern(tr)) { fill_rect(x + 6, y + 5, 2, 2, c); continue; }
            const tag = SESSION_TAGS[tr.mode] || "";
            const tx = x + Math.floor((15 - text_width(tag)) / 2);
            print(tx, y + 3, tag, c);
            if (tr.muted) draw_line(x + 1, y + 6, x + 13, y + 6, c);
        }
    } else {
        if (loopMode) {
            /* ---- middle, Loop mode: the loop in large type */
            const cyc = cycleOwner(tr), start = cyc ? 0 : tr.start, len = cyc ? cyc.steps : tr.length;
            print(0, 13, tr.mode === MODE_EUCLID ? "VOICE " + (eucVoice ? "B" : "A") + " STEPS" : cyc ? "GEN STEPS" : "LOOP", 1);
            const n = len % PAGE === 0 ? len / PAGE + (len === PAGE ? " PAGE" : " PAGES")
                : len + (len === 1 ? " STEP" : " STEPS");
            print(128 - text_width(n), 13, n, 1);
            const range = len === 1 ? String(start + 1) : (start + 1) + "-" + (start + len);
            useFont(FONT_BIG);
            print(Math.max(0, Math.floor((128 - text_width(range)) / 2)), 18, range, 1);
            useFont(FONT_DEFAULT);
        } else {
        /* ---- middle: what I'm playing. The held step's notes, or the last
         * notes / chord played (what a step tap enters). A label only while a
         * step is held; on the right, where the pads sit. */
        const held = hold.held >= 0;
        if (performanceOn && !held) {
            /* Performance: the CC layer, the mode underneath, EVOL / SPICE / mod wheel */
            const mt = moveTrackOf(tr);
            print(0, 13, tr.output === 1 ? (mt >= 0 ? "MOVE T" + (mt + 1) : "MOVE CH " + (tr.midiCh + 1)) + (tr.mdev ? " " + deviceOf(tr.device).name : "") : (ccMode() ? "CC " : "") + deviceOf(tr.device).name, 1);
            const right = MODE_SHORT[tr.mode] + " " + padsRoot(tr);
            print(128 - text_width(right), 13, right, 1);
            const line = "EVL " + tr.mutAmt + "  SHZ " + tr.spice + "  MOD " + tr.modWheel;
            print(Math.max(0, Math.floor((128 - text_width(line)) / 2)), 22, line, 1);
            /* what's held: the keyboard's transpose (and octave), the repeat rate, Fill */
            const kv = kbNow(), rk = repeatNow();
            const live = [
                kv !== null ? "TRNSP " + signed(kv) : "",
                kbOct ? "KB OCT " + signed(kbOct) : "",
                rk >= 0 ? "RPT " + REPEAT_RATES[repRates[rk]].label : "",
                fillOn ? "FILL" : "",
            ].filter(Boolean).join("  ");
            if (live) print(Math.max(0, Math.floor((128 - text_width(fitText(live, 128))) / 2)), 31, fitText(live, 128), 1);
        } else if (tr.mode === MODE_POLY) {
            /* POLY: each sequencer's 4 notes (muted: -), the one playing marked */
            const p = tr.poly, pos = polyPositions(p);
            const pads = MODE_SHORT[tr.mode] + " " + padsRoot(tr);
            print(128 - text_width(pads), 13, pads, 1);
            for (let s = 0; s < 2; s++) {
                let x = 0;
                const y = 22 + s * 9;
                print(x, y, "AB"[s], 1);
                x += 12;
                for (let k = 0; k < 4; k++) {
                    const t = p.mute[s].includes(k) ? "-" : noteName(polyNote(tr, s, k));
                    if (k === pos[s] || polyHeld === s * 4 + k) { fill_rect(x - 1, y - 1, text_width(t) + 1, 9, 1); print(x, y, t, 0); }
                    else print(x, y, t, 1);
                    x += 27;
                }
            }
        } else if (tr.mode === MODE_DRUM) {
            /* Drum: the selected drum, big; its Euclid / accents under it */
            const d = tr.drum, l = d.lanes[d.sel];
            if (held) print(0, 13, "STEP " + (hold.held + 1), 1);
            else if (l.hits > 0) drawStepPages(l.steps, drumEucHead(l));
            else drawPages(tr);
            const right = "DRUM" + (tr.speed !== SPEED_DEFAULT ? " " + SPEEDS[tr.speed].label : "");
            print(128 - text_width(right), 13, right, 1);
            const name = laneTitle(tr, d.sel) + (l.mute ? " MUTED" : "");
            const info = [l.hits > 0 ? "EUCLID " + l.hits + "/" + l.steps : "", l.acnt ? "ACCENT " + Math.min(l.acnt, drumHitCount(tr, d.sel)) : ""].filter(Boolean).join("  ");
            useFont(FONT_MID);
            print(Math.max(0, Math.floor((128 - text_width(name)) / 2)), info ? 18 : 21, name, 1);
            useFont(FONT_DEFAULT);
            if (info) print(Math.max(0, Math.floor((128 - text_width(info)) / 2)), 31, info, 1);
        } else if (tr.mode === MODE_GEN) {
            /* Gen: its variation, and the notes it draws from */
            const g = tr.gen;
            drawStepPages(g.steps, genPlayhead(g));
            const pads = MODE_SHORT[tr.mode] + " " + padsRoot(tr);
            print(128 - text_width(pads), 13, pads, 1);
            if (g.pool.length > 4) {                     /* 5-8 held notes: two rows of four */
                [g.pool.slice(0, 4), g.pool.slice(4, 8)].forEach((ns, k) => {
                    const line = ns.map(noteName).join("  ");
                    print(Math.max(0, Math.floor((128 - text_width(line)) / 2)), 22 + k * 9, line, 1);
                });
            } else {
                const from = g.pool.length > 1 ? g.pool.map(noteName).join(" ") : noteName(tr.genBase >= 0 ? tr.genBase : 48) + " UP";
                useFont(FONT_MID);
                print(Math.max(0, Math.floor((128 - text_width(from)) / 2)), 22, from, 1);
                useFont(FONT_DEFAULT);
            }
        } else if (tr.mode === MODE_EUCLID) {
            /* Euclid: the two voices' notes, the one the steps show marked */
            const ev = tr.euc.v;
            drawStepPages(ev[eucVoice].steps, eucPlayhead(ev[eucVoice]));
            const pads = MODE_SHORT[tr.mode] + " " + (eucVoice ? "B" : "A") + " " + padsRoot(tr);   /* the voice shown; BOOL: on knob 8 */
            print(128 - text_width(pads), 13, pads, 1);
            const vn = (v) => { const ns = voiceNotes(v, tr); return noteName(ns[0]) + (ns.length > 1 ? "+" + (ns.length - 1) : ""); };
            const line = "A " + vn(ev[0]) + "   B " + (ev[1].hits ? vn(ev[1]) : "--");
            useFont(FONT_MID);
            print(Math.max(0, Math.floor((128 - text_width(line)) / 2)), 22, line, 1);
            useFont(FONT_DEFAULT);
        } else {
        const shown = held ? tr.steps[hold.held] : chord.chord;
        if (held) print(0, 13, "STEP " + (hold.held + 1), 1);
        else drawPages(tr);
        /* the mode, the rate when it isn't 1/16 (so a slow or fast track is never a
         * surprise), and where its pads sit */
        const pads = MODE_SHORT[tr.mode] + (tr.mode === MODE_ARP && tr.latch ? " LATCH" : "")
            + (tr.speed !== SPEED_DEFAULT ? " " + SPEEDS[tr.speed].label : "") + " " + padsRoot(tr);
        print(128 - text_width(pads), 13, pads, 1);
        const chordMode = tr.mode === MODE_CHORDS && !held;
        const notes = chordMode ? (lastChordName || "--")
            : shown.length ? notesPage(shown) : "--";
        useFont(chordMode ? FONT_BIG : FONT_MID);
        print(Math.max(0, Math.floor((128 - text_width(notes)) / 2)), chordMode ? 19 : 22, notes, 1);
        useFont(FONT_DEFAULT);
        }
        }
    }
    drawToast();
    /* Fill held (Performance): big, until it's let go */
    if (fillOn) {
        fill_rect(16, 13, 96, 25, 1);
        useFont(FONT_BIG);
        print(Math.floor((128 - text_width("FILL")) / 2), 16, "FILL", 0);
        useFont(FONT_DEFAULT);
    }
    if (warning && Date.now() < warningUntil) {
        const on = Math.floor((Date.now() - warningAt) / WARNING_BLINK_MS) % 2 === 0;
        const h = warning.length > 1 ? 23 : 15, y0 = warning.length > 1 ? 14 : 18;
        fill_rect(0, y0, 128, h, on ? 1 : 0);
        if (!on) draw_rect(0, y0, 128, h, 1);
        warning.forEach((line, k) => {
            const x = Math.max(0, Math.floor((127 - text_width(line)) / 2));
            printBold(x, y0 + 4 + k * 10, line, on ? 0 : 1);
        });
    }

    /* ---- knob grid: knobs 1-4 over 5-8, labels only (touch a knob for its
     * value). Blank = that knob does nothing right now. */
    draw_line(0, 40, 127, 40, 1);
    const ctx = knobCtx();
    /* Holding a step for a while: the knobs show its values, not their names. */
    const showValues = ctx.step && hold.held >= 0 && Date.now() - hold.pressAt >= VALUES_AFTER_MS;
    /* a knob with a Shift layer: a dot, top right; Shift held: every knob shows that layer, ----
     * where it has none (as on Moono's screen, user 2026-12-12) */
    const plainCtx = { ...ctx, shift: false }, shiftCtx = { ...ctx, shift: true };
    for (let k = 0; k < 8; k++) {
        const d = describeKnob(k, ctx);
        const r0 = knobRoleOf(k, plainCtx), r1 = knobRoleOf(k, shiftCtx);
        const same = r0 && SHIFT_SAME_ROLE[r0];          /* the same knob, Shift its other way (octaves, accents) */
        const layered = !!r0 && (!!same || (r1 !== r0 && !!r1));
        let label = fitText(showValues ? knobValueLabel(d) : knobLabel(d), 30);
        if (shift && !showValues && r0) label = layered ? (same || label) : "----";
        if (!label) continue;
        const cx = (k % 4) * 32 + 16, y = k < 4 ? 44 : 55, w = text_width(label);
        print(cx - Math.floor(w / 2), y, label, 1);
        if (layered && !shift && !showValues) fill_rect(cx - Math.floor(w / 2) + w + 1, y, 2, 2, 1);
    }

    needsDraw = false;
    lastDraw = Date.now();
}

/* ---- input ---- */

/* knobs whose Shift turn is another way of the same job (onKnob): their Shift label */
const SHIFT_SAME_ROLE = { trans: "OCT", tune: "OCT", atune: "OCT", etune: "OCT", gtune: "OCT", ptune: "OCT", frng: "OCT", harm: "OCT", dacnt: "AROT" };
function onKnob(i, delta) {
    if (delta === 0) return;
    if (dfamOn()) { dfam.knob(sel, i, delta, shift, copyHeld); if (shift) shiftUsed = true; markDirty(); needsDraw = true; paintLeds(); return; }
    overlayKnob = i; overlayUntil = Date.now() + OVERLAY_LINGER_MS; needsDraw = true;
    const r0 = roleOf(i);
    /* Shift = bigger jumps: transpose and tune move by octaves (own detent count) */
    const big = shift && (r0 === "trans" || r0 === "tune" || r0 === "atune");
    const dr = shift && r0 === "ldep" ? "lpol" : shift && r0 === "lrate" ? "lsync"   /* Shift: the LFO's polarity / sync */
        : r0 === "lrate" && !tracks[sel].lfo.sync ? "lratef"   /* the LFO's time rate: fine, a value a detent */
        : (r0 === "cc" || r0 === "ccstep") && ccIsChoice(ccParam(i)) ? "ccopt" : r0;   /* a device's choices (SAW / SQR): a few detents each */
    delta = detents.feed(i, big ? dr + "Oct" : dr, delta);
    if (delta === 0) return;                             /* still building up to the next value */
    const euclidTrack = tracks[sel].mode === MODE_EUCLID;
    if (view === "note" && allHeld && tracks[sel].mode === MODE_POLY && roleOf(i) === "pvel") {   /* GEARS, Copy + VELO: every step's, their differences kept */
        const p = tracks[sel].poly;
        for (let s = 0; s < 2; s++) for (let k = 0; k < 4; k++) p.svel[s][k] = clamp(polyStepVel(p, s, k) + delta, 1, 127);
        sendPoly(sel); markDirty(); needsDraw = true;
        return;
    }
    if (view === "note" && hold.held >= 0 && roleOf(i) === "ccstep") {   /* CC mode, steps held: their CC values */
        const tr = tracks[sel], slot = tr.cc[i];
        for (const h of heldSteps()) {
            const was = motionAt(tr, "cc" + i, h);
            ccRecWrite(sel, i, h, ccTurn(ccParam(i), was === null ? slot.val : was, delta));
        }
        return;
    }
    if (allSteps()) { editAllSteps(i, delta); return; }
    if (view === "note" && hold.held >= 0 && !euclidTrack) {
        let moved = false;
        for (const h of heldSteps()) moved = editHeldStep(h, i, delta) || moved;
        if (moved && roleOf(i) === "tune") tuneMoved += tuneStep(delta);
        return;
    }
    const role = roleOf(i);
    const tr = tracks[sel];
    switch (role) {
    case "vel":
        velocity = clamp(velocity + delta, 1, 127); markDirty();
        if (tr.mode === MODE_ARP && tr.latch) { dsp("avel", [sel, velocity]); arpLiveVel[sel] = velocity; }   /* latched: the arp's velocity too */
        break;
    case "len": length = stepLength(length, delta, tr.mode === MODE_NOTES || tr.mode === MODE_CHORDS); markDirty(); break;   /* Notes / Chords: INF past the longest */
    case "trans": {
        const step = shift ? SCALES[scale].steps.length : 1;    /* Shift: an octave of the scale */
        const t = clamp(tr.trans + delta * step, -TRANSPOSE_MAX, TRANSPOSE_MAX);
        if (t !== tr.trans) { tr.trans = t; resendTrack(sel); }
        break;
    }
    case "sadv": entryAdv = clamp(entryAdv + delta, 0, ENTRY_ADVANCES.length - 1); break;
    case "frng": case "fphr": {                          /* Session knobs 6-7: FOLLOW's zone width and shape */
        if (!canFollow(sel)) break;
        if (role === "frng") tr.frange = stepRange(tr.frange, delta * (shift ? 12 : 1));   /* Shift: an octave */
        else tr.fphrase = clamp(tr.fphrase + delta, 0, PHRASES.length - 1);
        sendFollow(sel);
        break;
    }
    case "fmode": {                                      /* Performance knob 4: SHIFT / VOICE */
        if (!canFollow(sel)) break;
        const v = clamp(tr.fmode + delta, 0, 1);
        if (v !== tr.fmode) { tr.fmode = v; sendFollow(sel); }
        break;
    }
    case "harm": {                                       /* Session knob 5: the selected track's own interval over the chords */
        if (!canFollow(sel)) break;
        const v = clamp(tr.harm + delta * (shift ? 7 : 1), -HARM_MAX, HARM_MAX);   /* Shift: an octave of the scale */
        if (v !== tr.harm) { tr.harm = v; sendFollow(sel); }
        break;
    }
    case "speed": {
        const v = clamp(tr.speed + delta, 0, SPEEDS.length - 1);
        if (v !== tr.speed) { tr.speed = v; dsp("spd", [sel, SPEEDS[v].pps]); paintLeds(); }
        break;
    }
    case "atune": {                                      /* Arp: move all its chords through the scale (Shift: an octave) */
        const step = shift ? SCALES[scale].steps.length : 1;
        if (tr.latch) {                                  /* latched: TUNE moves the latched arp, live (steps untouched) */
            const lim = 2 * SCALES[scale].steps.length;  /* two octaves either way */
            arpShift[sel] = clamp(arpShift[sel] + delta * step, -lim, lim);
            dsp("ash", [sel, arpShift[sel]]);
            break;
        }
        history.checkpoint(sel, gid, tr);
        let moved = false;
        for (let s = 0; s < STEPS; s++) {
            if (!tr.steps[s].length) continue;
            const m = transposeInScale(tr.steps[s], root, scale, delta * step);
            if (m) { tr.steps[s] = m; sendStep(sel, s); moved = true; }
        }
        if (moved) tuneMoved += delta * step;           /* shown while the knob is touched */
        markDirty();
        break;
    }
    case "cc": {
        const slot = tr.cc[i];
        if (ccPick && ccPick.knob === i) ccPick = null;   /* turning it: the choice is dropped, back to its value */
        const v = ccTurn(ccParam(i), slot.val, delta);   /* choices: the next one; else a value a detent */
        if (v !== slot.val) {
            slot.val = v; sendCcSlot(sel, slot);
            if (ccRecording()) ccRecWrite(sel, i, playheadStep(sel), v);   /* recording: into the step it's on (Move) */
            else if (hasMotion(tr, "cc" + i)) sendMotionCc(sel, i);   /* its own value, between the recorded ones */
            if (tr.lfo.on && LFO_DESTS[tr.lfo.dest] === "CC" && lfoCcBase(sel) !== undefined) sendLfo(sel);   /* the LFO moves from here now */
        }
        break;
    }
    case "lshape": case "ldest": onLfoPadKnob(role, delta); break;
    case "lpol": case "lsync": {                      /* Shift + knob 7 / 8: the LFO's polarity / sync */
        const l = tr.lfo;
        lfoPadUsed = true; lfoKnobShown = true;
        if (role === "lpol") { const u = delta > 0 ? 1 : 0; if (!lfoNoShape(l) && u !== l.uni) { l.uni = u; sendLfo(sel); markDirty(); } }
        else { const sy = delta > 0 ? 0 : 1; if (sy !== l.sync) { l.sync = sy; sendLfo(sel); if (hasMotion(tr, "lrate")) sendMotion(sel); markDirty(); } }
        break;
    }
    case "drift": tr.evolDrift = clamp(tr.evolDrift + delta * EVOL_STEP, 0, 100); if (tr.mode === MODE_ARP) sendArpEvol(sel); markDirty(); break;   /* Shift + knob 5 (EVOL): DRIFT */
    case "ldep": {                                    /* the track's LFO depth, -100..100 */
        const l = tr.lfo;
        const v = clamp(l.depth + delta, -100, 100);   /* 1% a detent */
        if (v !== l.depth) { l.depth = v; sendLfo(sel); markDirty(); }
        break;
    }
    case "lrate": {                                   /* synced: bar lengths; free: seconds (Track settings) */
        const l = tr.lfo, key = l.sync ? "srate" : "frate", n = (l.sync ? LFO_SYNC_RATES : LFO_FREE_RATES).length;
        const v = clamp(l[key] + delta, 0, n - 1);
        if (v !== l[key]) { l[key] = v; sendLfo(sel); markDirty(); }
        break;
    }
    case "trole": { const v = clamp(tr.trole + delta, 0, ROLES.length - 1); if (v !== tr.trole) { tr.trole = v; sendHum(sel); if (tr.mode === MODE_DRUM) for (let k = 0; k < DRUM_LANES; k++) sendDrumLane(sel, k); markDirty(); } break; }   /* a DRUM-type track's ROLE (sent as TIGHT while ROLE is off) */
    case "gevo": { const v = clamp(gEvol + delta * EVOL_STEP, 0, MUT_MAX); if (v !== gEvol) { gEvol = v; macroDirty = true; markDirty(); } break; }   /* Session: EVOL+ */
    case "gshz": { const v = clamp(gShiz + delta * 5, 0, 100); if (v !== gShiz) { gShiz = v; macroDirty = true; markDirty(); } break; }       /* Session: SHIZ+ */
    case "ghum": { const v = clamp(gHum + delta, 0, HUM_MAX); if (v !== gHum) { gHum = v; sendMacroHum(); markDirty(); } break; }           /* Session: HUM+ */
    case "gstu": { const v = clamp(gStut + delta, 0, STUTTER_RATES.length - 1); if (v !== gStut) { gStut = v; if (gStutOn) sendStutter(); markDirty(); } break; }   /* Session: STUTTER's rate */
    case "gsts": { const v = clamp(gStutDrums + delta, 0, 1); if (v !== gStutDrums) { gStutDrums = v; if (gStutOn) sendStutter(); markDirty(); } break; }
    case "hum": {                                     /* HUM: a drum track's live feel */
        const v = clamp(tr.hum + delta, 0, HUM_MAX);
        if (v !== tr.hum) { tr.hum = v; dsp("hum", [sel, humAmt(tr)]); markDirty(); }
        break;
    }
    case "mut": {
        if (liveWarning("mut")) break;
        const v = clamp(tr.mutAmt + delta * EVOL_STEP, 0, MUT_MAX);
        if (!tr.mutAmt && v) freshEvol(sel);   /* up from 0: something fresh (and saved) */
        if (v !== tr.mutAmt) { tr.mutAmt = v; applyMutation(sel); sendLive(sel); markDirty(); }
        break;
    }
    case "sfocus": { const f = clamp((tr.spiceEnd || 0) + delta * 5, 0, 100); if (f !== tr.spiceEnd) { tr.spiceEnd = f; if (tr.spice) sendLive(sel); markDirty(); } break; }   /* Shift + SPICE: towards the end */
    case "spice": {
        if (liveWarning("spice")) break;
        const v = clamp(tr.spice + delta * 5, 0, 100);
        if (v && !tr.spice) tr.spiceSeed = 1 + Math.floor(Math.random() * 1e9);   /* up from 0: a fresh spice */
        if (v !== tr.spice) { tr.spice = v; sendLive(sel); markDirty(); }
        break;
    }
    case "eoct": { const v = tr.euc.v[eucVoice]; const o = clamp((v.oct || 1) + delta, 1, 4); if (o !== v.oct) { v.oct = o; sendEuc(sel); markDirty(); } break; }   /* Shift + PLAY: octaves */
    case "eplay": { const v = tr.euc.v[eucVoice]; const p = clamp((v.play || 0) + delta, 0, PLAY_MODES.length - 1); if (p !== v.play) { v.play = p; sendEuc(sel); markDirty(); } break; }   /* PLAY: PULSE / an arp order */
    case "evel": case "elen": case "etune": case "erate": case "ehits": case "erot": case "esteps": case "ebool": {
        const e = tr.euc;
        if (role === "ebool") { e.op = clamp(e.op + delta, 0, BOOLS.length - 1); sendEuc(sel); markDirty(); break; }
        const v = e.v[eucVoice];
        switch (role) {
        case "evel": v.vel = clamp(v.vel + delta, 1, 127); break;
        case "elen": v.len = stepLength(v.len, delta); break;
        case "etune": {                                  /* moves the voice's notes through the scale; Shift: an octave */
            const step = shift ? SCALES[scale].steps.length : 1;
            const moved = transposeInScale(v.notes, root, scale, delta * step);
            if (moved) { v.notes = moved; tuneMoved += delta * step; }
            break;
        }
        case "erate": v.rate = clamp(v.rate + delta, 0, SPEEDS.length - 1); break;
        case "ehits": v.hits = clamp(v.hits + delta, 0, v.steps); break;
        case "erot": v.rot = (v.rot + delta + v.steps) % v.steps; break;
        case "esteps":
            v.steps = clamp(v.steps + delta, 1, EUC_MAX_STEPS);
            v.hits = Math.min(v.hits, v.steps); v.rot = Math.min(v.rot, v.steps - 1);
            v.mute = v.mute.filter((x) => x < v.steps);
            break;
        }
        sendEuc(sel);
        markDirty();
        paintLeds();
        break;
    }
    case "ptrn": case "aspd": case "arange": case "dist": {
        const a = tr.arp;
        const key = { ptrn: "ptrn", aspd: "spd", arange: "range", dist: "dist" }[role];
        const lim = { ptrn: [0, ARP_PATTERNS.length - 1], spd: [0, ARP_SPEEDS.length - 1], range: [1, 4], dist: [-12, 12] }[key];
        const v = clamp(a[key] + delta, lim[0], lim[1]);
        if (v === a[key]) break;
        const autos = arpAutoSteps(tr);
        a[key] = v;
        sendArp(sel);
        refitArp(sel, autos);                            /* steps on their auto length follow */
        markDirty();
        break;
    }
    case "dens": case "grange": case "move": case "vary": case "gsteps": case "gvel": case "glen": case "grate": case "gtune": {
        const g = tr.gen;
        switch (role) {
        case "gvel": g.vel = clamp(g.vel + delta, 1, 127); break;
        case "glen": g.len = stepLength(g.len, delta); break;
        case "grate": g.rate = clamp(g.rate + delta, 0, SPEEDS.length - 1); break;
        case "gsteps": g.steps = clamp(g.steps + delta, 1, 64); g.mute = g.mute.filter((x) => x < g.steps); break;
        case "gtune": {                                  /* moves the lowest note / the held notes through the scale; Shift: an octave */
            const step = shift ? SCALES[scale].steps.length : 1;
            if (g.pool.length > 1) { const m = transposeInScale(g.pool, root, scale, delta * step); if (m) g.pool = m; }
            const b = transposeInScale([tr.genBase >= 0 ? tr.genBase : 48], root, scale, delta * step);
            if (b) { tr.genBase = b[0]; tuneMoved += delta * step; }
            break;
        }
        default: {
            const key = { dens: "dens", grange: "range", move: "move", vary: "seed" }[role];
            const [lo, hi] = GEN_LIMITS[key];
            g[key] = clamp(g[key] + delta * (key === "dens" ? 5 : 1), lo, hi);
        }
        }
        sendGen(sel);
        markDirty();
        paintLeds();
        break;
    }
    case "dhvel": {                                      /* a Euclidean hit held: its own velocity */
        const h = eucHitInfo(), l = drumLane();
        if (!h) break;
        if (!l.evel) l.evel = [];
        eucHitEdited = true;
        l.evel[h.j] = clamp(h.vel + delta, 1, 127);
        sendDrumLane(sel, h.k); markDirty();
        break;
    }
    case "dnudge": nudgeDrum(heldDrumPad(), delta); break;
    case "dvel": case "dlen": case "dprob": case "dhits": case "dsteps": case "drot": case "dacnt": {
        const k = tr.drum.sel, l = tr.drum.lanes[k];
        if (role === "dhits" || role === "dsteps") l.evel = [];   /* the hits are redistributed: their edits go */
        switch (role) {
        /* VELO LEN PROB: what new hits get (as in Notes) and what Euclidean
         * hits play; the hits already there keep theirs (Copy + knob: all of them) */
        case "dvel": l.vel = clamp(l.vel + delta, 1, 127); break;
        case "dlen": l.len = stepLength(l.len, delta); break;
        case "dprob": {
            const p = PROBS.indexOf(l.prob);
            l.prob = PROBS[clamp((p < 0 ? PROBS.length - 1 : p) + delta, 0, PROBS.length - 1)];
            break;
        }
        case "dhits": l.hits = clamp(l.hits + delta, 0, l.steps); page = Math.min(page, viewMaxPage(tr)); break;
        case "dsteps":
            l.steps = clamp(l.steps + delta, 1, EUC_MAX_STEPS);
            l.hits = Math.min(l.hits, l.steps); l.rot = Math.min(l.rot, l.steps - 1);
            page = Math.min(page, viewMaxPage(tr));
            break;
        case "drot": l.rot = (l.rot + delta + l.steps) % l.steps; break;
        default:                                         /* ACNT; Shift: rotate the accents */
            if (shift) { const n = Math.max(1, drumHitCount(tr, k)); l.arot = (((l.arot % n) + delta) % n + n) % n; }   /* round the drum's hits */
            else l.acnt = clamp(l.acnt + delta, 0, Math.max(0, drumHitCount(tr, k)));
        }
        sendDrumLane(sel, k);
        markDirty();
        paintLeds();
        break;
    }
    case "pvel": case "plen": case "ptune": case "prate": case "pdiv": {
        const p = tr.poly;
        if (role === "pvel" && polyHeld >= 0) p.svel[polyHeld >> 2][polyHeld & 3] = clamp(polyStepVel(p, polyHeld >> 2, polyHeld & 3) + delta, 1, 127);   /* a step held: its own */
        else if (role === "pvel") p.vel = clamp(p.vel + delta, 1, 127);   /* the steps without their own */
        else if (role === "plen") p.len = stepLength(p.len, delta);
        else if (role === "prate") p.rate = clamp(p.rate + delta, 0, SPEEDS.length - 1);
        else if (role === "pdiv") p.div[i - 4] = clamp(p.div[i - 4] + delta, 1, POLY_DIV_MAX);
        else {                                           /* TUNE: the held step, else all 8; Shift: an octave */
            const step = shift ? SCALES[scale].steps.length : 1;
            const cells = polyHeld >= 0 ? [polyHeld] : [0, 1, 2, 3, 4, 5, 6, 7];
            let moved = false;
            for (const c of cells) {
                const m = transposeInScale([polyNote(tr, c >> 2, c & 3)], root, scale, delta * step);
                if (m) { p.notes[c >> 2][c & 3] = m[0]; moved = true; }
            }
            if (moved) tuneMoved += delta * step;
            if (polyHeld >= 0) polyHeldUsed = true;
        }
        sendPoly(sel);
        markDirty();
        paintLeds();
        break;
    }
    case "spread": {                                     /* CLOSE / OPEN / WIDE */
        const v = clamp(tr.cperf.spread + delta, 0, SPREADS.length - 1);
        if (v !== tr.cperf.spread) { tr.cperf.spread = v; markDirty(); updatePads(); }
        break;
    }
    case "hold": {                                       /* HOLD: a chord sounds until the next */
        const h = delta > 0;
        if (h !== tr.cperf.hold) { tr.cperf.hold = h; markDirty(); updatePads(); }
        break;
    }
    case "bass": {
        const v = clamp(tr.cperf.bass + delta, 0, BASSES.length - 1);
        if (v !== tr.cperf.bass) { tr.cperf.bass = v; markDirty(); updatePads(); }
        break;
    }
    case "strum": {
        const v = clamp(tr.strum + delta * STRUM_STEP, 0, STRUM_MAX);
        if (v !== tr.strum) { tr.strum = v; dsp("pstr", [v]); markDirty(); }   /* new steps and the pads; steps keep their own */
        break;
    }
    default: return;
    }
    paintLeds();
    needsDraw = true;
}

/* Delete + touch a knob: put what it controls back to its default. */
function resetKnob(i) {
    const tr = tracks[sel];
    const h = view === "note" ? hold.held : -1;
    const role = roleOf(i);
    const mk = h < 0 ? roleKey(role, i) : null;          /* recorded motion on it: that goes first */
    if (mk && hasMotion(tr, mk)) { clearMotion(tr, mk); dsp("mclr", [sel, motLane(mk)]); markDirty(); needsDraw = true; showToast("AUTOMATION CLEARED"); return; }
    if (role === "pvel" && view === "note") {            /* GEARS: a held step back to the track's; Copy: all of them; else the track's to 100 */
        const p = tr.poly;
        if (polyHeld >= 0) p.svel[polyHeld >> 2][polyHeld & 3] = 0;
        else if (allHeld) p.svel = [[0, 0, 0, 0], [0, 0, 0, 0]];
        else p.vel = POLY_DEFAULTS_VEL;
        sendPoly(sel); markDirty(); needsDraw = true;
        return;
    }
    if (allSteps()) {
        const all = filledSteps();
        if (!all.length || !["vel", "len", "nudge", "prob", "cond", "rat", "rvel", "aptn", "arng"].includes(role)) return;
        history.checkpoint(sel, gid, tr);
        const d = { vel: VELOCITY_DEFAULT, len: LENGTH_DEFAULT, nudge: 0, prob: 100, cond: 0, rat: 1, rvel: 0, aptn: 0, arng: 0 };
        const field = role === "nudge" ? "nud" : role;
        for (const s of all) { tr[field][s] = d[role]; sendStep(sel, s); }
    } else if (h >= 0 && tr.steps[h].length) {
        if (!["vel", "len", "nudge", "prob", "cond", "rat", "rvel", "aptn", "arng", "sstrum", "ssize", "sinv", "sspread"].includes(role)) return;
        history.checkpoint(sel, gid, tr);
        if (role === "ssize" || role === "sinv" || role === "sspread") {   /* Chords: back to a close triad, root position, on its root */
            const c = chordShape(tr.steps[h], root, scale);
            const n = c && buildChord(c.rootNote, root, scale, role === "ssize" ? 0 : c.size, role === "ssize" ? Math.min(c.inv, 2) : role === "sinv" ? 0 : c.inv, role === "sspread" ? 0 : c.spread);
            if (n) tr.steps[h] = n;
            hold.knobEdit(); sendStep(sel, h);
            return;
        }
        if (role === "vel") tr.vel[h] = VELOCITY_DEFAULT;
        else if (role === "len") tr.len[h] = LENGTH_DEFAULT;
        else if (role === "nudge") tr.nud[h] = 0;
        else if (role === "cond") tr.cond[h] = 0;
        else if (role === "prob") tr.prob[h] = 100;
        else if (role === "rvel") tr.rvel[h] = 0;
        else if (role === "sstrum") tr.strm[h] = 0;
        else if (role === "aptn") tr.aptn[h] = 0;
        else if (role === "arng") tr.arng[h] = 0;
        else tr.rat[h] = 1;
        hold.knobEdit();
        sendStep(sel, h);
    } else if (role === "vel") { velocity = VELOCITY_DEFAULT; markDirty(); }
    else if (role === "len") { length = LENGTH_DEFAULT; markDirty(); }
    else if (role === "trans") { if (!tr.trans) return; tr.trans = 0; resendTrack(sel); }
    else if (role === "speed") { if (tr.speed === SPEED_DEFAULT) return; tr.speed = SPEED_DEFAULT; dsp("spd", [sel, SPEEDS[tr.speed].pps]); }
    else if (["ptrn", "aspd", "arange", "dist"].includes(role)) {
        const key = { ptrn: "ptrn", aspd: "spd", arange: "range", dist: "dist" }[role];
        const autos = arpAutoSteps(tr);
        tr.arp[key] = ARP_DEFAULTS[key];
        sendArp(sel);
        refitArp(sel, autos);
    }
    else if (["dens", "grange", "move", "vary"].includes(role)) {
        const key = { dens: "dens", grange: "range", move: "move", vary: "seed" }[role];
        tr.gen[key] = GEN_DEFAULTS[key];
        sendGen(sel);
    }
    else if (["gvel", "glen", "grate", "gsteps"].includes(role)) {
        const key = { gvel: "vel", glen: "len", grate: "rate", gsteps: "steps" }[role];
        tr.gen[key] = GEN_LINE_DEFAULTS[key];
        sendGen(sel);
    }
    else if (role === "ccstep") {                     /* CC mode, Delete + touch with steps held: their values for it gone */
        const lane = tr.motion && tr.motion["cc" + i];
        if (lane) {
            const before = clonePattern(tr.motion);
            for (const h of heldSteps()) lane[h] = null;
            if (!lane.some((v) => v !== null)) delete tr.motion["cc" + i];
            const after = clonePattern(tr.motion), t = sel;
            const put = (m) => { tracks[t].motion = clonePattern(m); sendMotionCc(t); sendMotion(t); markDirty(); needsDraw = true; };
            put(after);
            history.custom(() => put(before), () => put(after));
        }
    }
    else if (role === "cc") {                         /* Delete + touch a CC knob: back to its device default (parameter and value) */
        tr.cc[i] = deviceSlots(tr.device)[i]; sendCcSlot(sel, tr.cc[i]); sendLfo(sel); if (anyMotion(tr)) sendMotionCc(sel); markDirty();
        showToast("K" + (i + 1) + ": " + paramOf(tr.device, tr.cc[i].num, tr.cc[i].ch).name);
    }
    else if (role === "ldep" || role === "lrate") { const d = lfoDefaults(); if (role === "ldep") tr.lfo.depth = d.depth; else { tr.lfo.srate = d.srate; tr.lfo.frate = d.frate; } sendLfo(sel); }
    else if (role === "hum") { tr.hum = 0; dsp("hum", [sel, humAmt(tr)]); }
    else if (role === "gevo") { gEvol = 0; macroDirty = true; markDirty(); }
    else if (role === "gshz") { gShiz = 0; macroDirty = true; markDirty(); }
    else if (role === "ghum") { gHum = 0; sendMacroHum(); markDirty(); }
    else if (role === "gstu" || role === "gsts") { if (role === "gstu") gStut = STUTTER_DEFAULT; else gStutDrums = 0; if (gStutOn) sendStutter(); markDirty(); }
    else if (role === "trole") { tr.trole = createTrack().trole; sendHum(sel); if (tr.mode === MODE_DRUM) for (let k = 0; k < DRUM_LANES; k++) sendDrumLane(sel, k); }
    else if (role === "dhvel") { const h = eucHitInfo(); if (!h) return; drumLane().evel[h.j] = 0; sendDrumLane(sel, h.k); }
    else if (role === "mut") { tr.mutAmt = 0; applyMutation(sel); sendLive(sel); }
    else if (role === "spice") { tr.spice = 0; sendLive(sel); }
    else if (role === "sfocus") { tr.spiceEnd = 0; sendLive(sel); markDirty(); }
    else if (["harm", "frng", "fphr", "fmode"].includes(role)) {   /* FOLLOW's knobs: HARM 0, RNGE / PHRS off, MODE SHIFT */
        if (role === "harm") tr.harm = 0; else if (role === "frng") tr.frange = 0; else if (role === "fphr") tr.fphrase = 0; else tr.fmode = 0;
        sendFollow(sel);
    }
    else if (role === "drift") { tr.evolDrift = 0; if (tr.mode === MODE_ARP) sendArpEvol(sel); markDirty(); }
    else if (["lshape", "ldest", "lpol", "lsync"].includes(role)) {   /* the LFO pads' knobs: sine, VELO, bipolar, bars */
        const l = tr.lfo, d = lfoDefaults();
        if (role === "lshape") l.shape = d.shape; else if (role === "ldest") l.dest = d.dest; else if (role === "lpol") l.uni = d.uni; else l.sync = d.sync;
        sendLfo(sel); markDirty();
    }
    else if (role && role[0] === "e" && tr.mode === MODE_EUCLID) {
        if (role === "ebool") tr.euc.op = 0;
        else {
            const k = eucVoice, v = tr.euc.v[k], d = EUC_VOICE_DEFAULTS[k];
            const key = { evel: "vel", elen: "len", etune: "tune", erate: "rate", ehits: "hits", erot: "rot", esteps: "steps", eplay: "play", eoct: "oct" }[role];
            v[key] = d[key];
            v.hits = Math.min(v.hits, v.steps); v.rot = Math.min(v.rot, v.steps - 1);
        }
        sendEuc(sel);
    }
    else if (["dvel", "dlen", "dprob", "dhits", "dsteps", "drot", "dacnt"].includes(role)) {   /* Drum: the drum's setting back (hits keep their own values) */
        const l = tr.drum.lanes[tr.drum.sel];
        if (role === "dacnt" && shift) l.arot = 0;
        else { const key = { dvel: "vel", dlen: "len", dprob: "prob", dhits: "hits", dsteps: "steps", drot: "rot", dacnt: "acnt" }[role]; l[key] = laneDefaults()[key]; if (key === "hits" || key === "steps") l.evel = []; }
        l.hits = Math.min(l.hits, l.steps); l.rot = Math.min(l.rot, l.steps - 1);
        page = Math.min(page, viewMaxPage(tr));
        sendDrumLane(sel, tr.drum.sel); markDirty();
    }
    else if (role === "hold") { tr.cperf.hold = false; markDirty(); updatePads(); }
    else if (role === "spread") { tr.cperf.spread = 0; markDirty(); updatePads(); }
    else if (role === "bass") { tr.cperf.bass = 0; markDirty(); updatePads(); }
    else if (role === "strum") { tr.strum = 0; dsp("pstr", [0]); markDirty(); }
    else if (role === "atune") { arpShift[sel] = 0; dsp("ash", [sel, 0]); showToast("TUNE 0"); }   /* Arp: back as played */
    else return;
    overlayKnob = i; overlayUntil = Date.now() + OVERLAY_LINGER_MS;
    paintLeds();
    needsDraw = true;
}

/* A knob turned while a step is held edits that step (empty steps: nothing). */
/* Change one step's value for a knob role. Returns false if nothing could change. */
function applyStepRole(tr, s, role, delta) {
    const notes = tr.steps[s];
    switch (role) {
    case "tune": {
        const next = transposeInScale(notes, root, scale, shift ? delta * SCALES[scale].steps.length : delta);
        if (!next) return false;
        tr.steps[s] = next;
        return true;
    }
    case "vel": tr.vel[s] = clamp(tr.vel[s] + delta, 1, 127); return true;
    case "len": tr.len[s] = stepLength(tr.len[s], delta, tr.mode === MODE_NOTES || tr.mode === MODE_CHORDS); return true;   /* INF: a drone */
    case "nudge": tr.nud[s] = clamp(tr.nud[s] + delta, -NUDGE_MAX, NUDGE_MAX); return true;
    case "cond": tr.cond[s] = clamp(tr.cond[s] + delta, 0, CONDITIONS.length - 1); return true;
    case "prob": {                                       /* along PROBS: clockwise = more likely */
        const k = PROBS.indexOf(tr.prob[s]);
        tr.prob[s] = PROBS[clamp((k < 0 ? PROBS.length - 1 : k) + delta, 0, PROBS.length - 1)];
        return true;
    }
    case "rvel": tr.rvel[s] = clamp(tr.rvel[s] + delta * RVEL_STEP, -100, 100); return true;
    case "sstrum": tr.strm[s] = clamp(tr.strm[s] + delta * STRUM_STEP, 0, STRUM_MAX); return true;
    case "ssize": case "sinv": case "sspread": {          /* Chords: this step's chord, rebuilt on its own root */
        const n = reshapeChord(tr.steps[s], root, scale, role === "ssize" ? "size" : role === "sinv" ? "inv" : "spread", delta);
        if (!n) return false;
        tr.steps[s] = n;
        return true;
    }
    case "aptn": case "arng": {
        const auto = tr.steps[s].length && tr.len[s] === arpAutoLen(tr, s, tr.steps[s].length);
        if (role === "aptn") tr.aptn[s] = clamp(tr.aptn[s] + delta, 0, ARP_PATTERNS.length);
        else tr.arng[s] = clamp(tr.arng[s] + delta, 0, 4);
        if (auto) tr.len[s] = arpAutoLen(tr, s, tr.steps[s].length);   /* still auto: it follows */
        return true;
    }
    case "rat": tr.rat[s] = clamp(tr.rat[s] + delta, 1, RATCHET_MAX); return true;
    default: return false;
    }
}

function editHeldStep(s, i, delta) {
    const tr = tracks[sel];
    const role = roleOf(i);
    if (!tr.steps[s].length || !role) return false;
    history.checkpoint(sel, gid, tr);
    if (!applyStepRole(tr, s, role, delta)) return false;
    hold.knobEdit();
    sendStep(sel, s);
    paintLeds();
    needsDraw = true;
    return true;
}

/* Arrows. With a step held (or Copy for ALL): Up/Down tune its notes one
 * scale step (Shift: an octave), Left/Right nudge it 1/24 of a step (Shift:
 * 6/24). These rewrite the steps, unlike the live transpose. Otherwise Up/Down
 * move the pads an octave, as on Move. */
/* Holding an arrow while editing repeats it: after ARROW_DELAY_MS, every ARROW_EVERY_MS. */
const ARROW_DELAY_MS = 400, ARROW_EVERY_MS = 80;
let arrowHeld = -1, arrowNextAt = 0;

function arrowEditing() {
    const tr = tracks[sel];
    return view === "note" && ((hold.held >= 0 && tr.steps[hold.held].length > 0) || allSteps());
}

function onArrow(cc) {
    if (dfamOn()) {                                      /* DFAM: Left / Right back / ADVANCE; Up / Down the keys' octave */
        if (cc === CC_LEFT || cc === CC_RIGHT) dfam.arrow(sel, cc === CC_RIGHT ? 1 : -1); else shiftOctave(cc === CC_UP ? 1 : -1);
        paintLeds(); needsDraw = true;
        return;
    }
    if (entry && view === "note" && !loopMode && (cc === CC_LEFT || cc === CC_RIGHT)) { entryArrow(cc === CC_RIGHT ? 1 : -1); return; }
    const tr = tracks[sel];
    if ((cc === CC_LEFT || cc === CC_RIGHT) && loopMode && view === "note") { loopUsed = true; rotateTrack(cc === CC_RIGHT ? 1 : -1); return; }   /* Loop + Left / Right: rotate */
    if ((cc === CC_LEFT || cc === CC_RIGHT) && heldDrumPad() >= 0) { moveDrum(heldDrumPad(), cc === CC_RIGHT ? 1 : -1); return; }
    const held = view === "note" && hold.held >= 0 && tr.steps[hold.held].length > 0;
    const all = allSteps();
    if (!held && !all) {
        if ((cc === CC_UP || cc === CC_DOWN) && hold.held < 0) {
            if (performanceOn && view === "note") setKbOctave(cc === CC_UP ? 1 : -1);   /* Performance: the keyboard's octave */
            else if (view === "session" && !sessionPerf()) setSessionKbOctave(cc === CC_UP ? 1 : -1);   /* Session: the song keyboard's */
            else shiftOctave(cc === CC_UP ? 1 : -1);
        }
        if ((cc === CC_LEFT || cc === CC_RIGHT) && hold.held < 0 && view === "note" && !loopMode) setPage(page + (cc === CC_RIGHT ? 1 : -1));
        return;
    }
    const tune = cc === CC_UP || cc === CC_DOWN;
    if (tune && drumOn(tr)) return;                      /* a drum hit has no pitch (it would change drum) */
    const dir = cc === CC_UP || cc === CC_RIGHT ? 1 : -1;
    const role = tune ? "tune" : "nudge";
    const delta = tune ? dir : dir * (shift ? 6 : 1);   /* tune: Shift = octave inside applyStepRole */
    history.checkpoint(sel, gid, tr);
    const targets = all ? filledSteps() : heldSteps();
    if (tune && heldOverlay !== 2) tuneMoved = 0;        /* a new run of tuning: count from here */
    let moved = false;
    for (const s of targets) { moved = applyStepRole(tr, s, role, delta) || moved; sendStep(sel, s); }
    if (tune && moved) tuneMoved += tuneStep(delta);
    if (held) hold.knobEdit();
    heldOverlay = tune ? 2 : 3;                          /* TUNE / NUDGE, until the step (or Sample) is let go */
    paintLeds();
    needsDraw = true;
}

/* Loop + Left / Right (user 2026-12-02): rotate, one step, in every mode:
 * Notes / Chords / Arp: the loop's steps (wrapping round); Euclid: the voice
 * shown; Gen: its line; Drum: the selected drum's lane; GEARS: both
 * sequencers' notes. One undo per Loop hold. */
function rotateTrack(dir) {
    const tr = tracks[sel];
    if (tr.mode === MODE_EUCLID) {
        const v = tr.euc.v[eucVoice];
        v.rot = (v.rot + dir + v.steps) % v.steps; sendEuc(sel);
        showToast("VOICE " + "AB"[eucVoice] + " ROT " + v.rot);
    } else if (tr.mode === MODE_GEN) {
        const g = tr.gen;
        g.rot = (((g.rot || 0) + dir) % g.steps + g.steps) % g.steps; sendGen(sel);
        showToast("GEN ROT " + g.rot);
    } else if (tr.mode === MODE_DRUM) { moveDrum(tr.drum.sel, dir); return; }
    else if (tr.mode === MODE_POLY) {
        const p = tr.poly, turn = (a) => (dir > 0 ? [a[3], a[0], a[1], a[2]] : [a[1], a[2], a[3], a[0]]);
        p.notes = p.notes.map(turn);
        if (p.svel) p.svel = p.svel.map(turn);
        p.mute = p.mute.map((m) => m.map((k) => (k + dir + 4) % 4));
        sendPoly(sel);
        showToast("GEARS: NOTES ROTATED");
    } else {
        history.checkpoint(sel, loopRotGid, tr);
        const lo = tr.start, n = Math.min(tr.length, STEPS - lo);
        const turn = (a) => { const seg = a.slice(lo, lo + n); for (let k = 0; k < n; k++) a[lo + ((k + dir) % n + n) % n] = seg[k]; };
        turn(tr.steps);
        for (const f of STEP_FIELDS) turn(tr[f]);
        applyMutation(sel);
        for (let i = lo; i < lo + n; i++) sendStep(sel, i);
        showToast(dir > 0 ? "ROTATED RIGHT" : "ROTATED LEFT");
    }
    markDirty(); paintLeds(); needsDraw = true;
}
/* Drum: the drum whose pad (left 4x4) is held, or -1. */
function heldDrumPad() {
    if (view !== "note" || !drumOn() || hold.held >= 0 || (performanceOn && hold.held < 0) || loopMode) return -1;
    for (let i = 0; i < 32; i++) if (padsHeld[i]) { const pl = padLane(i); if (pl) return pl.lane; }
    return -1;
}
/* Hold a drum pad + Left / Right: its whole lane a step earlier / later,
 * round the loop (a Euclidean lane: ROT); + knob 4: a 24th of a step a
 * detent (carrying over steps; a Euclidean lane: its Lane shift). One hold =
 * one undo. */
let drumNudge = 0;                /* this hold's nudge so far, in 24ths (the knob's screen) */
function shiftDrumHits(k, delta, label) {
    const tr = tracks[sel], l = tr.drum.lanes[k];
    history.checkpoint(sel, gid, tr);
    const set = laneSet(tr, k);
    if (!nudgeLane(set, tr.start, tr.length, delta, l)) { showToast("DRUM " + (k + 1) + " EMPTY"); return false; }
    sendLaneHits(sel, k, set);
    if (l.acnt) dsp("dln", laneArgs(tr, sel, k));
    if (label) showToast(label);
    markDirty(); paintLeds(); needsDraw = true;
    return true;
}
function moveDrum(k, dir) {
    const tr = tracks[sel], l = tr.drum.lanes[k];
    if (l.hits > 0) {
        l.rot = (l.rot + dir + l.steps) % l.steps;
        sendDrumLane(sel, k); markDirty(); paintLeds(); needsDraw = true;
        showToast("DRUM " + (k + 1) + " ROT " + l.rot);
        return;
    }
    shiftDrumHits(k, dir * 24, "DRUM " + (k + 1) + (dir > 0 ? " A STEP LATER" : " A STEP EARLIER"));
}
function nudgeDrum(k, delta) {
    const tr = tracks[sel], l = tr.drum.lanes[k];
    if (l.hits > 0) { l.shift = clamp(l.shift + delta, -NUDGE_MAX, NUDGE_MAX); sendDrumLane(sel, k); markDirty(); needsDraw = true; return; }
    if (shiftDrumHits(k, delta, "")) drumNudge += delta;
}
/* ALL (hold Copy): a knob changes every filled step of the track together,
 * keeping their differences. Condition has no order, so it sets them all to
 * the first step's condition moved by the turn. One hold = one undo. */
function filledSteps() { return tracks[sel].steps.map((n, i) => (n.length ? i : -1)).filter((i) => i >= 0); }
function editAllSteps(i, delta) {
    const tr = tracks[sel];
    const role = roleOf(i);                              /* (held roles: Drum's too, so Copy + VELO = every hit of the drum) */
    const all = filledSteps();
    if (!role || !all.length) return;
    history.checkpoint(sel, gid, tr);
    if (role === "cond") {
        const c = clamp(tr.cond[all[0]] + delta, 0, CONDITIONS.length - 1);
        for (const s of all) tr.cond[s] = c;
    } else {
        let moved = false;
        for (const s of all) moved = applyStepRole(tr, s, role, delta) || moved;
        if (moved && role === "tune") tuneMoved += tuneStep(delta);
    }
    for (const s of all) sendStep(sel, s);
    paintLeds();
    needsDraw = true;
}

/* Play button. Hold a step + Play: hear that step once. Otherwise: Internal
 * clock = seque's transport; Following Move = forward the press to Move (Play
 * is not passed through, so a step preview never starts Move). */
let playForwarded = false;
function onPlayButton(down) {
    if (down) {
        const h = view === "note" ? hold.held : -1;
        if (h >= 0 && tracks[sel].steps[h].length) {
            hold.knobEdit();                             /* the hold was used: release won't toggle */
            usedChannels.add(sel);
            if (drumOn()) dsp("dprev", [sel, tracks[sel].drum.sel, h]); else dsp("prev", [sel, h]);
            return;
        }
        if (view === "note" && tracks[sel].mode === MODE_POLY && polyHeld >= 0) {   /* GEARS: hold a step + Play hears it */
            polyHeldUsed = true;                         /* letting go won't turn it off */
            usedChannels.add(sel);
            dsp("pprev", [sel, polyHeld >> 2, polyHeld & 3]);
            return;
        }
        if (src === SRC_INTERNAL) { dsp("play", [status && status.play ? 0 : 1]); return; }
        injectPlay(127);
        playForwarded = true;
    } else if (playForwarded) {
        injectPlay(0);
        playForwarded = false;
    }
}

function injectPlay(value) {
    if (typeof move_midi_inject_to_move === "function") move_midi_inject_to_move([0x0B, 0xB0, CC_PLAY, value]);
}

/* Shift + step: Move's meanings (Move manual), plus 13 = go to Move.
 * 1 Set overview (= Session view), 2 Setup, 3 Workflow, 5 Tempo, 6 Metronome
 * (comes with recording), 7 Groove, 9 Keys & Scales, 10 Full Velocity,
 * 15 Double loop, 16 Quantize. 4, 8, 11 (Move: Repeat), 12, 14: nothing. */
function onShiftStep(i) {
    switch (i) {
    case 0: openMenu("projects"); break;
    case 1: openMenu("global"); break;
    case 2: openMenu("workflow"); break;
    case 4: openMenu("tempo"); break;
    case 5: toggleMetronome(); break;
    case 6: openMenu("groove"); break;
    case 8: openMenu("keys"); break;
    case 9: toggleFullVelocity(); break;
    case 12: goToMove(); break;
    case 14: doubleLoop(); break;
    case 15: quantizeTrack(); break;
    default: break;
    }
}

function toggleMetronome() {
    metro = metro ? 0 : 1;
    dsp("met", [metro, metroLevel]);
    showToast((metro ? "METRONOME ON  " : "METRONOME OFF  ") + shownTempo() + " BPM");
    paintLeds();
}

/* ---- Step entry (hold Record + Play; Notes / Chords) ----
 * Play a note or chord: when every pad is let go it goes on the cursor step
 * (replacing it) at the pads' velocity (the hardest) and the length (knob 2), and the
 * cursor moves on by the step size (knob 3), wrapping inside the loop.
 * Right = a rest; pads held + Right = tie (longer by a step size); Left =
 * back; Delete = back and clear. Step buttons work as in Notes (tap = on /
 * off, hold = edit); the cursor moves only with Left / Right.
 * One undo per entry. Back or Record + Play ends it. */
let entry = null;                 /* { t, cursor, ties, pending, vel } */
let entryAdv = 0;                 /* step size: an ENTRY_ADVANCES index */
function entryAllowed() { return !performanceOn && tracks[sel].mode <= MODE_CHORDS; }
function startEntry() {
    if (!entryAllowed()) { showWarning(performanceOn ? ["STEP ENTRY:", "LEAVE PERFORMANCE"] : ["STEP ENTRY:", "NOTES / CHORDS ONLY"]); return; }
    if (recState !== "idle") { showWarning(["STOP RECORDING FIRST"]); return; }
    if (view !== "note") setView("note");
    if (loopMode) setLoopMode(false);
    entry = { t: sel, cursor: tracks[sel].start, ties: 0, pending: false, vel: 0 };
    entryShowCursor();
    showToast("STEP ENTRY");
}
function stopEntry(quiet = false) {
    entry = null;
    const pp = playingPage();
    pageFollow = pp < 0 || pp === page;
    if (!quiet) showToast("STEP ENTRY OFF");
    paintLeds(); needsDraw = true;
}
function entryShowCursor() {
    page = pageOf(entry.cursor);
    paintLeds(); needsDraw = true;
}
function entryStep() { return ENTRY_ADVANCES[entryAdv]; }
function entryWrite() {
    const tr = tracks[sel], c = entry.cursor, ties = entry.ties;
    const vel = entry.vel || velocity;
    entry.pending = false; entry.ties = 0; entry.vel = 0;
    const notes = [...new Set(chord.chord.map((n) => storedNote(tr, n, root, scale)))].sort((a, b) => a - b);   /* plays back as heard */
    if (!notes.length) return;
    const span = entryStep() * (ties + 1);
    gid++;                                               /* each entry: its own undo */
    history.checkpoint(sel, gid, tr);
    tr.steps[c] = [];                                    /* a fresh step: the entry velocity and length */
    setStep(sel, c, notes);
    tr.vel[c] = vel;                                     /* the pads' velocity */
    if (ties) tr.len[c] = entryLength(span, SPEEDS[tr.speed].pps);
    sendStep(sel, c);
    markDirty();
    entry.cursor = advance(c, span, tr.start, tr.length);
    entryShowCursor();
}
function entryArrow(dir) {
    if (dir > 0 && chord.heldCount > 0 && entry.pending) {   /* pads held: tie */
        entry.ties++;
        needsDraw = true;
        return;
    }
    const tr = tracks[sel];
    entry.cursor = advance(entry.cursor, dir * entryStep(), tr.start, tr.length);
    entryShowCursor();
}
function entryBackspace() {
    const tr = tracks[sel];
    entry.cursor = advance(entry.cursor, -entryStep(), tr.start, tr.length);
    gid++;
    clearStep(entry.cursor);
    entryShowCursor();
}

/* ---- Record (Move-style) ----
 * Stopped: Record counts in a bar (Workflow: Count-in), then recording
 * begins on the downbeat. Playing: Record punches in and out. Record during
 * the count-in cancels it. LED: off = not recording, flashing = counting
 * in, red = recording. Recording stays inside the loop as set. */
function onRecordButton() {
    const playing = !!(status && status.play);
    if (recState === "counting") {
        dsp("cin", [0]);                                 /* Internal: the DSP stops the count-in */
        if (src !== SRC_INTERNAL && playing) { injectPlay(127); injectPlay(0); }   /* Move: stop it too */
        setRec("idle");
        return;
    }
    if (playing) { setRec(recState === "rec" ? "idle" : "rec"); return; }
    if (!countIn) { startTransport(); setRec("rec"); return; }
    /* The count-in runs on the transport itself: Internal starts now, a bar
     * early; following Move, Move starts now and its first bar is the
     * count-in (on Move's own clock and tempo). */
    dsp("cin", [1]);
    if (src !== SRC_INTERNAL) startTransport();
    setRec("counting");
}
function startTransport() {
    if (src === SRC_INTERNAL) dsp("play", [1]);
    else { injectPlay(127); injectPlay(0); }
}
function setRec(state) {
    const was = recState;
    recState = state;
    if (was === "idle" && state !== "idle") startTake();
    if (was !== "idle" && state === "idle") endTake();
    if (state === "rec") showToast("RECORDING");
    paintLeds();
    needsDraw = true;
}

/* ---- CC knob lanes (motion.mjs): a touched CC knob plays over its lane ---- */
const motHeld = new Array(TRACKS).fill(0);   /* the DSP lanes held, per track */
function motionTick() {
    for (let t = 0; t < TRACKS; t++) {
        let mask = 0;
        if (t === sel && touched >= 0 && hold.held < 0) { const k = roleKey(roleOf(touched), touched); if (k) mask = 1 << motLane(k); }
        if (mask !== motHeld[t]) { dsp("mhold", [t, mask]); motHeld[t] = mask; }
    }
}

/* ---- Pass capture (Shift + Record, user 2026-12-05) ----
 * The selected track's last whole loop pass, as it was heard (the engine
 * logged what it sent: every transpose, FOLLOW / HARM, HUM, EVOL / SHIZ, the
 * LFO, the probability / condition rolls), becomes plain Notes steps, and its
 * CC knob moves the knobs' lanes. Nothing live is left on it: transpose and
 * the keyboard lock 0, EVOL / SHIZ / HUM 0, FOLLOW and the LFO off (the
 * song's keyboard / EVOL+ / SHIZ+ / HUM+ on: NoPerf, so they don't come in
 * twice). Swing / GROOVE stay (they're the song's, left out of the timing).
 * No whole pass yet: the next one, when it ends. One undo. */
let passWait = null;              /* { t, id }: waiting for the DSP's snapshot */
function onPassCapture() {
    const tr = tracks[sel];
    if (view !== "note" && view !== "session") return;
    if (tr.mode === MODE_DRUM) { showToast("PASS CAPTURE: NOT ON DRUM TRACKS"); return; }
    passWait = { t: sel, id: (status && status.psn) | 0, at: Date.now() };
    dsp("psnap", [sel]);
    showToast("CAPTURING PASS");
}
/* The status: the snapshot is ready (or still waiting for the pass to end). */
function passTick(s) {
    if (!passWait) return;
    if ((s.psn | 0) === passWait.id) {
        if (!s.play && Date.now() - passWait.at > 1000) { passWait = null; showToast("PLAY A WHOLE PASS FIRST"); }   /* (stopped: the DSP had time to answer) */
        return;
    }
    const want = passWait.t;
    passWait = null;
    const snap = readPass();
    if (!snap || snap.t !== want) return;
    if (!snap.ok) { showToast("PLAY A WHOLE PASS FIRST"); return; }
    applyPass(want, snap);
}
/* The snapshot, read in pieces (get_param "pass:<from>"). */
function readPass() {
    if (typeof host_module_get_param !== "function") return null;
    const notes = [], ccs = [];
    let head = null, from = 0;
    for (let guard = 0; guard < 64; guard++) {
        const r = parseStatus(host_module_get_param("pass:" + from));
        if (!r) return null;
        if (!head) head = r;
        else if (r.id !== head.id) return null;                 /* a new snapshot meanwhile */
        const items = String(r.d === undefined ? "" : r.d).split(".").filter(Boolean);
        items.forEach((it, j) => {
            const [a, b, c, d] = it.split("_").map(Number);
            if (from + j < r.n) notes.push({ u: a, len: b, note: c, vel: d });
            else ccs.push({ u: a, num: b, ch: c, val: d });
        });
        const k = r.k === undefined ? from + items.length : r.k;
        if (k >= r.n + r.c || k <= from) break;
        from = k;
    }
    return { t: head.t, ok: !!head.ok, pps: head.pps, notes, ccs };
}
function applyPass(t, snap) {
    const tr = tracks[t];
    const pps = snap.pps || SPEEDS[tr.speed].pps;
    const steps = passToSteps(snap.notes, pps, Math.min(tr.length, STEPS - tr.start));
    const lanes = passToCcLanes(snap.ccs, tr.cc, pps, Math.min(tr.length, STEPS - tr.start));
    if (!steps.size && !Object.keys(lanes).length) { showToast("NOTHING PLAYED IN THE PASS"); return; }
    gid++;
    const before = clonePattern(tr), keepBefore = { lfo: clonePattern(tr.lfo), noPerf: tr.noPerf, kb: kbLock[t] };
    const was = sel;
    sel = t;
    const m = tr.mode;
    if (m !== MODE_NOTES) setMode(MODE_NOTES);
    for (let i = 0; i < STEPS; i++) { tr.steps[i] = []; resetStepValues(tr, i); }   /* probability, conditions: as they fell */
    for (const [k, st] of steps) {
        const i = tr.start + k;
        tr.steps[i] = st.notes; tr.vel[i] = st.vel; tr.len[i] = st.len; tr.nud[i] = st.nud;
        if (st.rat > 1) tr.rat[i] = st.rat;
    }
    /* the mode it came from: emptied, its settings the defaults (as Capture) */
    const d = createTrack();
    if (m !== MODE_NOTES) tr.sets[groupOf(m)] = emptySet();
    if (m === MODE_ARP) { tr.arp = d.arp; if (tr.latch) { tr.latch = 0; dsp("latch", [t, 0]); } arpLive[t] = []; dsp("aclr", [t]); if (arpShift[t]) { arpShift[t] = 0; dsp("ash", [t, 0]); } }
    if (m === MODE_EUCLID) { tr.euc = d.euc; tr.eucNotes = d.eucNotes; }
    if (m === MODE_GEN) { tr.gen = d.gen; tr.genBase = d.genBase; }
    if (m === MODE_POLY) tr.poly = polyCleared();
    /* nothing live left on it */
    tr.trans = 0; tr.mutAmt = 0; tr.spice = 0; tr.hum = 0;
    if (tr.dir) { tr.dir = 0; dsp("dir", [t, 0]); }
    if (tr.follow) { tr.follow = 0; sendFollow(t); }
    if (tr.lfo.on) { tr.lfo.on = 0; sendLfo(t); }
    if (kbLock[t]) { kbLock[t] = 0; if (kbTrack !== t) dsp("ktr", [t, 0]); }
    if (!tr.noPerf && (gTrans || gEvol || gShiz || gHum)) { tr.noPerf = 1; dsp("nopf", [t, 1]); }
    dsp("hum", [t, humAmt(tr)]);
    tr.motion = lanes;
    sendMotionCc(t); sendMotion(t);
    applyMutation(t);
    usedChannels.add(t);
    resendAll(t);
    sel = was;
    markDirty();
    const after = clonePattern(tr), keepAfter = { lfo: clonePattern(tr.lfo), noPerf: tr.noPerf, kb: 0 };
    const back = (snapTr, k) => {
        restoreWhole(t, snapTr);
        const x = tracks[t];
        x.lfo = clonePattern(k.lfo); x.noPerf = k.noPerf; kbLock[t] = k.kb;
        sendLfo(t); dsp("nopf", [t, x.noPerf ? 1 : 0]); if (kbTrack !== t) dsp("ktr", [t, k.kb]);
        dsp("dir", [t, x.dir | 0]); sendFollow(t); dsp("hum", [t, humAmt(x)]); sendMotionCc(t);
    };
    history.custom(() => back(before, keepBefore), () => back(after, keepAfter));
    paintLeds(); needsDraw = true;
    showToast("PASS CAPTURED" + (keepBefore.noPerf !== tr.noPerf ? ", NOPERF ON" : ""));
}

/* Hold Record + Play: step entry (what Record's press started is undone). */
let recDown = false, recBefore = null, playSwallow = false;
function stopTransport() { if (src === SRC_INTERNAL) dsp("play", [0]); else { injectPlay(127); injectPlay(0); } }
function recPlayEntry() {
    if (recBefore && recState !== recBefore.state) {
        if (recState === "counting") onRecordButton();   /* cancels the count-in (following Move: Move stops too) */
        else { setRec(recBefore.state); if (!recBefore.playing) stopTransport(); }
    }
    recBefore = null;
    if (entry) stopEntry(); else startEntry();
}

function startTake() {
    take = { gid: ++gid };
    stepChord.clear(); drumHitGroup.clear();
    dsp("rec", [1]);
}
function endTake() {
    dsp("rec", [0]);
    take = null;
}

/* Recorded events from the DSP: write them into the steps. */
function readRecorded(rn) {
    if (recSeen < 0) { recSeen = rn; return; }
    if (rn <= recSeen || typeof host_module_get_param !== "function") return;
    const ev = parseStatus(host_module_get_param("rec"));
    if (!ev) return;
    if (rn - recSeen > 16) { showWarning(["TOO MANY NOTES", "AT ONCE"]); recSeen = rn - 16; }
    for (let k = recSeen; k < rn; k++) {
        const a = ev["a" + (k % 16)], b = ev["b" + (k % 16)];
        if (a === undefined || b === undefined) continue;
        const e = decodeRecEvent(a, b);
        writeRecorded(e.track, e.step, e.nudge, e.len32, e.note, e.vel, e.grow, e.chord);
    }
    recSeen = rn;
    dsp("rack", [rn]);                                   /* read: the DSP may send more (Capture's queue) */
}

/* ---- Capture (Move) ----
 * The DSP remembers the pads played on the selected track, recording or not.
 * Capture: playing = the last pass through the loop, where it was played;
 * stopped = the last phrase (after a bar's silence), from the loop's first
 * step at the current tempo, the loop growing to fit (up to 4 pages). One
 * undo. (Shift + Capture is Schwung's Skipback.) */
let capGid = 0, capUntil = 0, capSeenSeq = -1;
function onCaptureButton() {
    if (view !== "note") return;
    const m = tracks[sel].mode;
    if (performanceOn && (m === MODE_NOTES || m === MODE_CHORDS)) { bakeLive(sel); return; }
    if (m === MODE_ARP || m === MODE_EUCLID || m === MODE_GEN || m === MODE_POLY) { captureToNotes(); return; }
    if (performanceOn && m === MODE_DRUM && tracks[sel].spice) { bakeKitSpice(sel); return; }   /* Performance: SPICE written into the lanes */
    if (m === MODE_DRUM && tracks[sel].drum.lanes.some((l) => l.hits > 0)) { drumCapture(); return; }   /* else: what you played, as Notes */
    capGid = ++gid;
    stepChord.clear(); drumHitGroup.clear();
    capUntil = Date.now() + 3000;                        /* its notes arrive over the next reads: one undo */
    dsp("cap", []);
}
/* Performance + Capture (Notes / Chords): what you hear becomes the steps:
 * MUT, SPICE, the transpose and a locked keyboard key are written in and
 * turned off, so it sounds the same. One undo (the layers come back; a
 * keyboard lock doesn't). */
function bakeLive(t) {
    const tr = tracks[t];
    const key = t === kbTrack ? 0 : kbLock[t];           /* a key being held is only a moment: not written */
    if (!tr.trans && !tr.mutAmt && !tr.spice && !key) { showToast("NOTHING LIVE TO CAPTURE"); return; }
    const played = [];
    const h = heard(tr);
    for (let i = 0; i < STEPS; i++) {
        const p = playedStep(h, i, root, scale, tr.mut);
        const tn = transposed(tr, p.notes);
        played.push({ ...p, notes: key && tn.length ? transposeInScale(tn, root, scale, key) || tn : tn });   /* the key: scale steps, as the DSP */
    }
    gid++;
    history.checkpoint(t, gid, tr, true);                /* undo brings EVOL / SPICE / transpose back */
    for (let i = 0; i < STEPS; i++) {
        const p = played[i];
        tr.steps[i] = [...new Set(p.notes)].sort((x, y) => x - y);
        tr.vel[i] = p.vel; tr.len[i] = p.len; tr.nud[i] = p.nud; tr.cond[i] = p.cond;
        tr.prob[i] = p.prob; tr.rat[i] = p.rat; tr.rvel[i] = p.rvel;
    }
    tr.trans = 0; tr.mutAmt = 0; tr.spice = 0;
    applyMutation(t);
    if (key) { kbLock[t] = 0; if (kbTrack !== t) dsp("ktr", [t, 0]); }
    resendAll(t);
    markDirty();
    showToast("CAPTURED LIVE CHANGES");
}

/* Arp / Euclid / Gen + Capture: what the mode plays becomes the track's Notes
 * sequence (replacing it), the loop taking the length the mode was using
 * (Arp: its loop; Euclid: the voices' full cycle; Gen: its line; at most 4
 * pages), and the track switches to Notes. The mode it came from is cleared:
 * its own sequence emptied, its settings back to the defaults (user,
 * 2026-11-27). One undo brings back the whole track as it was (that mode,
 * its sequence and settings, the Notes before, EVOL / SPICE). */
function captureToNotes() {
    const tr = tracks[sel], m = tr.mode;
    /* the Notes sequence runs at the mode's own rate (Gen's, POLY's; Euclid: its fastest voice
     * with hits), so every note lands on a step (user 2026-12-12: a Gen at another rate came
     * out as two notes); the track's speed takes that rate */
    const eucRates = m === MODE_EUCLID ? tr.euc.v.filter((v) => v.hits > 0).map((v) => v.rate) : [];
    const rate = m === MODE_GEN ? tr.gen.rate : m === MODE_POLY ? tr.poly.rate
        : m === MODE_EUCLID && eucRates.length ? eucRates.reduce((a, b) => (SPEEDS[b].pps < SPEEDS[a].pps ? b : a)) : tr.speed;
    const pps = SPEEDS[rate].pps;
    /* the mode's whole cycle; if it doesn't fit from the loop start, start at
     * step 1 and take all 4 pages (user, 2026-11-28) */
    const cycle = m === MODE_EUCLID ? euclidCycle(tr.euc) : m === MODE_GEN ? genCycle(tr.gen)
        : m === MODE_POLY ? polyCycle(tr.poly) : tr.length * pps;
    const base = cycle > (STEPS - tr.start) * pps ? 0 : tr.start;
    const maxPulses = (STEPS - base) * pps;
    const pulses = Math.min(maxPulses, cycle);           /* the cycle, or all 4 pages */
    /* what you hear: EVOL / SPICE baked in (Gen's and GEARS' notes carry EVOL already) */
    const latched = m === MODE_ARP && tr.latch && arpLive[sel].length;   /* a latched arp: its notes over the loop */
    const ev = m === MODE_ARP ? arpEvents(tr, root, scale, (s) => { const p = playedStep(tr, s, root, scale, null); return { notes: inKey(tr, p.notes), vel: p.vel }; }, tr.mutAmt ? { amount: tr.mutAmt, seed: arpEvolSeed(tr), drift: tr.evolDrift | 0 } : null, tr.spice ? { amount: tr.spice, seed: (tr.spiceSeed | 0) & 0x7fffffff } : null)
        : m === MODE_EUCLID ? euclidEvents(tr.euc, (v) => voiceNotes(v, tr), pulses, tr.accent, tr.spice ? { amount: tr.spice, seed: tr.spiceSeed | 0, focus: tr.spiceEnd || 0, t: sel } : null)
        : m === MODE_POLY ? polyEvents(tr.poly, (s, k) => [polyNote(tr, s, k)], pulses)
        : genEvents(tr.gen, genLine(tr), pulses);
    if (latched) {                                       /* (and not its steps: ignored while latched) */
        const lv = arpLatchEvents(tr, arpLive[sel], arpLiveVel[sel], arpShift[sel], root, scale, tr.length * pps,
            tr.mutAmt ? { amount: tr.mutAmt, seed: arpEvolSeed(tr), drift: tr.evolDrift | 0 } : null, tr.spice ? { amount: tr.spice, seed: (tr.spiceSeed | 0) & 0x7fffffff } : null);
        if (tr.trans) for (const e of lv.events) e.notes = e.notes.map((n) => storedNote(tr, n, root, scale));   /* played as heard: Notes adds the transpose back */
        ev.events = lv.events;
    }
    /* the events' notes are as heard (keyed, EVOL / SPICE in); Notes plays them through the track's transpose, so take it back off */
    if (m !== MODE_ARP && tr.trans) for (const e of ev.events) e.notes = e.notes.map((n) => storedNote(tr, n, root, scale));
    const { steps, length } = eventsToSteps(ev, pps, STEPS - base);
    if (!steps.size) { showToast("NOTHING TO CAPTURE"); return; }
    gid++;
    const t = sel, before = clonePattern(tr);
    setMode(MODE_NOTES);
    if (tr.speed !== rate) { tr.speed = rate; dsp("spd", [t, pps]); }   /* the steps at the rate they were captured at */
    setLoop(base, length);
    for (let i = 0; i < STEPS; i++) { tr.steps[i] = []; resetStepValues(tr, i); }
    for (const [k, st] of steps) {
        const i = base + k;
        tr.steps[i] = st.notes; tr.vel[i] = st.vel; tr.len[i] = st.len; tr.nud[i] = st.nud;
        if (st.rat > 1) { tr.rat[i] = st.rat; tr.rvel[i] = st.rvel; }   /* SPICE's flams / rolls */
    }
    /* a new sequence plays as heard: EVOL / SPICE off (transpose is already taken back off) */
    tr.mutAmt = 0; tr.spice = 0;
    /* the mode captured from: emptied, its settings the defaults */
    const d = createTrack();
    tr.sets[groupOf(m)] = emptySet();
    if (m === MODE_ARP) { tr.arp = d.arp; if (tr.latch) { tr.latch = 0; dsp("latch", [t, 0]); } }
    if (m === MODE_EUCLID) { tr.euc = d.euc; tr.eucNotes = d.eucNotes; }
    if (m === MODE_GEN) { tr.gen = d.gen; tr.genBase = d.genBase; }
    if (m === MODE_POLY) tr.poly = polyCleared();
    applyMutation(sel);
    usedChannels.add(sel);
    resendAll(sel);
    markDirty();
    const after = clonePattern(tr);
    history.custom(() => restoreWhole(t, before), () => restoreWhole(t, after));
    showToast("CAPTURED TO NOTES");
}
/* Undo / redo of a Capture: the whole track back as it was (its own
 * things, output / mute / CC knobs / pads, stay as they are now). */
function restoreWhole(t, snap) {
    const tr = tracks[t];
    const next = keepTrack(clonePattern(snap), tr);
    for (const k of Object.keys(tr)) if (!(k in next)) delete tr[k];
    Object.assign(tr, next);
    const was = sel;
    sel = t;
    dsp("loop", [t, tr.start, tr.length]);
    dsp("latch", [t, tr.latch ? 1 : 0]);
    applyMutation(t);
    resendAll(t);
    sendArp(t); sendEuc(t); sendGen(t); sendPoly(t); sendDrum(t); sendLfo(t); sendMotion(t); moono.sendLocks(t);
    if (t === was) { updatePads(); page = Math.min(page, maxPage(tr)); }
    sel = was;
    markDirty(); paintLeds(); needsDraw = true;
}

function captureDone(seq, n) {
    if (capSeenSeq < 0) { capSeenSeq = seq; return; }
    if (seq === capSeenSeq) return;
    capSeenSeq = seq;
    showToast(n ? "CAPTURED " + n + (n === 1 ? " NOTE" : " NOTES") : "NOTHING TO CAPTURE");
}

/* Erase (Move): recording, hold Delete + pads: those pads' notes come off
 * each step the playhead reaches (one step ahead, so they don't sound first).
 * Part of the take's undo. */
const erasePads = new Set();
let eraseNext = null;     /* the next track position (in steps) to erase at */
function eraseAsPlayed(pul) {
    const tr = tracks[sel];
    const k = Math.floor(pul / SPEEDS[tr.speed].pps);
    if (k < 0) return;
    const from = eraseNext === null ? k : eraseNext;
    if (drumOn(tr)) {                                    /* Drum: the held drums' hits, each in its own lane */
        for (let p = from; p <= k + 1; p++) {
            const s = tr.start + dirIndex(tr.dir, p, tr.length);
            for (const i of erasePads) {
                const pl = padLane(i);
                if (!pl) continue;
                const set = laneSet(tr, pl.lane), l = tr.drum.lanes[pl.lane];
                if (!set.steps[s].length) continue;
                history.checkpoint(sel, take ? take.gid : ++gid, tr);
                set.steps[s] = []; resetStepValues(set, s, l.vel, l.len);
                dsp("dh", hitArgs(set, sel, pl.lane, s));
                if (l.acnt) dsp("dln", laneArgs(tr, sel, pl.lane));
                markDirty();
            }
        }
        eraseNext = k + 2;
        paintLeds();
        return;
    }
    const notes = new Set();
    for (const i of erasePads) {
        const ns = tr.mode === MODE_CHORDS ? (padChords[i] || []) : (padMap[i] >= 0 ? [padMap[i]] : []);
        for (const n of ns) notes.add(storedNote(tr, n, root, scale));
    }
    for (let p = from; p <= k + 1; p++) {
        const s = tr.start + dirIndex(tr.dir, p, tr.length);
        if (!tr.steps[s].some((n) => notes.has(n))) continue;
        history.checkpoint(sel, take ? take.gid : ++gid, tr);
        eraseNotes(tr, s, notes);
        sendStep(sel, s);
        markDirty();
    }
    eraseNext = k + 2;
}

/* Replace: the chord last written to each step (a chord's notes arrive as
 * they're released, in any order: only a different chord swaps the step).
 * Cleared on each take and each Capture. */
const stepChord = new Map();
const drumHitGroup = new Map();   /* Drum recording: "t:lane:step" -> the id of the hit written there */
function writeRecorded(t, s, nudge, len32, note, vel, grow = false, group = -1) {
    const tr = tracks[t];
    if (!tr || s < 0 || s >= STEPS) return;
    if (tr.mode === MODE_EUCLID || tr.mode === MODE_GEN || tr.mode === MODE_POLY) return;   /* generators: no steps to record into */
    if (tr.mode === MODE_DRUM) {                         /* Drum: each pad's hits go to its own lane */
        const k = laneOfNote(tr, note), l = tr.drum.lanes[k];
        if (!l || l.hits > 0) return;                    /* not a drum; a Euclidean lane plays its pattern */
        history.checkpoint(t, take ? take.gid : Date.now() < capUntil ? capGid : ++gid, tr);
        if (grow && s >= tr.start + tr.length && t === sel) setLoop(tr.start, Math.min(STEPS - tr.start, (pageOf(s) + 1) * PAGE - tr.start));
        const set = laneSet(tr, k), key = t + ":" + k + ":" + s;
        if (group >= 0 && set.steps[s].length && drumHitGroup.get(key) === group) {
            set.rat[s] = Math.min(RATCHET_MAX, set.rat[s] + 1);   /* a roll faster than a step: its hits stack as ratchets */
        } else {
            resetStepValues(set, s, vel, l.len);         /* a hit: as played (a second one on the step replaces it) */
            set.prob[s] = l.prob;
            set.steps[s] = [note];
            set.nud[s] = nudge;
            drumHitGroup.set(key, group);
        }
        dsp("dh", hitArgs(set, t, k, s));
        if (l.acnt) dsp("dln", laneArgs(tr, t, k));
        usedChannels.add(t);
        markDirty(); paintLeds(); needsDraw = true;
        return;
    }

    const n = storedNote(tr, note, root, scale);         /* plays back as heard */
    history.checkpoint(t, take ? take.gid : Date.now() < capUntil ? capGid : ++gid, tr);
    /* a stopped Capture is a new phrase: the loop grows to fit it (up to 4
     * pages); after the checkpoint, so Undo takes the growth back too */
    if (grow && s >= tr.start + tr.length && t === sel) setLoop(tr.start, Math.min(STEPS - tr.start, (pageOf(s) + 1) * PAGE - tr.start));
    const key = t + ":" + s;
    writeRecordedNote(tr, s, { note: n, vel, len32, nudge, chord: group }, recMode === 1, stepChord.get(key));
    stepChord.set(key, group);
    usedChannels.add(t);
    sendStep(t, s);
    markDirty();
}

function toggleFullVelocity() {
    fullVel = fullVel ? 0 : 1;
    dsp("fvel", [fullVel]);
    showToast(fullVel ? "FULL VELOCITY ON" : "FULL VELOCITY OFF");
    paintLeds();
}

/* Shift + Step 16 (Move): pull the track's notes onto the grid by the
 * Workflow Quantize amount (their nudge shrinks). One undo. */
function quantizeTrack() {
    const tr = tracks[sel];
    const off = filledSteps().filter((s) => tr.nud[s] !== 0);
    if (!off.length) { showToast("ALREADY ON THE GRID"); return; }
    history.checkpoint(sel, gid, tr);
    for (const s of off) { tr.nud[s] = Math.round(tr.nud[s] * (100 - quant) / 100); sendStep(sel, s); }
    showToast("QUANTIZED " + quant + "%");
}

/* Quit: the first click asks (full screen), a second jog click within 5 s
 * quits, anything else stays: a stray click can't stop the music. */
const QUIT_CONFIRM_MS = 5000;
let quitArmedUntil = 0;
function quitArmed() { return Date.now() < quitArmedUntil; }
function drawQuitConfirm() {
    useFont(FONT_BIG);
    const q = "QUIT SEQUE?";
    print(Math.max(0, Math.floor((128 - text_width(q)) / 2)), 8, q, 1);
    useFont(FONT_DEFAULT);
    const lines = ["Click the jog to quit", "Back to stay"];
    lines.forEach((l, k) => print(Math.floor((128 - text_width(l)) / 2), 36 + k * 12, l, 1));
}
/* Setup -> Reset project: every track (and its pattern slots) back to new,
 * after a whole-screen confirm like Quit. Setup / Workflow, key, scale and
 * tempo stay. Can't be undone. */
let resetArmedUntil = 0;
function resetArmed() { return Date.now() < resetArmedUntil; }
function drawResetConfirm() {
    useFont(FONT_BIG);
    const q = "RESET ALL?";
    print(Math.max(0, Math.floor((128 - text_width(q)) / 2)), 8, q, 1);
    useFont(FONT_DEFAULT);
    ["Every track and pattern", "Click the jog to reset", "Back to keep"].forEach((l, k) => print(Math.floor((128 - text_width(l)) / 2), 30 + k * 11, l, 1));
}
function resetProject() {
    if (!resetArmed()) { resetArmedUntil = Date.now() + QUIT_CONFIRM_MS; needsDraw = true; return; }
    resetArmedUntil = 0;
    menu.close();
    wipeTracks();
    markDirty();
    paintLeds(); needsDraw = true;
    showToast("NEW PROJECT", 1500);
}
/* Every track and pattern back to new, the DSP too (the settings stay). */
function wipeTracks() {
    perfRelease();
    if (entry) stopEntry(true);
    if (loopMode) setLoopMode(false);
    dsp("panic", []);
    clearKbLocks();
    const fresh = createTracks();
    pats = createPats(TRACKS);
    patQueued = null; patQueue.clear();
    tracks.forEach((tr, t) => {
        for (const k of Object.keys(tr)) delete tr[k];
        Object.assign(tr, fresh[t]);
        dsp("rout", [t, OUTPUTS[0].bits]);
        dsp("och", [t, t]);
        dsp("mute", [t, 0]);
        dsp("loop", [t, tr.start, tr.length]);
        dsp("spd", [t, SPEEDS[tr.speed].pps]);
        dsp("dir", [t, 0]);
        dsp("latch", [t, 0]);
        resendAll(t);
        sendArp(t); sendEuc(t); sendGen(t); sendPoly(t); sendDrum(t); sendLfo(t);   /* (a kit: off) */
    });
    history.clear();
    page = 0; pageFollow = true;
    updatePads();
}
function quitSeque() {
    if (!quitArmed()) { quitArmedUntil = Date.now() + QUIT_CONFIRM_MS; needsDraw = true; return; }
    quitArmedUntil = 0;
    menu.close();
    saveNow();
    holdBackVolume(false);
    if (typeof host_exit_module === "function") host_exit_module();   /* onUnload: note-offs, save */
}

/* Leave for Move with seque still playing. */
function goToMove() {
    perfRelease();
    menu.close();
    if (loopMode) setLoopMode(false);
    saveNow();
    holdBackVolume(false);
    if (typeof host_suspend_overtake === "function") host_suspend_overtake();
}

function onStep(i, on) {
    if (dfamOn() && !shift && !(muteHeld && on)) { dfam.step(sel, i, on, { del: deleteHeld, used: () => { deleteUsed = true; } }); paintLeds(); needsDraw = true; return; }   /* DFAM: the patch bay's destinations; Shift + step: seque's menus */
    if (evolTouched() || evoTaps.has(i)) {               /* EVOL touched: a tap locks / unlocks that step */
        if (on) {
            evoTaps.add(i); evoPadUsed = true;
            const tr = tracks[sel], s = page * PAGE + i;
            if (tr.steps[s].length) { tr.evo[s] = tr.evo[s] ? 0 : 100; applyMutation(sel); resendAll(sel); markDirty(); showToast("STEP " + (s + 1) + (tr.evo[s] ? " EVOLVES" : " LOCKED")); }
        } else evoTaps.delete(i);
        paintLeds(); needsDraw = true;
        return;
    }
    if (on) gid++;
    if (shift && hold.held < 0) { if (on) onShiftStep(i); return; }
    if (muteHeld) { if (on) toggleMute(i); return; }
    if (loopMode && copyHeld) { if (on && i >= LOOP_PAGE_FIRST) onCopyPage(i - LOOP_PAGE_FIRST); return; }   /* Loop mode: Copy + page copies / pastes a page */
    if (loopMode) { if (on && i >= LOOP_PAGE_FIRST) onLoopStep(i - LOOP_PAGE_FIRST); return; }
    if (tracks[sel].mode === MODE_POLY) { onPolyStep(i, on); return; }
    if (tracks[sel].mode === MODE_GEN) {              /* Gen: a tap mutes / unmutes that step of the line */
        const g = tracks[sel].gen, k = Math.min(page, viewMaxPage(tracks[sel])) * PAGE + i;
        if (on && k < g.steps) { g.mute = toggleMuted(g.mute, k); sendGen(sel); markDirty(); }
        paintLeds();
        return;
    }
    if (tracks[sel].mode === MODE_EUCLID) {           /* Euclid: a tap mutes / unmutes that hit of the voice shown */
        const v = tracks[sel].euc.v[eucVoice], k = Math.min(page, viewMaxPage(tracks[sel])) * PAGE + i;
        if (on && k < v.steps) { v.mute = toggleMuted(v.mute, k); sendEuc(sel); markDirty(); }
        paintLeds();
        return;
    }
    if (drumOn() && drumLane().hits > 0) {           /* Drum, a Euclidean lane: its steps are its pattern; hold a hit + VELO = its velocity */
        const k = Math.min(page, viewMaxPage(tracks[sel])) * PAGE + i;
        const say = () => showToast("EUCLID: HITS 0 TO EDIT STEPS", 1500);   /* a tap: there are no hand steps to edit */
        if (on) {
            if (eucHitAt(drumLane(), k) >= 0) { eucHitHeld = k; eucHitEdited = false; }
            else say();
        } else if (eucHitHeld === k) { eucHitHeld = -1; if (!eucHitEdited) say(); }
        paintLeds(); needsDraw = true;
        return;
    }
    i = page * PAGE + i;                             /* the step on the page shown */
    if (deleteHeld) { if (on) { deleteUsed = true; clearStep(i); } return; }
    if (copyHeld) { onCopyStep(i, on); return; }
    /* Hold a step, press a later step: the held step's length reaches it (Move; a filled one too,
     * so the note ties into its note). The second press is only that: its release does nothing. */
    if (on && hold.held >= 0 && hold.held !== i) {
        const tr = tracks[sel], h = hold.held, now = Date.now();
        const together = now - hold.pressAt < STEP_TOGETHER_MS && !(i > h && tr.steps[h].length && !tr.steps[i].length);
        /* pressed together with it (or with an empty step held): a tap of its own, toggled when let go (user 2026-12-05) */
        if (together || !tr.steps[h].length) { stepTaps.set(i, now); heldMore.add(i); }   /* (and held with it: pads / knobs set them all) */
        if (!together && tr.steps[h].length && i > h) {   /* (a filled step too: the note ties into it, user 2026-12-11) */
            history.checkpoint(sel, gid, tr);
            tr.len[h] = nearestLength(Math.min(128, (i - h + 1) * SPEEDS[tr.speed].pps / 3));
            sendStep(sel, h);
            hold.knobEdit();                             /* used: letting go won't toggle it */
            heldOverlay = 1;                             /* LENGTH on screen until the step is let go */
            showToast(tr.steps[i].length ? "TIED INTO STEP " + (i + 1) : "LENGTH TO STEP " + (i + 1));
        }
        else if (tr.steps[i].length) heldMore.add(i);    /* another filled step: edited with it */
        extendTarget = i;
        paintLeds(); needsDraw = true;
        return;
    }
    if (!on && stepTaps.has(i)) {                    /* a step pressed with another: toggled, unless the hold edited them */
        const at = stepTaps.get(i);
        stepTaps.delete(i); heldMore.delete(i);
        if (i === extendTarget) extendTarget = -1;
        if (!hold.used && Date.now() - at < LONG_HOLD_MS) {
            const tr = tracks[sel];
            const next = tr.steps[i].length ? [] : (drumOn() ? [laneNote(tr.drum.sel)] : chord.chord).slice(0, 8);
            if (next.length || tr.steps[i].length) { setStep(sel, i, next); if (next.length) growLoopFor(i); }
        }
        paintLeds(); needsDraw = true;
        return;
    }
    if (!on && heldMore.has(i)) { heldMore.delete(i); if (i === extendTarget) extendTarget = -1; paintLeds(); needsDraw = true; return; }
    if (!on && i === extendTarget) { extendTarget = -1; return; }
    if (on) {
        hold.press(i); tuneMoved = 0;
        rerouteIfNeeded();                               /* Performance: the note pads; playing: silent pads */
    } else {
        if (i === hold.held) heldMore.clear();           /* the first step let go: the hold ends */
        const next = hold.release(i, tracks[sel].steps[i], drumOn() ? [laneNote(tracks[sel].drum.sel)] : chord.chord);   /* Drum: a tap is a hit */
        if (next) { setStep(sel, i, next); if (next.length) growLoopFor(i); }
        if (heldOverlay >= 0) { heldOverlay = -1; needsDraw = true; }
        rerouteIfNeeded();
    }
    paintLeds();
    needsDraw = true;
}

function onPad(i, on, vel) {
    if (moveLayer && moveLayer.pads) {                  /* Move's editor has the pads (they play Move's kit): */
        const pl = on && view === "note" && drumOn() ? padLane(i) : null;
        if (pl) { selectDrum(pl.lane); paintLeds(); needsDraw = true; }   /* the drum, selected here too (silently): its lane on the steps */
        return;
    }
    padsHeld[i] = on ? 1 : 0;
    if (keysPadsOn() || (!on && keysAud[i])) { onKeysPad(i, on, vel); return; }
    if (dfamOn()) {                                      /* DFAM: steps, velocity by strike, the patch bay (rows 1-2: the DSP plays them) */
        dfam.pad(sel, i, on, vel, { mute: muteHeld, del: deleteHeld, copy: copyHeld, octave: tracks[sel].octave, touched, shift, used: () => { if (deleteHeld) deleteUsed = true; },
            playing: !!(status && status.play), play: (note, v, down) => dsp("aud", [sel, note, down ? (fullVel ? 127 : clamp(v | 0, 1, 127)) : 0, down ? 1 : 0]) });
        if (on) markDirty();
        paintLeds(); needsDraw = true;
        return;
    }
    if (view === "session") {
        if (i >= 16) {                                   /* the top two rows: a held track's Performance pads; else the song's keyboard and STUTTER */
            if (!on && sKeyHold.has(i)) onSessionKey(i, false);
            else if (!on && i === STUTTER_PAD && gStutOn) { gStutOn = false; sendStutter(); stutPct = -1; sendStutterLevel(100); }
            else if (sessionPerf() || (!on && perfPadActive(i))) onPerfPad(i, on);
            else if (on && sessionKeyOf(i) !== null) onSessionKey(i, true);
            else if (on && i === STUTTER_PAD) { stutPct = -1; sendStutterLevel(100); gStutOn = true; sendStutter(); }   /* (as captured until pressed) */
            paintLeds(); needsDraw = true;
            return;
        }
        if (!on && !sessionPerf()) { lfoPadHeld = -1; paintLeds(); needsDraw = true; }   /* the track's pad let go: back to Session */
        if (!on && sessionAud[i]) { dsp("aud", [sessionAud[i].t, sessionAud[i].note, 0, 0]); sessionAud[i] = null; }
        if (!on) { if (sessionClear && sessionClear.pad === i) { sessionClear = null; showToast("HOLD THE PAD TO CLEAR"); } return; }
        const t = sessionPadTrack(i);
        if (t < 0) return;
        if (!deleteHeld && !copyHeld && !muteHeld && !(status && status.play)) {   /* stopped: hear its sound (C3; a kit its first drum) while held */
            const tr = tracks[t], note = drumOn(tr) ? laneOut(tr, 0) : 60;   /* a kit: its first drum */
            sessionAud[i] = { t, note };
            dsp("aud", [t, note, fullVel ? 127 : clamp(vel | 0, 1, 127), 1]);
        }
        gid++;
        if (deleteHeld) {                                /* Session view: hold the pad to clear the whole track */
            deleteUsed = true;
            sessionClear = { t, pad: i, at: Date.now() };
            showToast("HOLD TO CLEAR T" + (t + 1), DELETE_HOLD_MS + 200);
        }
        else if (copyHeld) copyTrack(t);
        else if (muteHeld) toggleMute(t);
        else {
            selectTrack(t);
            if (sessionHeld) sessionPicked = true; else if (dfamTrack(tracks[t])) dfHold = { pad: i, t, at: Date.now() };
        }
        return;
    }
    /* Performance (no step held): the pads are the view's (patterns, beat
     * repeat, Fill, the transpose keyboard: coming); they play no notes. */
    if (performanceOn && (hold.held < 0 || (!on && perfPadActive(i)))) {
        onPerfPad(i, on);
        paintLeds(); needsDraw = true;
        return;
    }
    if (drumOn()) { onDrumPad(i, on); return; }       /* Drum: select a drum / mute it */
    if (tracks[sel].mode === MODE_CHORDS && i >= COLOUR_PAD0) {   /* Chords: the top row */
        if (i === LEAD_PAD) {                             /* LEAD: tap on (voice leading from the last chord) / off (root position) */
            if (on) { const cp = tracks[sel].cperf; cp.lead = !cp.lead; markDirty(); showToast(cp.lead ? "LEAD: SMOOTH VOICING" : "ROOT POSITION"); }
            updatePads();
            return;
        }
        const c = COLOURS[i - COLOUR_PAD0];               /* a chord type: while held */
        if (on) { colourHeld.add(c); showToast(c === "BORROW" ? "BORROW: AN OUTSIDE CHORD" : c); }
        else colourHeld.delete(c);
        updatePads();
        return;
    }
    /* Note view: the DSP sounds the pad; we track the chord and step edits.
     * Chords mode: a pad means its whole chord. */
    const chords = tracks[sel].mode === MODE_CHORDS;
    const notes = chords ? padChords[i] : (padMap[i] < 0 ? null : padMap[i]);
    if (notes === null || notes === undefined) { paintLeds(); return; }
    /* Recording, Delete held: the pad is an eraser (Move), not a note. */
    if (deleteHeld && recState === "rec") {
        deleteUsed = true;
        if (on) { erasePads.add(i); eraseNext = null; } else erasePads.delete(i);
        return;
    }
    /* Pads pressed while holding a step edit that step; they are not
     * "played", so they don't replace the notes a step tap enters. */
    if (on) {
        if (hold.held >= 0) {
            const next = hold.pad(hold.held, tracks[sel].steps[hold.held], notes);
            if (next) for (const h of heldSteps()) { setStep(sel, h, next); if (next.length) growLoopFor(h); }   /* every held step (Move) */
        } else {
            const trA = tracks[sel];
            if (trA.mode === MODE_ARP && typeof notes === "number") {
                if (shift && !padsHeld.some((v, k) => v && k !== i)) {   /* Arp, Shift + pad (nothing else held): add / remove that note; the DSP plays nothing */
                    /* the arp's notes and the ones a step takes (white) are one selection (user 2026-12-18); no arp notes yet: from those lit */
                    const a = arpLive[sel], from = a.length ? a : chord.chord;
                    const next = from.includes(notes) ? from.filter((x) => x !== notes) : [...from, notes].slice(0, 16);
                    for (const n of a.length ? [notes] : next) dsp("atog", [sel, n, fullVel ? 127 : clamp(vel | 0, 1, 127)]);
                    arpLive[sel] = next;
                    if (next.length) chord.set(next);
                    arpShiftPads.add(i);
                    paintLeds(); needsDraw = true;
                    return;
                }
                if (!padsHeld.some((v, k) => v && k !== i)) arpLive[sel] = [];   /* a new chord replaces the arp's notes */
                if (!arpLive[sel].includes(notes)) arpLive[sel].push(notes);
                arpLiveVel[sel] = fullVel ? 127 : clamp(vel | 0, 1, 127);
            }
            if (!padsHeld.some((v, k) => v && k !== i)) gid++;   /* a new chord: its own undo */
            chord.press(notes, i);
            if (entry) { entry.pending = true; entry.vel = Math.max(entry.vel, fullVel ? 127 : clamp(vel | 0, 1, 127)); }   /* step entry: written when every pad is let go */
            if (chords) {   /* its name; the next chords voice from this one */
                lastChordName = colourChord(padMap[i], root, scale, 0, chordColours()).name;
                if (padUpper[i]) { chordPrev[sel] = padUpper[i]; updatePads(); }
            }
            /* Euclid: what you play is what the hits play; Gen: where the line starts */
            const tr = tracks[sel];
            if (tr.mode === MODE_GEN && shift) {         /* Shift + pad: add that note to Gen's notes (again: take it out) */
                const cur = tr.gen.pool.length > 1 ? tr.gen.pool.slice() : [tr.genBase >= 0 ? tr.genBase : 48];
                const n = Math.min(...notes.length ? notes : [notes]);
                const next = cur.includes(n) ? cur.filter((x) => x !== n) : [...cur, n].sort((a, b) => a - b).slice(0, 8);
                if (next.length) {
                    tr.genBase = next[0];
                    tr.gen.pool = next.length > 1 ? next : [];
                    if (next.length > 1) tr.gen.range = next.length - 1;
                    sendGen(sel); markDirty();
                    showToast(next.length > 1 ? next.length + " NOTES" : noteName(next[0]) + " UP");
                }
            } else if (tr.mode === MODE_GEN) {           /* one pad: the lowest note; several: only those notes */
                tr.genBase = Math.min(...chord.chord);
                tr.gen.pool = chord.chord.length > 1 ? chord.chord.slice(0, 8) : [];
                if (tr.gen.pool.length > 1) tr.gen.range = tr.gen.pool.length - 1;   /* RNGE spans exactly the held notes */
                sendGen(sel);
                markDirty();
            }
            if (tr.mode === MODE_POLY && polyHeld >= 0) {   /* POLY: a held step takes the pad's note */
                tr.poly.notes[polyHeld >> 2][polyHeld & 3] = Math.min(...chord.chord);
                polyHeldUsed = true;
                sendPoly(sel); markDirty();
            }
            if (tr.mode === MODE_EUCLID && shift) {      /* Shift + pad: add that note to the current voice's notes (again: take it out); kept in the order added (PLAYED) */
                const v = tr.euc.v[eucVoice], n = Math.min(...(Array.isArray(notes) ? notes : [notes]));
                const next = v.notes.includes(n) ? v.notes.filter((x) => x !== n) : [...v.notes, n].slice(0, 8);
                if (next.length) {
                    v.notes = next; sendEuc(sel); markDirty();
                    showToast((eucVoice ? "B: " : "A: ") + (next.length > 1 ? next.length + " NOTES" : noteName(next[0])));
                }
            } else if (tr.mode === MODE_EUCLID) {        /* Euclid: the pad sets the current voice's note */
                tr.euc.v[eucVoice].notes = chord.chord.slice(0, 8);   /* pads held together: a chord */
                sendEuc(sel);
                markDirty();
            }
        }
    } else {
        if (arpShiftPads.delete(i)) { paintLeds(); return; }   /* a Shift + pad edit: nothing to let go */
        if (tracks[sel].mode === MODE_ARP && !tracks[sel].latch && typeof notes === "number") arpLive[sel] = arpLive[sel].filter((x) => x !== notes);
        chord.release(i);
        if (entry && entry.pending && chord.heldCount === 0) entryWrite();
    }
    paintLeds();
    needsDraw = true;
}

/* ---- lifecycle ---- */

/* Start from the current Move Set's key, scale and tempo when Move can say;
 * otherwise C Major at 120 BPM. */
function seedFromMove() {
    const mi = typeof host_get_move_info === "function" ? host_get_move_info() : null;
    if (!mi || !mi.valid) return;
    if (mi.rootNote >= 0 && mi.rootNote <= 11) root = mi.rootNote;
    const sc = findScale(mi.scale);
    if (sc >= 0) scale = sc;
    if (mi.tempo > 0) bpm10 = clamp(Math.round(mi.tempo * 10), 300, 3000);
}

/* Load the save file into this UI's state (the DSP is told in init). */
function loadSaved() {
    dfam.dropTemp();                                     /* (another project: nothing to put back) */
    let got = null;
    try { got = projects.load(settingsNow()); } catch (_e) { got = null; }
    if (!got) return false;
    adoptLoaded(got);
    return true;
}
/* A loaded project into this UI's state (not yet the DSP). */
function adoptLoaded(got) {
    ({ root, scale, src, bpm10, clockOut, swing, groove, grooveAmt, gTrans, gEvol, gShiz, gHum, gStut, gStutDrums, grooveMel, velocity, length, sel, fullVel, quant, metro, metroLevel, countIn, recMode, patQuant, linkSwitch, linkCopy, mutMode, chordSrc, repRates } = got.settings);
    mutMode = 0;                         /* Mutate mode (A-B, A-B-A-C) is gone (user 2026-12-04): every loop */
    if (got.settings.kbLock) got.settings.kbLock.forEach((v, t) => { kbLock[t] = v; });
    evoRuns.fill(null);                  /* each track's EVOL from its saved seed */
    const fix = (t) => {
        t.mut = null;                    /* worked out again from MUT once the key is known */
        /* Euclid's TUNE used to be an offset on top of the notes: fold it in */
        for (const v of t.euc.v) if (v.tune) { v.notes = transposeInScale(v.notes, root, scale, v.tune) || v.notes; v.tune = 0; }
        /* older saves: octave transpose kept apart; fold it into the one number */
        if (t.transOct) { t.trans = clamp(t.trans + t.transOct * SCALES[scale].steps.length, -TRANSPOSE_MAX, TRANSPOSE_MAX); }
        delete t.transOct;
        /* Track settings without a row any more (user 2026-12-04): their defaults */
        t.transMomentary = 0; t.accent = ACCENT_DEFAULT;
        if (t.lfo) t.lfo.retrig = 0;
        return t;
    };
    got.tracks.forEach((t, i) => Object.assign(tracks[i], fix(t)));
    if (got.pats) got.pats.forEach((p, i) => {
        pats[i].cur = p.cur;
        pats[i].slots = p.slots.map((x) => (x ? fix(x) : null));
    });
}

/* This UI's settings and tracks to the DSP (it holds defaults: just opened,
 * or wiped for another project). */
function sendEverything() {
    dsp("src", [src]);
    dsp("bpm", [bpm10]);
    dsp("clko", [clockOut]);
    sendGroove(); dsp("gtr", [gTrans]); gStutOn = false; sKeyHold.clear();
    dsp("fvel", [fullVel]);
    dsp("met", [metro, metroLevel]);
    dsp("mutm", [mutMode]);
    sendScale();
    tracks.forEach((tr, t) => {
        if (tr.output !== 0) dsp("rout", [t, OUTPUTS[tr.output].bits]);
        moono.giveSound(t);
        if (tr.midiCh !== t) dsp("och", [t, tr.midiCh]);
        if (tr.muted) dsp("mute", [t, 1]);
        if (tr.lfo.on) sendLfo(t);
        sendTrackState(t);
    });
    sendChordSrc();
}

/* ---- the browser page (Schwung's Tool tab, move.local:7700; web.mjs, src/web_ui.html) ----
 * It reaches seque through the DSP's mailbox: the snapshot it shows goes out as "web_state"
 * whenever it changes (and now and then anyway, in case a write was lost), its commands come
 * in from "web_in", a few a look. */
let webSent = "", webSentAt = 0, webDone = { seq: 0, ok: 1, text: "" }, webDev = "";
function webSnapshot() {
    const used = new Set(tracks.map((tr) => tr.device));
    return webState({ app: "seque", projects: projects.list(), cur: projects.current, pmax: PROJECTS_NEW_MAX, done: webDone,
        devs: myDevices.map((d) => ({ id: d.id, name: d.name, on: d.on || "usb", n: (d.params || []).length, used: used.has(d.id) ? 1 : 0 })),
        dmax: DEVICE_MAX, dev: myDevices.find((d) => d.id === webDev) || "" });   /* dev: the one the page opened, whole */
}
/* A device command -> "" done, else why not. */
function webDevice(c) {
    let r;
    switch (c.op) {
    case "devget": if (!myDevices.some((d) => d.id === c.id)) return "NO SUCH DEVICE"; webDev = c.id; return "";
    case "devput": r = libPut(myDevices, c.dev, { id: typeof c.id === "string" ? c.id : "", replace: !!c.replace }); break;
    case "devdel": r = libRemove(myDevices, c.id); break;
    case "devmove": r = libMove(myDevices, c.id, c.to); break;
    default: return null;
    }
    if (r.err) return r.err + (r.exists ? ": " + r.exists : "");
    if (!saveDevices(r.list)) return "COULDN'T WRITE DEVICES.JSON";
    if (r.id) webDev = r.id;
    showToast("DEVICES UPDATED", 1200);
    return "";
}
/* One command from the page -> what it says back (shown there): "" = done, else why not. */
function webProject(c) {
    const id = Number(c.id), has = projects.list().some((p) => p.id === id);
    switch (c.op) {
    case "open": if (!has) return "NO SUCH PROJECT"; openProject(id); return "";
    case "new":
        if (projects.full) return PROJECTS_NEW_MAX + " PROJECTS: DELETE ONE FIRST";
        newProject(typeof c.name === "string" ? c.name : ""); return "";
    case "dup":
        if (id !== projects.current) return "OPEN IT FIRST";
        if (projects.full) return PROJECTS_NEW_MAX + " PROJECTS: DELETE ONE FIRST";
        duplicateProject(); return "";
    case "rename":
        if (!has || typeof c.name !== "string") return "NO SUCH PROJECT";
        if (renaming && renaming.id === id) renaming = null;   /* being renamed on the Move too: the page's name wins */
        projects.rename(id, c.name); needsDraw = true; return "";
    case "delete":
        if (!has) return "NO SUCH PROJECT";
        if (id === projects.current) return "IT'S OPEN: OPEN ANOTHER FIRST";
        if (menu.open && menu.page && menu.page.id === "project") menu.back();   /* its page on the Move: gone */
        projects.remove(id); needsDraw = true; return "";
    case "move": if (!has || !Number.isInteger(c.to)) return "NO SUCH PROJECT"; projects.move(id, c.to); needsDraw = true; return "";
    }
    return "UNKNOWN: " + String(c.op).slice(0, 20);
}
function webDo(c) {
    const dev = webDevice(c), why = dev === null ? webProject(c) : dev;
    webDone = { seq: Number(c.seq) || 0, ok: why ? 0 : 1, text: why };
}
function webTick() {
    if (typeof host_module_get_param !== "function" || typeof host_module_set_param !== "function") return;
    for (let k = 0; k < 4; k++) {
        const c = webCommand(host_module_get_param("web_in"));
        if (!c) break;
        try { webDo(c); } catch (_e) { /* one bad command: the rest still run */ }
    }
    const st = webSnapshot(), now = Date.now();
    if (st !== webSent || now - webSentAt >= WEB_RESEND_MS) { host_module_set_param("web_state", st); webSent = st; webSentAt = now; }
}

/* ---- projects (Shift + Step 1) ---- */
function openProject(id) {
    if (id === projects.current) return;
    saveNow();
    let got = null;
    try { got = projects.open(id, settingsNow()); } catch (_e) { got = null; }
    wipeTracks();
    if (got) adoptLoaded(got);
    sendEverything();
    updatePads();
    dirty = !got;                         /* nothing saved in it yet: save the empty one */
    changedAt = Date.now();
    menu.close();
    paintLeds(); needsDraw = true;
    showToast(projects.name, 1500);
}
/* A new, empty project, open. From the Move: straight to naming it (a click: done); the page names it itself. */
function newProject(name) {
    if (projects.full) { showWarning([PROJECTS_NEW_MAX + " PROJECTS:", "DELETE ONE FIRST"]); return; }
    saveNow();
    projects.create(name || undefined);
    wipeTracks();
    markDirty();
    menu.close();
    paintLeds(); needsDraw = true;
    if (name === undefined) startRename(projects.current, projects.name);
    else showToast(projects.name, 1500);
}
function duplicateProject() {
    if (projects.full) { showWarning([PROJECTS_NEW_MAX + " PROJECTS:", "DELETE ONE FIRST"]); return; }
    saveNow();
    projects.duplicate();
    markDirty(); saveNow();
    menu.close();
    needsDraw = true;
    showToast("COPY: " + projects.name, 1500);
}

/* A track's pattern, to a DSP track in its starting state (just opened, or
 * blanked in the waiting bank): what isn't the default, then its steps. */
function sendTrackState(t) {
    const tr = tracks[t];
    if (anyMotion(tr)) { sendMotionCc(t); sendMotion(t); }   /* recorded motion (a bank starts without) */
    if (tr.output === OUT_MOONO) moono.queueLocks(t);   /* its per-step values (after its sound) */
    if (kbLock[t]) dsp("ktr", [t, kbLock[t]]);           /* a saved keyboard lock */
    if (drumType(tr)) sendHum(t);                        /* a DRUM-type track: its ROLE and HUM */
    if (tr.noPerf) dsp("nopf", [t, 1]);                   /* NoPerf: the Session leaves it alone */
    if (tr.follow || tr.harm || tr.fmode || tr.frange || tr.fphrase) sendFollow(t);
    if (tr.start !== 0 || tr.length !== PAGE) dsp("loop", [t, tr.start, tr.length]);
    if (tr.speed !== SPEED_DEFAULT) dsp("spd", [t, SPEEDS[tr.speed].pps]);
    if (tr.dir !== 0) dsp("dir", [t, tr.dir]);
    if (tr.mode === MODE_ARP) { sendArp(t); if (tr.latch) dsp("latch", [t, 1]); }
    if (tr.mode === MODE_EUCLID) sendEuc(t);
    if (tr.mode === MODE_GEN) sendGen(t);
    if (tr.mode === MODE_POLY) sendPoly(t);
    if (tr.mode === MODE_DRUM) { sendDrum(t); if (kitHasContent(tr)) usedChannels.add(t); return; }
    applyMutation(t);                                    /* MUT is a live layer: worked out again */
    for (let i = 0; i < STEPS; i++) sendStep(t, i);      /* empty ones are skipped (nothing sent yet) */
    if (tr.steps.some((n) => n.length)) usedChannels.add(t);
}

/* ---- pattern slots (Performance: the top pad row) ----
 * The playing slot IS the track (tracks[t]); the others wait in pats. A
 * switch sends the next patterns to the DSP's waiting bank, then asks it to
 * switch (at the loop end / bar / now: the DSP knows the exact pulse); the
 * status says when it did, and the UI's model follows. */
let pats = createPats(TRACKS);
const origin = new Array(TRACKS).fill(0);   /* the pulse each track's steps count from */
let patNextId = 1;
const patQueue = new Map();       /* id -> { slot, ts, next: {t: pattern}, sent: {t: steps sent}, restart } */
let patQueued = null;             /* the switch waiting in the DSP: { id, slot, ts } */
const ALL_TRACKS = Array.from({ length: TRACKS }, (_, t) => t);
/* Linked (Setup): every track that hasn't been unlinked in its Track settings,
 * and always the selected one. */
function patSwitchTracks() { return linkSwitch ? ALL_TRACKS.filter((t) => t === sel || tracks[t].linkSw) : [sel]; }
function patCopyTracks() { return linkCopy ? ALL_TRACKS.filter((t) => t === sel || tracks[t].linkCp) : [sel]; }

/* Send pattern `pat` into the DSP's waiting bank for track t; returns which
 * steps it sent (the DSP's view once it's swapped in). */
function sendToBank(t, pat) {
    const keep = tracks[t], keepSent = sentFilled[t];
    keepTrack(pat, keep);
    tracks[t] = pat; sentFilled[t] = new Uint8Array(STEPS);
    try { dsp("bclr", [t]); sendTrackState(t); return sentFilled[t]; }
    finally { tracks[t] = keep; sentFilled[t] = keepSent; }
}

function queueSwitch(ts, slot) {
    const playing = !!(status && status.play);
    const when = playing ? patQuant : 3;            /* stopped: now */
    const id = patNextId++;
    const q = { slot, ts, next: {}, sent: {}, restart: when <= 1 };
    let mask = 0;
    dsp("bank", [1]);
    for (const t of ts) {
        const p = pats[t];
        const pat = p.cur === slot ? tracks[t] : (p.slots[slot] || blankPattern(tracks[t]));
        q.next[t] = pat;
        q.sent[t] = sendToBank(t, pat);
        mask |= 1 << t;
    }
    dsp("bank", [0]);
    dsp("psw", [id, mask, when]);
    patQueue.set(id, q);
    patQueued = null;
    if (when === 3) applySwitch(id, -1);
    else { patQueued = { id, slot, ts }; showToast("NEXT: P" + (slot + 1)); }
    paintLeds(); needsDraw = true;
}

function cancelSwitch() {
    if (!patQueued) return;
    patQueue.delete(patQueued.id);
    patQueued = null;
    dsp("psw", [0, 0, 0]);
    showToast("SWITCH CANCELLED");
    paintLeds(); needsDraw = true;
}

/* The DSP switched (or, stopped, will at once): the model follows. */
function applySwitch(id, at) {
    const q = patQueue.get(id);
    for (const k of [...patQueue.keys()]) if (k <= id) patQueue.delete(k);
    if (patQueued && patQueued.id <= id) patQueued = null;
    if (!q) return;
    for (const t of q.ts) {
        const p = pats[t];
        if (p.cur !== q.slot) {
            p.slots[p.cur] = isEmptyPattern(tracks[t]) ? null : tracks[t];
            p.hist[p.cur] = history.takeTrack(t);
            const next = keepTrack(q.next[t], tracks[t]);
            p.slots[q.slot] = null;
            tracks[t] = next;
            p.cur = q.slot;
            history.putTrack(p.hist[q.slot]); p.hist[q.slot] = null;
            sentFilled[t] = q.sent[t];
        } else {
            /* the same pattern, restarted: what was edited since the tap, again */
            sendTrackState(t); resendAll(t);
        }
        if (q.restart && at >= 0) origin[t] = at;
    }
    afterPatternChange();
    showToast("PATTERN " + (q.slot + 1));
}

function afterPatternChange() {
    const tr = tracks[sel];
    page = Math.min(page, maxPage(tr));
    genLineCache = null;
    markDirty();
    routePads();
    paintLeds();
    needsDraw = true;
}

/* Put contents (one per track in ts, null = empty) into slot k. The playing
 * slot changes the track at once (its place in the loop kept). */
function setSlots(ts, k, contents) {
    const now = [];
    ts.forEach((t, i) => {
        const p = pats[t], c = contents[i];
        if (p.cur !== k) { p.slots[k] = c ? clonePattern(c) : null; p.hist[k] = null; return; }
        const next = keepTrack(c ? clonePattern(c) : blankPattern(tracks[t]), tracks[t]);
        history.takeTrack(t);                            /* its undo was for what's gone */
        now.push([t, next]);
    });
    if (now.length) {
        const waiting = patQueued;
        dsp("bank", [1]);
        let mask = 0;
        const sent = now.map(([t, next]) => { mask |= 1 << t; return sendToBank(t, next); });
        dsp("bank", [0]);
        dsp("psw", [patNextId++, mask, 3]);
        now.forEach(([t, next], i) => { tracks[t] = next; sentFilled[t] = sent[i]; });
        patQueued = null;
        if (waiting) { patQueue.delete(waiting.id); queueSwitch(waiting.ts, waiting.slot); }   /* its bank was rewritten */
    }
    afterPatternChange();
}

function onSlotPad(k) {
    if (deleteHeld) {
        deleteUsed = true;
        const ts = patCopyTracks();
        const before = ts.map((t) => clonePattern(slotContent(tracks, pats, t, k)));
        setSlots(ts, k, ts.map(() => null));
        history.custom(() => setSlots(ts, k, before), () => setSlots(ts, k, ts.map(() => null)));
        showToast("CLEARED P" + (k + 1));
        return;
    }
    if (copyHeld) {
        if (!clip || clip.kind !== "slot") { clip = { kind: "slot", k }; showToast("COPIED P" + (k + 1)); paintLeds(); return; }
        if (clip.k === k) return;
        const ts = patCopyTracks();
        const before = ts.map((t) => clonePattern(slotContent(tracks, pats, t, k)));
        const after = ts.map((t) => clonePattern(slotContent(tracks, pats, t, clip.k)));
        setSlots(ts, k, after);
        history.custom(() => setSlots(ts, k, before), () => setSlots(ts, k, after));
        showToast("PASTED P" + (clip.k + 1) + " > P" + (k + 1));
        return;
    }
    const ts = patSwitchTracks();
    if (ts.every((t) => pats[t].cur === k)) {
        if (patQueued) cancelSwitch(); else showToast("PATTERN " + (k + 1));
        return;
    }
    if (patQueued && patQueued.slot === k) return;
    /* An empty slot (user 2026-12-02: one stray tap made everything look gone): a second tap within 2 s */
    if (!slotUsed(tracks, pats, ts, k) && !(emptyTap && emptyTap.k === k && Date.now() - emptyTap.at < 2000)) {
        emptyTap = { k, at: Date.now() };
        showToast("P" + (k + 1) + " EMPTY: TAP AGAIN", 2000);
        return;
    }
    emptyTap = null;
    queueSwitch(ts, k);
}
let emptyTap = null;

/* "P3" in the top bar once a track uses more than its first slot. */
function patTag(t = sel) {
    const p = pats[t];
    if (p.cur === 0 && !p.slots.some(Boolean) && !patQueued) return "";
    return "P" + (p.cur + 1) + (patQueued ? ">" + (patQueued.slot + 1) : "");
}

globalThis.init = function () {
    loadGrooves();                       /* your grooves.json (made on a computer), and seque's own */
    loadDevices();                       /* your devices.json, before the projects (they name their devices) */
    /* the saved key / scale / tempo win; Move's Set only seeds a first start */
    if (!loadSaved()) { try { seedFromMove(); } catch (_e) { /* older Schwung: keep defaults */ } }
    dsp("ping", [1]);
    sentPadsTarget = padsTarget(); dsp("pads", [sentPadsTarget, 0]);
    dsp("src", [src]);
    dsp("bpm", [bpm10]);
    dsp("clko", [clockOut]);
    sendGroove(); dsp("gtr", [gTrans]); gStutOn = false; sKeyHold.clear();
    if (fullVel) dsp("fvel", [1]);
    dsp("met", [metro, metroLevel]);
    if (mutMode) dsp("mutm", [mutMode]);
    sendScale();
    /* The DSP starts empty on every open: send it the saved tracks. */
    tracks.forEach((tr, t) => {
        if (tr.output !== 0) dsp("rout", [t, OUTPUTS[tr.output].bits]);
        moono.giveSound(t);
        if (tr.midiCh !== t) dsp("och", [t, tr.midiCh]);
        if (tr.muted) dsp("mute", [t, 1]);
        if (tr.lfo.on) sendLfo(t);
        sendTrackState(t);
    });
    sendChordSrc();
    updatePads();
    readMoveClock(true); warnDoubleClock();
    dirty = false;                        /* nothing new to save yet */
    ownRgbLeds();
    /* Move repaints its own LEDs (track buttons in its colours) just after a
     * tool opens and can overwrite ours: repaint again, as after a resume. */
    const t0 = Date.now();
    repaintAt = RESUME_REPAINTS_MS.map((d) => t0 + d);
};

globalThis.tick = function () {
    tickCount++;
    flushOutbox();
    if (tickCount % WEB_EVERY === 0) webTick();          /* the browser page's mailbox */
    if (rollPress) { dsp("rlp", rollPress); rollPress = null; }   /* (the DSP's own copy first, as Moono's) */
    if (moonoPressure >= 0) { dsp("mpr", [sel, moonoPressure]); moonoPressure = -1; }   /* the latest only */
    ditchOldSequence();
    moono.tick();                                         /* after the outbox: a MOONO track's route exists before its sound */
    if (dfamOn() && dfam.tick(sel, touched)) { paintLeds(); needsDraw = true; }   /* DFAM: the step playing */
    moveLayerTick();
    dfHoldTick();
    /* Delete + a Session pad held: the whole track. (Delete held alone no longer clears: it was easy to
     * do by accident, holding Delete to reset a knob (user 2026-12-14); Delete + the mode button does.) */
    /* a EVOL / SPICE warning held by a knob that isn't held any more (its release went elsewhere): one flash, gone */
    if (warningKnob >= 0 && touched !== warningKnob) liveWarningReleased(warningKnob);
    if (ccPick && touched !== ccPick.knob) applyCcPick();   /* its knob let go (the release went elsewhere) */
    ccRecTick();
    if (sessionClear && deleteHeld && Date.now() - sessionClear.at >= DELETE_HOLD_MS) {
        const t = sessionClear.t;
        sessionClear = null;
        clearWholeTrack(t);
    }
    motionTick();
    speechTick();
    if (tickCount % STATUS_EVERY === 0) {
        readStatus();
        if (status) passTick(status);
        evoDriftTick(); macroTick();
        for (const t of shapeDirty) sendFollowShape(t);
        shapeDirty.clear();
        if (chordDirty && chordSrc >= 0) sendChordDegs();
        if (hold.held >= 0 || polyHeld >= 0) rerouteIfNeeded();   /* the transport started / stopped with a step held */
    }
    /* Mode buttons: re-sent twice a second, in case Move painted over them. */
    if (Date.now() - modeRefreshAt >= 500) { modeRefreshAt = Date.now(); leds.refreshButtons(MODE_BUTTON_CCS); }
    if (takeover()) { const b = sampleFlashOn(); if (b !== sampleFlashWas) { sampleFlashWas = b; sampleLed(); } } else sampleFlashWas = -1;
    if ((performanceOn && view === "note" && kbLock[sel]) || (view === "session" && gTrans)) {   /* a locked transpose's key flashes */
        const b = transFlashOn() ? 1 : 0;
        if (b !== transFlashWas) { transFlashWas = b; paintLeds(); }
    } else transFlashWas = -1;
    if (tracks[sel].muted) {                             /* its blink */
        const b = muteBlinkOn() ? 1 : 0;
        if (b !== muteBlinkWas) { muteBlinkWas = b; paintLeds(); }
    } else muteBlinkWas = -1;
    if (tracks[sel].mode === MODE_CHORDS && tracks[sel].cperf.lead && view === "note" && !performanceOn) {   /* Chords' LEAD pad pulses */
        const b = leadPulseOn() ? 1 : 0;
        if (b !== leadPulseWas) { leadPulseWas = b; paintLeds(); }
    } else leadPulseWas = -1;
    if (repaintAt.length && Date.now() >= repaintAt[0]) {
        repaintAt.shift();
        leds.invalidate();
        paintLeds();
    }
    const menuNow = menu.open && menu.page ? menu.page.id : "";
    if (menuNow !== iconMenuWas) { iconMenuWas = menuNow; rerouteIfNeeded(); paintLeds(); }
    leds.flush();
    if (tempoUntil && Date.now() >= tempoUntil) { tempoUntil = 0; needsDraw = true; if (moono.layer) moono.layer.drawnAt = 0; }
    if (overlayUntil && touched < 0 && Date.now() >= overlayUntil) { overlayUntil = 0; needsDraw = true; }

    if (notesScrolling() && Date.now() - lastDraw >= 250) needsDraw = true;   /* > 4 notes: the next 4 come round                   /* the Mutate strength grows while held */
    if (arrowHeld >= 0) {
        if (!arrowEditing()) arrowHeld = -1;               /* step or Sample let go: stop */
        else if (Date.now() >= arrowNextAt) { onArrow(arrowHeld); arrowNextAt += ARROW_EVERY_MS; }
    }
    if (hold.held >= 0 && !holdShownLong && Date.now() - hold.pressAt >= VALUES_AFTER_MS) { holdShownLong = true; needsDraw = true; }
    if (hold.held < 0) holdShownLong = false;
    if (view === "session" && flashUntil.some((u) => u && Date.now() >= u)) {
        for (let t = 0; t < TRACKS; t++) if (flashUntil[t] && Date.now() >= flashUntil[t]) flashUntil[t] = 0;
        paintLeds();
    }
    if (quitArmedUntil && !quitArmed()) { quitArmedUntil = 0; needsDraw = true; }
    if (resetArmedUntil && !resetArmed()) { resetArmedUntil = 0; needsDraw = true; }
    if (voiceFlashUntil && Date.now() >= voiceFlashUntil) { voiceFlashUntil = 0; needsDraw = true; }
    if (layerFlashUntil && Date.now() >= layerFlashUntil) { layerFlashUntil = 0; needsDraw = true; }
    if (notesChanged(tracks[sel]) && tickCount % 40 === 0) { paintLeds(); needsDraw = true; }
    else if (tracks[sel].mode === MODE_ARP && tracks[sel].latch && tickCount % 32 === 0) paintLeds();   /* the latch blink */   /* the mode button's pulse, the top bar's tags */
    if (patQueued && performanceOn && tickCount % 20 === 0) paintLeds();   /* a queued slot flashes */
    if (recState === "counting") {
        if (tickCount % 20 === 0) paintLeds();             /* the flashing Record LED */
    }
    if (entry) {
        if (!entryAllowed()) stopEntry();                /* Euclid / Gen / Performance: no steps to enter */
        else if (entry.t !== sel) { entry = { t: sel, cursor: tracks[sel].start, ties: 0, pending: false, vel: 0 }; entryShowCursor(); }
        else if (tickCount % 20 === 0) paintLeds();      /* the flashing cursor */
    }
    if (menu.open && menu.page && menu.page.id === "global" && Date.now() - moveClockAt >= 1000) { readMoveClock(); needsDraw = true; }
    if (toast && Date.now() >= toastUntil) { toast = null; needsDraw = true; paintLeds(); }
    if (loopMode && tickCount % 16 === 0) paintLeds();   /* the Loop button blinks; the first page of a two-page press flashes */
    else if (tickCount % 20 === 0 && view === "note" && tracks[sel].len.includes(LEN_INF)) paintLeds();   /* INF steps breathe */
    if (warning) {                                       /* blinking: redraw as it flips; gone when it's done */
        if (Date.now() >= warningUntil) warning = null;
        needsDraw = true;
    }
    if (needsDraw && Date.now() - lastDraw >= 40) draw();
    if (dirty && Date.now() - changedAt >= SAVE_AFTER_MS) saveNow();
};

globalThis.onResume = function () {
    perfRelease();                        /* pads let go while away never arrived */
    readMoveClock(true); warnDoubleClock();
    ownRgbLeds();
    leds.invalidate();
    paintLeds();
    const t = Date.now();
    repaintAt = RESUME_REPAINTS_MS.map((d) => t + d);
    needsDraw = true;
};

globalThis.onUnload = function () {
    stopMoveLayer();                                     /* give the surface back to seque before it goes */
    holdBackVolume(false);
    saveNow();
    /* Close every note even if the DSP is torn down before it drains:
     * its queue may be discarded on unload, so send directly as well. */
    dsp("panic", []);
    flushOutbox();
    if (typeof move_midi_external_send === "function") {
        for (const ch of usedChannels) {
            const offs = [];
            for (let n = 0; n < 128; n++) offs.push(0x08, 0x80 | tracks[ch].midiCh, n, 0);
            move_midi_external_send(offs);
        }
        for (let ch = 0; ch < 16; ch++) move_midi_external_send([0x0b, 0xB0 | ch, 123, 0]);
    }
    /* Tracks routed to Move's instruments: all notes off there too. */
    if (typeof move_midi_inject_to_move === "function") {
        tracks.forEach((tr, ch) => {
            if (OUTPUTS[tr.output].bits & 2) move_midi_inject_to_move([0x2b, 0xB0 | tr.midiCh, 123, 0]);
        });
    }
};

globalThis.onMidiMessageInternal = function (data) {
    if (!data || data.length < 3) return;
    const d1 = data[1] | 0, d2 = data[2] | 0;
    const type = (data[0] | 0) & 0xF0;
    const on = type === 0x90 && d2 > 0;

    if (renaming) { onRenameInput(type, d1, d2); return; }
    if (type === 0xB0 && d1 === CC_SAMPLE) {             /* (hold = momentary: onSampleRelease) */
        sampleHeld = d2 > 0;
        if (d2 === 0) { onSampleRelease(); return; }
        samplePressAt = Date.now(); sampleUsed = false; sampleOpened = false; sampleFrom = view;
    }
    if (type === 0xB0 && d1 >= CC_KNOB1 && d1 < CC_KNOB1 + 8) { sampleUsed = true; if (fxPress) fxPress.used = true; }
    if (moono.layer && moono.input(type, d1, d2)) return;   /* Moono's screen: its knobs, jog, arrows, Back */
    /* pad pressure (poly aftertouch): the Session STUTTER pad's level while held */
    if (type === 0xA0) {
        if (gStutOn && d1 === PAD_FIRST + STUTTER_PAD && view === "session") sendStutterLevel(stutterLevel(d2));
        else if (dfamOn()) { /* DFAM: no pressure */ }
        else if (d1 >= PAD_FIRST && d1 < PAD_FIRST + 32 && view === "note" && !performanceOn && tracks[sel].mode === MODE_DRUM && (padTool(d1 - PAD_FIRST) || {}).roll !== undefined) rollPress = [d1 - PAD_FIRST, d2];
        else if (d1 >= PAD_FIRST && d1 < PAD_FIRST + 32 && tracks[sel].output === OUT_MOONO) moonoPressure = d2;   /* to its Moono, next tick (the DSP's own copy first) */
        return;
    }

    /* Quit asked: the whole screen asks to confirm. Jog click quits; Back,
     * or any other press, stays. Turns and releases are ignored. */
    if (resetArmed()) {                                  /* the same, for Reset project */
        const press = (type === 0xB0 && d2 > 0) || on;
        if (type === 0xB0 && d1 === CC_JOG_CLICK && d2 > 0) { resetProject(); return; }
        if (press && d1 !== CC_JOG && d1 !== CC_SHIFT && !(type === 0x90 && d1 < 10)) { resetArmedUntil = 0; needsDraw = true; }
        if (type === 0xB0 && d1 === CC_SHIFT) shift = d2 > 0;
        return;
    }
    if (quitArmed()) {
        const press = (type === 0xB0 && d2 > 0) || on;
        if (type === 0xB0 && d1 === CC_JOG_CLICK && d2 > 0) { quitSeque(); return; }
        if (press && d1 !== CC_JOG && d1 !== CC_SHIFT && !(type === 0x90 && d1 < 10)) { quitArmedUntil = 0; needsDraw = true; }
        if (type === 0xB0 && d1 === CC_SHIFT) shift = d2 > 0;
        return;
    }

    /* Shift held: any other press makes it a modifier (so a Euclid Shift tap,
     * which toggles the voice, is only Shift on its own). */
    if (shift && ((type === 0xB0 && d2 > 0 && d1 !== CC_SHIFT) || on)) shiftUsed = true;

    /* Delete held: any other press makes it a modifier, so letting go of it
     * doesn't clear the track. */
    if (deleteHeld && ((type === 0xB0 && d2 > 0 && d1 !== CC_DELETE && d1 !== CC_SHIFT) || on)) deleteUsed = true;

    /* Any press other than the jog, Back, Shift or a knob closes a menu (and
     * still does its job). Shift + step / Shift + Note/Session open menus. */
    if (menu.open) {
        const pressNote = on && d1 >= 10;
        const pressCC = type === 0xB0 && d2 > 0 &&
            ![CC_JOG, CC_JOG_CLICK, CC_BACK, CC_SHIFT, CC_VOLUME].includes(d1) && !(d1 >= CC_KNOB1 && d1 < CC_KNOB1 + 8);
        const opensMenu = shift && ((on && d1 >= STEP_FIRST && d1 < STEP_FIRST + 16) || (type === 0xB0 && d1 === CC_SESSION));
        /* Track settings stay open while you pick another track (Note/Session
         * held + a pad, or Session view): they then show that track's */
        const pickingTrack = menu.page && (menu.page.id === "track" || menu.page.id === "lane") && ((type === 0xB0 && d1 === CC_SESSION)
            || (on && d1 >= PAD_FIRST && d1 < PAD_FIRST + 32 && (view === "session" || sessionHeld)));
        /* A drum's settings stay open while you play / pick drums: they then
         * show that drum's (Back closes them) */
        const pickingDrum = menu.page && menu.page.id === "lane" && view === "note" && on && d1 >= PAD_FIRST && d1 < PAD_FIRST + 32;
        const pickingKey = keysPadsOn() && on && d1 >= PAD_FIRST && d1 < PAD_FIRST + 32;   /* Keys & Scales: a pad = the key; stays open */
        if ((pressNote || pressCC) && !opensMenu && !pickingTrack && !pickingDrum && !pickingKey) { menu.close(); needsDraw = true; }
    }

    if (type === 0x90 || type === 0x80) {
        if (d1 <= 7) {
            if (on) gid++;                                  /* a knob gesture is one undo */
            if (on && deleteHeld) { deleteUsed = true; if (dfamOn()) { dfam.erase(sel, d1, shift); markDirty(); needsDraw = true; paintLeds(); } else resetKnob(d1); }   /* DFAM: its own */
            /* Momentary transpose: remember on touch, snap back on release; with
             * Shift still held (octaves), it holds until Shift is let go. */
            if (roleOf(d1) === "trans") {
                if (on) { if (transTouchStart === null) transTouchStart = tracks[sel].trans; transHeldByShift = false; }
                else if (transTouchStart !== null) {
                    if (shift && tracks[sel].transMomentary) transHeldByShift = true;
                    else snapTransposeBack();
                }
            }
            if (on) { touched = d1; tuneMoved = 0; if (!deleteHeld) liveWarning(roleOf(d1)); }
            else if (touched === d1) { touched = -1; overlayUntil = 0; liveWarningReleased(d1); if (ccPick && ccPick.knob === d1) applyCcPick(); ccRecEnd(); }   /* let go: main screen at once (a chosen parameter now) */
            if (!on) detents.reset(d1);
            if (d1 === 6) paintLeds();                   /* EVOL: the step buttons show the locks while touched */
            needsDraw = true;
            return;
        }
        if (d1 < 10) return;
        if (d1 >= STEP_FIRST && d1 < STEP_FIRST + 16) { onStep(d1 - STEP_FIRST, on); return; }
        if (d1 >= PAD_FIRST && d1 < PAD_FIRST + 32) { onPad(d1 - PAD_FIRST, on, d2); return; }
        return;
    }

    if (type === 0xB0) {
        if (d1 === CC_SHIFT) {
            /* Shift tapped twice on its own: CC mode (any view) */
            if (d2 > 0) {
                shiftUsed = false;
                /* Performance: a keyboard key held, then Shift = lock that transpose */
                if (performanceOn && view === "note" && keyHold.current !== null) {
                    const v = kbHeld();
                    if (v !== kbLock[sel]) setKbLock(sel, v);
                    shiftUsed = true;
                }
            }
            else if (transHeldByShift) snapTransposeBack();   /* momentary transpose held by Shift */
            shift = d2 > 0; holdBackVolume(shift); needsDraw = true;
            if (view === "note" && tracks[sel].mode === MODE_ARP) rerouteIfNeeded();   /* Arp: Shift + pad edits the arp's notes */
            paintLeds();
            /* Move paints the step buttons itself when Shift goes down or up:
             * send ours again, now and a little later. */
            const t0 = Date.now();
            repaintAt = [30, 120, 300].map((d) => t0 + d);
            return;
        }
        if (d1 === CC_VOLUME) { if (shift) onTempoKnob(decodeDelta(d2)); return; }
        if (d1 === CC_MUTE) { muteHeld = d2 > 0; rerouteIfNeeded(); paintLeds(); return; }
        if (d1 === CC_DELETE) {
            if (d2 > 0) {
                if (shift) { dsp("panic", []); arpLive.forEach((a, t) => { arpLive[t] = []; }); clearKbLocks(); repHeld = []; repTrack = -1; fillOn = false; showToast("ALL NOTES OFF"); return; }   /* Shift + Delete: panic */
                deleteHeld = true; deleteUsed = false; deletePressAt = Date.now(); gid++;
                if (performanceOn && view === "note" && !shift) startDry();   /* Performance: held = DRY */
                if (recState === "rec") dsp("rec", [0]);      /* erasing: pads aren't recorded */
            } else {
                /* Delete tapped on its own: step entry backs up; otherwise it takes a
                 * hold to clear (the tick does it), so a tap only says so */
                if (deleteHeld && !deleteUsed) {
                    if (entry && view === "note") entryBackspace();
                    else if (dryTrack < 0) showToast(view === "session" ? "DELETE + HOLD A PAD: CLEAR TRACK" : "DELETE + MODE: CLEAR", 1200);
                }
                sessionClear = null;
                deleteHeld = false;
                stopDry();
                erasePads.clear(); eraseNext = null;
                if (recState === "rec") dsp("rec", [1]);
            }
            paintLeds();
            return;
        }
        if (d1 >= CC_KNOB1 && d1 < CC_KNOB1 + 8) { onKnob(d1 - CC_KNOB1, decodeDelta(d2)); return; }
        if (d1 === CC_JOG) {
            const dj = decodeDelta(d2);
            if (dfamOn() && !menu.open) { dfam.jog(sel, dj, shift); if (shift) shiftUsed = true; markDirty(); paintLeds(); needsDraw = true; return; }   /* DFAM: a cable, the presets, the panel's page */
            if (perfView() && lfoPadHeld === LFO_DEST_PAD && LFO_DESTS[tracks[sel].lfo.dest] === "CC") {   /* the destination pad held: the CC, from the device's list */
                const l = tracks[sel].lfo, base = lfoCcPick || { cc: l.cc, ch: l.ccch === undefined ? -1 : l.ccch };
                const x = stepParam(tracks[sel].device, base.cc, base.ch, dj * (shift ? 10 : 1));
                lfoPadUsed = true; lfoShowUntil = Date.now() + LFO_SHOW_MS; needsDraw = true;
                lfoCcPick = { cc: x.cc, ch: x.ch };          /* set when pad 6 is let go */
                return;
            }
            if (touched >= 0 && !menu.open && roleOf(touched) === "cc") {   /* a CC knob held + jog: another parameter */
                const tr = tracks[sel], slot = tr.cc[touched];
                const base = ccPick && ccPick.knob === touched ? ccPick : { cc: slot.num, ch: slot.ch };
                const x = stepParam(tr.device, base.cc, base.ch, dj * (shift ? 10 : 1));
                ccPick = { knob: touched, cc: x.cc, ch: x.ch };   /* set when the knob is let go */
                overlayUntil = Date.now() + OVERLAY_LINGER_MS; needsDraw = true; paintLeds();
                return;
            }
            if (performanceOn && view === "note" && !menu.open && !loopMode && hold.held < 0) {   /* Performance: the mod wheel */
                const tr = tracks[sel], v = clamp(tr.modWheel + dj * (shift ? 8 : 1), 0, 127);
                if (v !== tr.modWheel) { tr.modWheel = v; dsp("cc", [sel, 1, v]); markDirty(); }
                overlayKnob = MOD_OVERLAY; overlayUntil = Date.now() + OVERLAY_LINGER_MS; needsDraw = true;
                return;
            }
            if (loopMode && !menu.open) {
                loopUsed = true;
                const tr = tracks[sel], o = cycleOwner(tr);
                if (o) setCycleSteps(sel, loopEdit.jog({ start: 0, len: o.steps }, dj, shift).len);   /* Euclid / Gen: their steps */
                else { const next = loopEdit.jog({ start: tr.start, len: tr.length }, dj, shift); setLoop(next.start, next.len); }   /* Shift: a step at a time */
            } else if (!menu.open && view === "note" && hold.held >= 0 && tracks[sel].steps[hold.held].length) {
                /* Hold a step + jog: its length, as on Move (one length value per detent). */
                editHeldStep(hold.held, 1, dj);
                heldOverlay = 1;                          /* LENGTH stays up until the step is let go */
            } else {
                menu.jog(dj);
            }
            needsDraw = true;
            return;
        }
        if (d1 === CC_LOOP) { onLoopButton(d2 > 0); return; }
        /* Move's own screen and knobs for the track's Move track (user,
         * 2026-11-30): Sample, from any page; Sample again = back to
         * where you were. In Performance, Sample alone does nothing. */
        if (d1 === CC_SAMPLE && moveLayer) { if (d2 > 0) stopMoveLayer(); return; }
        /* Sample (user 2026-12-11): a MOVE track, Move's own editor for it; a MOONO track, Moono's
         * interface (neither has CC knobs); a USB track, CC mode on / off. Shift + Sample: nothing. */
        /* Session view, a MOVE / MOONO track selected (user 2026-12-14; it did nothing): Sample = to that
         * track, on its device (Move's editor, Moono). A USB track: its CC knobs, in place (below). */
        if (d1 === CC_SAMPLE && dfamTrack(tracks[sel])) {   /* DFAM: its panel (VCO, VCF/ENV); Shift + Sample: nothing */
            if (d2 > 0 && !menu.open && !shift) {
                if (view === "session") { setView("note"); routePads(); dfam.openPanel(true); }
                else if (hold.held < 0) dfam.openPanel(!dfam.ui.panel);
                sampleOpened = dfam.ui.panel;
                paintLeds(); needsDraw = true;
            }
            return;
        }
        if (d1 === CC_SAMPLE && view === "session" && !shift && (tracks[sel].output === 1 || tracks[sel].output === OUT_MOONO)) {
            if (d2 > 0 && !menu.open) {
                setView("note"); routePads();
                if (tracks[sel].output === 1) startMoveLayer(); else moono.start(sel);
                sampleOpened = !!(moveLayer || moono.layer);
                paintLeds(); needsDraw = true;
            }
            return;
        }
        if (d1 === CC_SAMPLE && (tracks[sel].output === 1 || tracks[sel].output === OUT_MOONO)) {
            if (d2 > 0 && !menu.open && view === "note" && hold.held < 0) {
                if (shift) shiftUsed = true;
                if (tracks[sel].output === 1) startMoveLayer(); else moono.start(sel);
                sampleOpened = !!(moveLayer || moono.layer);
            }
            return;
        }
        if (d1 === CC_SAMPLE && shift) return;
        if (d1 === CC_SAMPLE && !shift) {                 /* Sample on a USB track (user 2026-12-05): the CC knobs on / off, any page */
            if (d2 > 0 && !menu.open) { ccAll = !ccAll; sampleOpened = ccAll; layerFlashUntil = Date.now() + VOICE_FLASH_MS; paintLeds(); needsDraw = true; }
            return;
        }
        if (d1 === CC_COPY) {
            copyHeld = d2 > 0;
            if (!copyHeld) { clip = null; copySrcHeld = -1; dfam.copyUp(); }
            /* Copy held = ALL (user 2026-12-05, was Sample): knobs / arrows edit every filled step */
            allHeld = copyHeld;
            if (!allHeld && hold.held < 0) heldOverlay = -1;
            if (allHeld) gid++;                           /* one hold = one undo */
            detents.reset(-1);
            paintLeds(); needsDraw = true;
            return;
        }
        if (d1 === CC_SESSION && d2 === 0) {
            /* Held (or used to pick a track) rather than tapped: back to Note view. */
            if (sessionHeld && sessionOpened && view === "session" &&
                (sessionPicked || Date.now() - sessionPressAt >= SESSION_HOLD_MS)) setView("note");
            sessionHeld = false;
            return;
        }
        if (d1 === CC_PLAY && d2 === 0) { if (playSwallow) { playSwallow = false; return; } onPlayButton(false); return; }
        if (d1 === CC_REC && d2 === 0) { recDown = false; return; }
        if ((d1 === CC_UP || d1 === CC_DOWN || d1 === CC_LEFT || d1 === CC_RIGHT) && d2 === 0) {
            if (arrowHeld === d1) arrowHeld = -1;
            return;
        }
        if (d2 === 0 && d1 === CC_CAPTURE && dfCapHeld >= 0) {
            const t = dfCapHeld, was = dfam.isTemp(t); dfCapHeld = -1;
            if (was && !dfam.temp(t, false)) { showToast("BACK AS IT WAS"); markDirty(); }
            paintLeds(); needsDraw = true; return;
        }
        if (d2 === 0 && fxPress && d1 === MODE_BUTTON_CCS[FX_BUTTON]) { onFxRelease(); return; }
        if (d2 === 0 && dfModeHeld >= 0 && d1 === MODE_BUTTON_CCS[dfModeHeld]) {
            dfam.mode(dfModeHeld, false); dfModeHeld = -1; paintLeds(); needsDraw = true; return;
        }
        if (d2 === 0) return;                                   /* presses only below */
        if (d1 === CC_JOG_CLICK && dfamOn() && !menu.open) {   /* DFAM: the presets; click again loads */
            if (shift) shiftUsed = true;
            if (dfam.click(sel, shift)) { markDirty(); showToast("PRESET LOADED"); }
            paintLeds(); needsDraw = true; return;
        }
        if (d1 === CC_JOG_CLICK) {
            if (performanceOn && view === "note" && !menu.open && hold.held < 0) {   /* mod wheel back to 0 */
                tracks[sel].modWheel = 0; dsp("cc", [sel, 1, 0]); markDirty();
                overlayKnob = MOD_OVERLAY; overlayUntil = Date.now() + OVERLAY_LINGER_MS; needsDraw = true;
                return;
            }
            if (view === "note" && !menu.open && hold.held < 0 && !moveLayer && tracks[sel].output === OUT_MOONO) {   /* a MOONO track: its presets, as Dromo's */
                if (shift) shiftUsed = true;
                moono.presets(sel); paintLeds(); needsDraw = true; return;
            }
            menu.click(); needsDraw = true; return;
        }
        if (d1 === CC_BACK) {
            if (dfamOn() && !menu.open && dfam.back()) { needsDraw = true; return; }   /* DFAM: out of the presets */
            if (menu.back()) needsDraw = true;
            else if (loopMode) setLoopMode(false);
            else if (entry) stopEntry();
            else showToast("SHIFT+STEP 13 FOR MOVE");   /* Back never leaves seque */
            return;
        }
        if (d1 === CC_SESSION) {
            if (shift) { openMenu("track"); return; }
            sessionHeld = true; sessionPressAt = Date.now(); sessionPicked = false;
            sessionOpened = view === "note";
            setView(view === "note" ? "session" : "note");
            return;
        }
        if (d1 === CC_UP || d1 === CC_DOWN || d1 === CC_LEFT || d1 === CC_RIGHT) {
            onArrow(d1);
            if (arrowEditing()) { arrowHeld = d1; arrowNextAt = Date.now() + ARROW_DELAY_MS; }
            return;
        }
        if (MODE_BUTTON_CCS.includes(d1)) {
            if (deleteHeld) { deleteUsed = true; deleteModeButton(MODE_BUTTON_CCS.indexOf(d1)); }
            else if (muteHeld) toggleMute(sel);
            else if (view === "note" && dfamTrack(tracks[sel])) {   /* DFAM: 1 PITCH, 2 VELOCITY (held: momentary), 3 FX, 4 SETUP */
                const b = MODE_BUTTON_CCS.indexOf(d1);
                if (moono.layer) moono.stop();
                dfam.mode(b, true); dfModeHeld = b;
                if (performanceOn) togglePerformance(false);
                paintLeds(); needsDraw = true;
            }
            else if (d1 === MODE_BUTTON_CCS[FX_BUTTON]) onFxButton();   /* a synth's FX, from Session view too */
            else if (view === "session") {                /* Session view: to the track, on the page of the button pressed (never a mode change) */
                const perf = MODE_BUTTON_CCS.indexOf(d1) === MODE_PERFORMANCE;
                if (perf !== performanceOn) { if (!perf) perfRelease(); performanceOn = perf; }
                setView("note"); routePads(); paintLeds(); needsDraw = true;
            }
            else onModeButton(MODE_BUTTON_CCS.indexOf(d1));
            return;
        }
        if (d1 === CC_UNDO) { undoRedo(shift); return; }
        if (d1 === CC_PLAY) {
            if (shift && dfamOn()) {                         /* DFAM: Shift + Play = this track stopped and silent, or running */
                shiftUsed = true; playSwallow = true; dfam.run(sel);
                showToast(dfam.state(sel).running ? "DROMO: RUN" : "DROMO: STOP"); paintLeds(); return;
            }
            if (recDown && !shift) { playSwallow = true; recPlayEntry(); return; }   /* hold Record + Play: step entry */
            onPlayButton(true); return;
        }
        if (d1 === CC_REC) {
            recDown = true; recBefore = null;
            if (shift) { onPassCapture(); return; }      /* Shift + Record: capture the last pass heard */
            if (entry) { stopEntry(); return; }          /* Record in step entry: just leaves it */
            recBefore = { state: recState, playing: !!(status && status.play) };
            onRecordButton();
            return;
        }
        if (d1 === CC_CAPTURE && dfamOn() && !shift) {           /* DFAM: TEMP (user 2026-12-18): the sound kept; again, or let go of a hold: put back */
            dfCapHeld = sel;
            showToast(dfam.temp(sel, true) ? "TEMP: CAPTURE AGAIN = BACK" : "BACK AS IT WAS");
            markDirty(); paintLeds(); needsDraw = true; return;
        }
        if (d1 === CC_CAPTURE) { onCaptureButton(); return; }
    }
};

globalThis.onMidiMessageExternal = function (_data) {
    /* Incoming external MIDI is ignored for now. When recording from external
     * input arrives, notes on seque's own output channels stay ignored by
     * default, so a MIDI loop cannot feed back. */
};
