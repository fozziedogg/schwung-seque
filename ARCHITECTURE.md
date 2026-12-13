# How seque works

How seque is built. Gestures: `CONTROLS.md`.

seque is a Schwung **overtake tool** for Ableton Move: a 16-track polyphonic MIDI step sequencer for external gear (USB-A) and Move's own instruments.

## Two halves

| | `src/ui.js` + `src/lib/*.mjs` (QuickJS) | `src/dsp/*.c` → `dsp.so` (native) |
|---|---|---|
| Runs | Schwung's UI tick, ~160 Hz | every audio block (~2.9 ms), Move's SPI audio thread |
| Owns | the model (tracks, steps, settings), undo, saving, menus, screen, LEDs, knobs | timing: the clock, firing steps, gates, pads played live, arp, click, recording timestamps |
| Rules | pure logic in `src/lib/`, unit-tested in Node | no malloc, file I/O, locks or logging after create; everything preallocated |

The UI is the source of truth: every edit is sent to the DSP as a command, and the DSP plays what it was told. When seque opens, the DSP starts empty and the UI sends the saved tracks.

## UI → DSP: commands

`src/lib/protocol.mjs` ↔ `src/dsp/protocol.c`. Commands (`op int int …`) are batched into `seq|cmd;cmd;…` (≤ 200 chars) and written to the `cmd` param. The DSP applies a batch only if `seq` is the next one, so resends can't reorder or double-apply; the UI resends until the status shows the ack.

Main commands: `stp` (one step: values, arp overrides, notes), `loop`, `spd`, `dir`, `mute`, `rout`, `pads`/`pmap`/`pchd`/`pstr` (live pads), `src`/`bpm`/`play`/`clko`/`swg`, `arp`/`latch`/`scl`, `fvel`, `met`/`cin` (click, count-in), `rec`/`rack`/`cap` (recording, Capture), `bank`/`bclr`/`psw` (pattern slots: the next patterns go into a second bank of tracks, then switch at a pulse the DSP works out; status `psi`/`psp` says when), `panic`. The DSP counts commands it drops (unknown name or wrong count) as `unk` in the status; `tests/c/test_plugin.c` replays every command the UI tests send and requires `unk=0`.

## DSP → UI: status and events

- **`status`** (read ~25×/s): numbers only, `k=v,…`: ack, transport (`play`, `pul` = pulses since start), tempo, the tracks that just played (`trig`), notes sounding on the pads' track (`snd0-3`), count-in (`cin`), errors (`ovf`, `gov`, `bad`, `mvo`, `unk`, shown as `!n` before the tempo), recording (`rn`), Capture (`cps`, `cpn`).
- **`rec`** (read only when `rn` moved): the last 16 recorded / captured notes, two numbers each. The layout lives in **one place per side**: `src/dsp/recev.h` and `src/lib/recev.mjs` (same test vector on both). The UI acks with `rack`; Capture's notes wait in a DSP queue and flow 16 at a time.

## Time

- **24 PPQN.** A track's Rate = pulses per step (1/16 = 6). Lengths are absolute, in 1/32 notes. Nudge is in 24ths of the track's step.
- **Internal clock:** the DSP's own tempo, sample-accurate pulses.
- **Following Move:** pulses are Move's MIDI clock (0xF8); Move's tempo is **measured** from them (Schwung's `get_bpm` can be stale). Everything timed in samples (gates, the free clock, recording between pulses) uses the effective tempo.
- **Free clock:** runs while stopped, at the tempo: the arp on held pads, Capture's timing.
- **Count-in:** the transport itself runs from pulse −96 (one bar); steps start at 0. Internal starts at once; following Move, Record presses Move's Play and Move's first bar counts in.
- **Click:** a 40 ms decaying sine mixed into Move's audio (metronome, count-in), sample-accurate.

## Recording and Capture

- Pads reach the DSP directly. Every press on the selected track is timestamped (pulse + fraction). Recording places it on the nearest step of the track (loop, direction, rate applied), the rest kept as nudge; length = how long it was held. Notes within 3/4 of a step (≤ a 1/16), or on the same step in the same pass, share a **chord id**.
- Events are reported on release. The UI writes them: one undo per take, Overdub adds, Replace swaps a step for each new chord, live transpose taken back off.
- **Capture** keeps the last 512 pad notes (recording or not) on a never-stopping clock, and on `cap` sends the last phrase (back to a bar of silence) the same way.
- **Erase** (Delete + pads while recording) is UI-side, one step ahead of the playhead.

## Model and saving

- 16 tracks × 128 steps (8 pages of 16). Per step: notes (≤ 8), velocity, length, nudge, condition, probability, ratchets, ratchet velocity, arp pattern / octaves, lock (hand-edited on a generated track). Per track: mode, loop, rate, direction, output, transpose, arp / Euclid / Gen settings…
- Modes: Notes / Chords (one sequence, two pad layouts), Arp (the DSP arpeggiates each step's chord), **Euclid** (a two-voice rhythm generator in the DSP, `euclid.c`: each voice hits / steps / rotation / rate / note / velocity / length / muted hits, a shared boolean where both hit; no steps), **Gen** (a live melody line: the UI works it out from the seed, `generate.mjs`, and sends it with `gen`; the DSP loops it at its own rate; no steps). **Each of the four has its own sequence per track** (`seqsets.mjs`): the track's live arrays are the playing one's, the others wait in `tr.sets`; undo snapshots say which sequence they belong to. Mode buttons: 1 Notes (again: Chords), 2 Arp (again: latch), 3 Euclid (again: Gen), 4 Performance.
- **Pattern slots:** 8 per track (`patterns.mjs`); the playing one is `tracks[t]`, the others wait in `pats[t].slots` with their own undo history. A switch restarts the tracks' loops from the switch pulse (`origin`, mirrored in the UI for playheads).
- **Undo:** a snapshot per gesture (`history.mjs`), including the loop.
- **Save:** `/data/UserData/schwung/seque/state-a.json` / `state-b.json`, alternating with a counter so a torn write can't lose everything; written ~2 s after the last edit and on suspend / exit. `store.mjs` checks every value and migrates older saves.

## Living with Move and Schwung

- Notes go out on USB-A (cable 2) and / or to Move's instruments (`midi_inject_to_move`, cable 2, by channel).
- Move repaints some LEDs (track buttons on transport changes, step buttons on Shift): seque repaints after those, and suppresses Move's RGB sysex while it's in front.
- Move's icons under the step buttons are their own LEDs (internal CC 16–31).
- Schwung owns Shift + Capture (Skipback), Shift + Back (exit) and Shift + Vol shortcuts. seque owns plain Back (`suspend_self_managed`): it goes up a level and never leaves.
- `suspend_keeps_js`: going to Move keeps seque running. **A new build needs a full quit and reopen** (Setup → Quit seque).
- QuickJS caches imports by path, so the build copies the libs into a content-hashed folder.

## Build, test, deploy

Needs Node 20+ (tests) and Docker (the DSP is built for arm64 Linux, glibc 2.35, as on Move).

```sh
./scripts/build.sh                                  # tests, then dist/seque-module.tar.gz
MOVE_HOST=ableton@move.local ./scripts/deploy.sh    # copy it to your Move
```

A tag `vX.Y.Z` matching `src/module.json` builds a GitHub release. Moono's source lives in `moono/` (`bash moono/scripts/test.sh`); the build copies it into `src/` with `scripts/sync_moono.sh`, so edit `moono/`, never the copies.

- `scripts/test.sh`: Node tests (logic, plus `ui_smoke` / `ui_restore` running the real ui.js on a fake host with a fake clock), then native C tests with sanitizers (protocol, engine timing, pads, arp, the whole plugin).
- `scripts/build.sh`: tests, then `dsp.so` in Docker (Ubuntu 22.04 arm64, glibc ≤ 2.35 checked), then `dist/`.
- `scripts/deploy.sh`: scp to the Move; refuses a build older than the source. Copies `devices/devices.json` only to a Move that has none, so it never overwrites the page's edits.
