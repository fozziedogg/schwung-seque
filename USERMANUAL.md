# seque user manual

seque is a 16-track MIDI sequencer for Ableton Move. It plays synths on Move's USB port, Move's own four tracks, and Moono, a mono synth built into seque.

## Quick start

1. **Install** seque from Schwung Manager (your Move's web page, port 7700). It needs Schwung 1.9.4 or newer.
2. **Open** it: Shift + Volume + Step 13, then choose Seque.
3. **Connect a track.** Press Shift + Note/Session. Set Output to your synth's USB channel (USB 1–16), a Move track (MOVE T1–T4) or MOONO. Then Type (MEL, DRUM or KIT) and Device (your gear, for named CC knobs). Press Back.
4. **Make a pattern.** Play a pad, then tap a few step buttons.
5. **Press Play.**
6. **Shape a step.** Hold it and play pads to change its notes, or turn knob 2 to change its length.

seque saves as you go. To return to Move without stopping, press Shift + Step 13. To quit, use Setup (Shift + Step 2).

## The three views

| View | Shows | Get there |
| --- | --- | --- |
| Session View | Global performance controls on the knobs and top two rows of pads. 16 tracks on the bottom two rows of pads. | Note/Session |
| Track View | One track, in one of its various modes | Note/Session, or a mode button |
| Track Performance View | One track's performance tools, played live | Mode button 4 |

## Session View

The song at a glance: pick tracks, mute them, and play the whole song live.

**Pads**

- **Bottom two rows:** tracks 1–16. Tap to select. Lit pads flash when their track plays. When stopped, pressing a pad also plays the track's sound.
- **Mute + pad:** mute a track.
- **Second row from the top:** hold a key to transpose every melodic track; Shift + key locks it.
- **Top row, pad 4:** STUTTER. Hold it and every track repeats. Knob 4 adjusts the rate. Press harder after the strike for louder repeats, lighter for softer.
- The step buttons show the steps from the selected track.

**Knobs** (affect every track)

- **1 EVOL+:** varies the notes over time.
- **2 SHIZ+:** varies the rhythm over time.
- **3 HUM+:** adds a drummer's feel to drum tracks.
- **4:** STUTTER rate.

To copy a track and its settings, press Copy + its pad, then Copy + another pad. To clear a track's sequence, hold Delete + its pad.

## Track View

Where you build one track. The pads play it, the step buttons show its steps, and the mode decides how it plays.

### Choosing a mode

Hold **Shift** and press a mode button. Each mode keeps its own sequence (Notes and Chords share one), so switching never loses work.

| Button | Modes |
| --- | --- |
| 1 | Notes, Chords |
| 2 | Arp |
| 3 | Euclid, Gen, GEARS |

Knobs 1–4 are the same in every melodic mode: **velocity, length, transpose (or tune), rate** (Drum: velocity, length, probability, rate). Knobs 5–8 change with the mode.

### Steps

Entering and editing steps, pages and loop length work the same in every step-based mode: see [Step sequencing basics](#step-sequencing-basics).

### Recording

- **Record:** one bar's count-in, then play your sequence in real time.
- **Hold Record + Play:** step entry, one note or chord at a time.
- **Undo** takes back a whole take.

### The modes

**Notes.** A basic step sequencer: each step is a note or a chord.

**Chords.** The same steps, with pads that play chords in the key: plain triads on the bottom three rows.

- **Chord types (top row):** SUS2, SUS4, 6, 7, 9, ADD9, BORROW. Hold one or more with one hand and play chords with the other; let go for triads again. Everything stays in key and nothing clashes; **BORROW** gives the favourite outside chord for that degree (in C: D7, E7, A7, Fm, Gm).
- **LEAD (top row, last pad):** on (pulsing white), each chord moves the least from the last one you played, so progressions flow; off, root position.
- **Knob 5 BASS:** the root one or two octaves below each chord.
- **Knob 6 STRM:** strum.
- **Knob 7 HOLD:** on, a chord keeps sounding until you play the next one.
- **Knob 8 SPRD:** close, open or wide voicings.

**Arp.** Hold pads to arpeggiate them. Press mode button 2 again to latch the arp (mode button 2 will blink). Knobs 5–8: pattern, speed, octave range, step distance.

**Euclid.** Two sequenced voices that spread hits evenly over a number of steps. Tap button 3 to switch between voice A and B. Knobs 5–8: hits, steps, how the voices combine, note order. Knob 8 switches between PULSE (every hit plays all the voice's notes) and an arp order (one note per hit, stepping through them); Shift + knob 8 sets that order's octave range.

**Gen.** A generated melody loop. Knobs 5–8: density, range, length, variation (a new seed).

**GEARS.** Two 4-note sequencers driven by four clock dividers (knobs 5–8), for shifting polyrhythms. Steps 9–16 route each divider to sequencer A or B. Inspired by the Subharmonicon.

**Drum.** For a Move kit or a drum machine (set in Track settings). The left pads choose a drum; the right pads play it at 8 velocities or as rolls. The step buttons show the chosen drum's lane. Knobs 5–7 give the chosen drum a Euclidean pattern (hits, steps) and accents; Loop + Left / Right rotates it.

## Step sequencing basics

Everything here happens in Track View, in Notes mode.

### Entering steps

1. Play a pad to choose a note.
2. Tap step buttons to add that note. Tap a step again to remove it.
3. Want a chord? Press several pads together first, then tap steps.

To set new steps' velocity and length in advance, turn knobs 1 and 2 with no step held.

### Editing a step

Hold a step, then:

- **Play pads** to give it other notes. The first pad replaces them; more pads add or remove.
- **Turn a knob** to change it:

| Knob | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Edits | Velocity | Length | Tune | Nudge | Probability | Condition | Ratchets | Ratchet velocity |

- **Press a later step** to stretch the note up to it.
- **Press Play** to hear just that step.

Hold **Copy** and turn a knob to change every step at once.

### Pages

A track can be up to 8 pages of 16 steps. **Left / Right** move between pages. Pressing Right past the last page shows an empty new page: put a step on it and the loop grows to include it.

### Changing the loop length

1. **Tap Loop.** It blinks, and step buttons 9–16 now stand for pages 1–8.
2. Set the loop:
   - **Press two pages** to loop from the first to the second.
   - **Double-tap a page** to loop just that page.
   - **Turn the jog** to add or remove a page; **Shift + jog** for one step at a time.
3. **Tap Loop** again (or press Back) to return to the steps.

**Shift + Step 15** doubles the loop, up to 8 pages. **Loop + Left / Right** shifts the whole sequence a step.

### Speed

Knob 4 (**RATE**) sets how long each step is, from a whole bar down to 1/64 triplets. Each track has its own rate, so tracks can run at different speeds.

### Copy, clear, undo

- **Copy + a step**, then tap other steps: paste it.
- **Delete + a step:** clear it.
- **Hold Delete:** clear the whole track.
- **Undo** (Shift + Undo to redo) takes back any of these.

## Track Performance View

Play one track live while it keeps running in its mode. Nothing here changes your steps; turn a control off and the track is back as written.

**Pads, top to bottom**

| Row | Does |
| --- | --- |
| Top | On / off switches: FOLLOW, EVOL, SHIZ, LFO |
| 2 | Hold for beat repeat (pads 1–4) or Fill (pad 8) |
| 3 | A keyboard: hold a key to transpose; Shift + key locks it |
| Bottom | 8 pattern slots: tap to switch |

**Knobs**

| Knob | Does |
| --- | --- |
| 1–4 | FOLLOW: harmony, range, phrase, mode |
| 5 EVOL | Varies the notes, gently at first, wildly at 100% |
| 6 SHIZ | Varies the rhythm: accents, flams, syncopation, fills |
| 7–8 | LFO depth and rate |

**FOLLOW** makes a track move with the chords of another track. Choose that chord track in Keys & Scales (Shift + Step 9).

**Tap Sample** for the CC knobs: 8 knobs that control your synth (their rings turn pale cyan and Sample flashes). On a MOONO track, Sample opens Moono's own screen instead (see [Moono](#moono)).

**Hold Delete** to hear the track dry, with every live change bypassed.

On drum tracks, knobs 1–3 are role, HUM (a drummer's feel) and SHIZ.

## Moono

Moono is a Moog-style mono synth that lives inside seque: no cables, MIDI or Schwung slot. Any track can play it, up to two at once.

**Getting it.** In Track settings (Shift + Note/Session), set Output to **MOONO**. Type can be MEL or DRUM.

**Shaping the sound.** Press **Sample** to open Moono's screen. Press Sample or Back to return to seque. While it's open, Sample flashes pale cyan, and the pads, steps and transport still work as usual. Pick another MOONO track and the screen follows it; any other track closes it.

- **Left / Right** move between pages:

| Page | Does |
| --- | --- |
| PLAY | The everyday controls: cutoff, resonance, envelope amount, glide, drive, level |
| ENV | The amp and filter envelopes |
| OSC | Two oscillators (Saw, Square, Pulse, Tri, Shark; Osc 2 also Narrow, a thin pulse), the sub and noise. **Shift + knob 2: filter FM**, Osc 2 moving the cutoff at audio rate (growls in tune, clangs out of it; works with Osc 2 silent) |
| MOD | The LFO (slow sweeps up to audio rate), vibrato, and LFO> / MOD> |
| DELAY | A stereo delay |
| MACRO | Velocity and pressure, plus knobs you assign yourself |

- **Touch a knob** to see its value. **Shift + turn** reaches a second control on some knobs. **Delete + touch** resets one.
- **LFO>** and **MOD>** send the LFO, or the mod wheel / pressure, to a control you pick: turn for how much, Shift + turn to choose where.

**MENU (jog click).** **Settings** comes first (LFO polarity, mod source, Mono / Duo / Para voicing, legato, resets, **Filter**: Clean or Grit, quality), then the presets. Jog to one and click to load it. **+ NEW** at the end saves your sound as a new preset; **Shift + click** saves over one of yours.

**Filter: Grit or Clean.** Grit (the default) saturates every stage of the filter, so it growls when pushed: Drive, basses, leads. Clean saturates only at the filter's input, so resonance rings pure: plucks, pads, whistling resonance (Long Pluck, Slow Pad, Duo Lead and Para Keys use it). It's saved with the sound; sounds saved before seque 0.6.2 keep Clean, as they were made.

**Per-step values.** Hold steps and turn a Moono knob to give just those steps their own value. Or, while recording, hold a knob as it plays to write it into every step it passes. Automated controls are underlined. Delete + touch a knob clears its automation.

The sound is saved with your project. It goes straight to Move's output, so Moono's own level knob sets its volume, not Move's track volume or effects.

## Keeping your work

- **Capture** turns what a mode is playing (an arp, a Euclid rhythm, a Gen line, GEARS) into plain Notes steps.
- **Shift + Record** captures the last full loop exactly as you heard it, with every live change written in, and the CC knob moves too (any mode but Drum).
- **Patterns:** each track has 8, on the bottom pad row of Track Performance View. Switching is linked across tracks by default.
- **Projects** (Shift + Step 1): up to 32 songs, saved automatically. Also on seque's browser page: open **move.local:7700** on a computer while seque is running, **Tool** tab, to open, rename, reorder or delete them. The page's **Devices** tab is where you add your own gear (up to 16, straight from midi.guide's charts) for the CC knobs.
- **Undo / Shift + Undo:** undo and redo almost anything.

## Settings and help

- **Track settings** (Shift + Note/Session): Output (with the channel), Type (MEL / DRUM / KIT), Device, direction.
- **Shift + step buttons** work as on Move:
  - 1 Projects · 2 Setup (clock, quit) · 3 Workflow (recording)
  - 5 Tempo · 6 Metronome · 7 Groove and swing
  - 9 Keys & Scales · 13 Back to Move
- **Screen reader:** turn it on in Schwung's Global Settings and seque speaks where you are, knob values with units, menus and messages.
- **Every control in detail:** [CONTROLS.md](CONTROLS.md).
