# seque user manual

seque is a 16-track MIDI sequencer for Ableton Move. It plays synths on Move's USB port, Move's own four tracks, and two synths built into seque: Moono, a mono synth, and Dromo, a drum synth.

## Quick start

1. **Install** seque from Schwung Manager (your Move's web page, port 7700). It needs Schwung 1.9.4 or newer.
2. **Open** it: Shift + Volume + Step 13, then choose Seque.
3. **Connect a track.** Press Shift + Note/Session. Set Output to your synth's USB channel (USB 1–16), a Move track (MOVE T1–T4), MOONO or DROMO. Then Type (MEL, DRUM or KIT) and Device (your gear, for named CC knobs). Press Back.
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

**Hold a track's pad** and the knobs and top two rows become that track's performance controls until you let go. On a Dromo track it opens Dromo instead, just as you left it.

To copy a track and its settings, press Copy + its pad, then Copy + another pad. To clear a track's sequence, hold Delete + its pad.

## Track View

Where you build one track. The pads play it, the step buttons show its steps, and the mode decides how it plays.

### Track types

Set the **Type** in Track settings (Shift + Note/Session).

| Type | For |
| --- | --- |
| MEL | Melodies, basses and chords. It stays in the project's key and plays in any of the modes below |
| DRUM | One drum sound, at 16 pitches, each with its own lane. On MOVE it uses the modes below instead. It ignores the key |
| KIT | 16 drums, a lane each: a Move drum kit, or a USB drum machine with a note per pad (your device's drum map names them) |

MOONO can be MEL or DRUM. DROMO has its own steps, so it has no modes. Switching between types brings your notes along. See [Drum tracks](#drum-tracks).

### Choosing a mode

Hold **Shift** and press a mode button. Each mode keeps its own sequence (Notes and Chords share one), so switching never loses work.

| Button | Modes |
| --- | --- |
| 1 | Notes, Chords |
| 2 | Arp, Euclid, Gen, GEARS |

Press it again (Shift still held) for the next one. Coming from Notes, button 2 goes back to the mode you used last.

The other two need no Shift: **button 3** is the **effects** of a Moono track (its FX page on the knobs; tap again, or any other mode button, to leave, or hold it for a quick visit, such as a delay throw) and stays dark on USB and Move tracks; **button 4** is [Performance](#track-performance-view). Dromo has [its own four](#dromo).

Only the button for the page you're on is lit, so a glance tells you where you are.

Knobs 1–4 are the same in every mode: **velocity, length, transpose (or tune), rate**. Knobs 5–8 change with the mode.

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

**Arp.** Hold pads to arpeggiate them. Tap mode button 2 (no Shift) to latch the arp (the button will blink). While a latched arp plays, the track's steps are ignored; unlatch to hear them again. Knobs 5–8: pattern, speed, octave range, step distance.

**Euclid.** Two sequenced voices that spread hits evenly over a number of steps. Tap mode button 2 (no Shift) to switch between voice A and B. Knobs 5–8: hits, steps, how the voices combine, note order. Knob 8 switches between PULSE (every hit plays all the voice's notes) and an arp order (one note per hit, stepping through them); Shift + knob 8 sets that order's octave range.

**Gen.** A generated melody loop. Knobs 5–8: density, range, length, variation (a new seed).

**GEARS.** Two 4-note sequencers driven by four clock dividers (knobs 5–8), for shifting polyrhythms. Steps 9–16 route each divider to sequencer A or B. Inspired by the Subharmonicon.

### Drum tracks

Type DRUM and KIT tracks have a lane of steps for each drum. The mode buttons don't change them (a DRUM track on MOVE is the exception: see [Track types](#track-types)).

- **Left 16 pads:** the drums. Tap one to choose and hear it; the step buttons then show its lane.
- **Right 16 pads:** play the chosen drum. The bottom two rows are 8 velocities; hold a pad on the top two for a roll (1/4 to 1/32, and triplets). **Press harder or lighter** and the roll gets louder or softer. Tap a velocity pad while rolling to hold it at that level.
- **Knobs 1–4:** velocity, length and probability for the drum's new hits, and the rate.
- **Knobs 5–7:** a Euclidean pattern for that drum (hits, steps) and accents. Hits at 0 brings your own steps back. **Loop + Left / Right** rotates the pattern.
- **Shift + a drum's pad:** its settings: note (USB and Moono), lane shift (early or late), role (KIT: how HUM treats it) and choke (one drum cuts another, like a closed hat and an open one).
- **Mute + a drum's pad** mutes that drum. **Delete + its pad** clears its lane.
- **Capture** turns the Euclidean patterns into plain hits you can edit.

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
- **Turn the length past 16 beats** for INF, a drone that keeps sounding each time the loop comes round (Notes and Chords).
- **Press Play** to hear just that step.

**Condition** decides which passes a step plays on: 1:4 is the first of every four, 1ST only the first, PRE when the last condition was met, FILL only while you hold Fill (Track Performance View).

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
- **Delete + the mode button:** clear the track's sequence. On Gen, a new line instead.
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

**FOLLOW** makes a track move with another track's notes or chords. Pick one **Follow track** for the project, any track in Notes or Chords mode (a bassline works as well as chords), then turn FOLLOW on for each track that should move with it. The first time, pressing FOLLOW opens the setting: turn the jog to pick the track and FOLLOW comes on; press Back twice to leave. Tracks that can't lead show their mode (T5 ARP). It's also in Keys & Scales (Shift + Step 9).

**Tap Sample** for the CC knobs: 8 knobs that control your synth (their rings turn pale cyan and Sample flashes). On a MOONO track, Sample opens Moono's own screen instead (see [Moono](#moono)); on a DROMO track, Dromo's sound pages (see [Dromo](#dromo)); on a MOVE track, Move's own editor. From Session view, Sample goes to the selected track and opens its device the same way. **Hold Sample** instead and the knobs are the sound's only while you hold it: turn what you need, let go, and you're back where you were (the same as holding Loop).

**Hold Delete** to hear the track dry, with every live change bypassed.

On drum tracks, knobs 1–3 are role (DRUM only; a KIT sets it per drum), HUM (a drummer's feel) and SHIZ, with no FOLLOW, EVOL or keyboard.

## Moono

Moono is a Moog-style mono synth that lives inside seque: no cables, MIDI or Schwung slot. Any track can play it, up to two at once (Dromo tracks count too).

**Getting it.** In Track settings (Shift + Note/Session), set Output to **MOONO**. Type can be MEL or DRUM.

**Shaping the sound.** Press **Sample** to open Moono's screen. Press Sample or Back to return to seque. While it's open, Sample flashes pale cyan, and the pads, steps and transport still work as usual. Pick another MOONO track and the screen follows it; any other track closes it.

- **Left / Right** or the **jog** move between pages (all but FX, which is on mode button 3):

| Page | Does |
| --- | --- |
| MAIN | The everyday controls: **BRIT** (brightness), **LEN** (envelope length), drive and the sub's level; below, filter decay, envelope amount, cutoff and resonance, on the same knobs as Dromo's. The volume is on FX. BRIT and LEN turn either way from centre; **Shift + turn them is momentary**: let go of Shift and they spring back, for a sweep or a swell mid-phrase |
| ENV | The amp and filter envelopes. **Shift + Release** (either): **Loop**: while a note is held, that envelope rises and decays to its sustain level again and again (sustain at 0: repeating plucks); the two loop on their own, so different times give two rhythms against each other |
| OSC | Two oscillators (Saw, Square, Pulse, Tri, Shark; Osc 2 also Narrow, a thin pulse), the sub and noise, a row for each oscillator: level, tune, pulse width. **Shift** reaches each one's wave, fine tuning, sync (1PW), **LO** (2PW: Osc 2 as a slow modulator for the filter), the sub's wave and the voicing. Filter FM is on FILTER |
| FILTER | What moves the filter: **FFM** (filter FM, at audio rate: growls in tune, clangs out of it), its **SRC** (Osc 2, **Noise** or Both; Osc 2 works even silent) and **FCOL** (the noise's colour: dark is a slow, nervous wobble of the cutoff, bright is fizz), and **PRES** (pad pressure opens it); below, keytracking, **GRIT** (Grit or Clean), and cutoff and resonance again, where MAIN has them |
| FX (mode button 3) | A stereo delay (Shift + MIX: **Blend**, dry to wet, or **Send**, how much goes in: turn it up for one note and back down, and that note's echoes ring out; Shift + TONE: **Clean**, or **Dub**, where each repeat comes back more washed out, wobblier and a little dirtier than the last, and TONE up thins it out instead of brightening it), then **COMP** (glue: punch follows the sound by itself, plucks keep their snap, pads even out; a little louder the more it works; Shift + COMP: **REL**, its release: AUTO works it out, or set 40 ms .. 1.2 s), **SPRING** (a spring reverb, see [below](#the-spring-reverb)) and **VOL** (the sound's volume). COMP and SPRING at 0 = off |
| LFO | The LFO (slow sweeps up to audio rate; **RATE** turned slowly is fine, turned fast it covers the range; Shift + RATE: in time or in tempo), vibrato, LFO > Filter, and LFO> (the LFO on a control you pick) |
| MISC | How your playing moves the sound: glide (Shift: legato), Age, **MOD>** (the mod wheel or pressure on a control you pick), velocity to filter and amp, **VEL>** and **KEY>**. **VEL>**: hit hard and you hear the sound as set; softer notes push its control away (turn for how far and which way). **KEY>**: like a Minimoog's keyboard, notes from C1 up push its control more the higher you play (the whole range two octaves up); C1 and below, nothing. Keytracking (KTRK) works the same way: the cutoff you set is the cutoff at C1, and higher notes open it |

- **Touch a knob** to see its value. **Shift + turn** reaches a second control on some knobs. **Delete + touch** resets one.
- **LFO>** and **MOD>** send the LFO, or the mod wheel / pressure, to a control you pick: turn for how much, Shift + turn to choose where. LFO> can also reach **Filter FM** (FFM), **Delay Time** (a slow LFO warbles the echoes like worn tape), **Delay Feedback** (the trails swell and fade), **Delay L:R** (the left echo slides against the right: in time it bends smoothly, in tempo it steps between the rhythmic ratios) and **Age** (the synth drifts in and out of tune); MOD> can bring in Filter FM from the wheel or pressure. On **Tune** and **Osc 2 Tune** (LFO>, MOD>, VEL> and KEY> alike) the amount curves: small amounts are cents (0.1 is a 2-cent drift, 0.5 about half a semitone), 1 is about a whole step, 2.5 an octave; the screen shows the pitch it moves. On MISC, VEL> and KEY> can also push Filter FM, **Filter Decay** and **Amp Decay** (harder hits ring longer; with KEY>, low notes long and high notes short, or the other way).

**MENU (jog click).** Click the jog on Moono's screen, or straight from the track's normal view: then loading a preset, or Back, returns you to the track. (In Performance View the click resets the mod wheel instead.) **Settings** comes first (LFO polarity, mod source, Mono / Duo / Para voicing, **Note Priority** (Mono: Last, Low as on a Minimoog: hold a bass note and the notes tapped above it don't sound, or High), legato, resets, quality, noise colour), then the presets. Jog to one and click to load it. **+ NEW** at the end saves your sound as a new preset; **Shift + click** saves over one of yours.

**Filter: Grit or Clean** (GRIT, on the FILTER page). Grit (the default) saturates every stage of the filter, so it growls when pushed: Drive, basses, leads. Clean saturates only at the filter's input, so resonance rings pure: plucks, pads, whistling resonance (Long Pluck, Slow Pad, Duo Lead and Para Keys use it). It's saved with the sound; sounds saved before seque 0.6.2 keep Clean, as they were made.

**Resonance.** Up to 8 it thickens and peaks the sound; from 8 to 9.5 it sings, picking out one harmonic of the note; only the last half step self-oscillates, in tune, so the filter plays as a tone with keytracking. Sounds saved before this change keep their resonance (the knob may read higher).

**Bass Comp** (Shift + DRIV, on MAIN) is how much low end stays as you turn resonance up. New sounds start at 10: the bass holds. Turn it down and resonance thins the sound out, as on older Moogs. With resonance at 0 it does nothing. Sounds you saved keep the setting they were saved with (it used to start at 3), so an older resonant bass may fill out if you turn it up.

**How notes end.** Let go of a note and it fades, then stops cleanly, so basslines keep clear gaps. For a longer tail, turn up Release (**aREL**, on ENV). For a sharp snap with a quieter tail behind it, turn **Shift + aDEC** down.

**Per-step values.** Hold steps and turn a Moono knob to give just those steps their own value. Or, while recording, hold a knob as it plays to write it into every step it passes. Automated controls are underlined. Delete + touch a knob clears its automation.

The sound is saved with your project. It goes straight to Move's output, so **VOL** (knob 8 on FX) sets its volume, not Move's track volume or effects.

## Dromo

Dromo is a drum synth that lives inside seque, in the spirit of Moog's DFAM: two oscillators, noise, a filter, three decays, 8 steps and a patch bay. It's less a drum machine than one wild drum that plays itself.

**Getting it.** In Track settings (Shift + Note/Session), set Output to **DROMO**. It counts as one of the two built-in synths. Dromo plays only its own 8 steps, so a track's old sequence is cleared when you switch (Undo brings it back).

**First sounds.** Click the jog for the presets, pick one, click to load it, and press Play.

### The steps

Every step has a **pitch** and a **velocity**. On a Dromo track the pads aren't notes: the upper two rows are the steps, the lower two the patch bay.

| Where | Does |
| --- | --- |
| Mode button 1 | **PITCH:** the 8 knobs are the 8 steps' pitches (above and below the oscillators' own) |
| Mode button 2 | **VELOCITY:** the 8 knobs are how hard each step hits; 0 is a rest. A soft step doesn't cut off a loud one still ringing: it rings on over it, as on the real DFAM (for a soft step to be heard, shorten the decay) |
| Pads, top row and the one under it | The steps, pitch over velocity. Tap one to jump there and hear it; Play then starts from that step (tap step 1 to go back to normal) |
| Left / Right | Move a step back or on |

- **Hold** mode button 1 or 2 to borrow that row, and let go to return.
- **Shift + knob:** fine. **Copy + any knob:** scale the whole row. **Delete + touch a knob:** that step's pitch back to the centre, or its velocity to 0.
- **Mute + a step:** take it out of the sequence. The loop goes straight from the step before to the one after, so one muted step makes a loop of seven. Mute + it again puts it back. For a silent gap instead, turn the step's velocity to 0. **Copy + a step**, then others: paste it.
- **Shift + Play:** stop just this track, silent at once; again: run.

### The sound

**Sample** opens the sound's two pages; turn the jog for the other one. Hold Sample to visit only while you hold it.

| Page | Knobs 1–4 | Knobs 5–8 |
| --- | --- | --- |
| VCO | Osc 1 level, frequency, pitch envelope; FM (1 bends 2) | Osc 2 level, frequency, pitch envelope; noise |
| VCF/ENV | Pitch decay, amp decay, amp attack (fast / slow), noise on the filter | Filter decay, filter envelope, cutoff, resonance |
| FX (mode button 3) | Delay time, feedback, tone, left : right | Delay mix, spring reverb, drive, volume |
| SETUP (mode button 4) | Which oscillators follow the pitch row; LFO wave, rate, amount | Loop, step length, clock, tempo |

- **Shift** reaches a second control where there is one (a dot marks it): each oscillator's wave under its level, hard sync under FM, low-pass / high-pass under cutoff, the pitch row's range under PMOD. Elsewhere Shift turns finer.
- **Copy + an oscillator's frequency** steps through the notes of the song's scale.
- **Clock** (SETUP): **SYNC** follows the song at the step length you set, **FREE** runs at its own tempo, **LOCK** fits the 8 steps into a loop of 1 beat to 2 bars, even when they're different lengths (see [Uneven rhythms](#uneven-rhythms-that-stay-in-time)). SYNC and FREE play the song's swing or groove; turn up SWNG (Shift + BPM) to give FREE its own.

### The delay's mix, and throws

MIX works as it does on Moono. Shift + MIX picks what it does:

- **Blend**: from dry to all echoes.
- **Send**: the dry sound stays full and MIX is **how much goes into the delay**. Turn it up for one hit and back down, and that hit's echoes ring out by themselves.

A cable into **delay send** (step button 12) picks which hits echo. On **Blend** the cable alone decides what goes in; on **Send** it adds to MIX (past full, if MIX is already up), so everything can echo a little and the loud hits more. Try **velocity → delay send** on Send with MIX at 0.

**Shift + TONE** picks the delay's type: **Clean**, or **Dub**, where every repeat comes back more washed out, wobblier, darker and a little dirtier than the last. The dirt is in the mids and highs: bass notes smear and wobble but stay clean, and you hear the note itself in every repeat. In Dub, **TONE** goes from murky (down) through full (centre) to thin and hollow (up: the lows drop out, as on an old dub record). Sweep it while echoes ring. Dub starts to howl at a lower FDBK than Clean (lower still with TONE up), but never runs away. Try it on Send: throw one snare in and let it fall apart.

### The spring reverb

**SPRING** (knob 6; on Moono, knob 7 of FX; its ring is orange) sets how much goes in. **Shift + SPRING** picks the spring:

- **BIG:** a guitar amp's long tank, roomy and smooth.
- **SML:** a short one like those built into some synths, tighter and boxier, with more "boing".

Hard hits splash. Turn it up for one hit and back, and that hit rings out on its own. It comes after the delay, so echoes fall into it: with the delay on **Dub**, that's the classic sound. Both synths share the same two tanks, as if through one mixing desk.

### The patch bay

The bottom two rows of pads are ten **sources**, each its own colour. The 16 step buttons are the **destinations**.

1. **Hold a source.** Its list of destinations appears and its current one blinks.
2. **Press a step button** (or turn the jog): the cable goes there. Press it again to pull it.
3. **Delete + a source** (or a destination) pulls its cable.

| | |
| --- | --- |
| Sources | VCA, VCA EG, VCF EG, VCO EG, VCO 1, VCO 2, trigger, velocity, pitch, LFO |
| Step buttons 1–8 | VCO 1 pitch, VCO 2 pitch, FM amount, pitch decay, noise level, external in, filter modulation, filter decay |
| Step buttons 9–16 | VCA, amp decay, drive, delay send, tempo, advance, trigger, run / stop |

Good first cables: **velocity → amp decay** (hard hits ring longer), **pitch → noise level** (some steps turn into snares), **velocity → delay send** (only the loud hits echo), **LFO → filter modulation** (a slow sweep; turn nMDf up, since it sets how much).

**Feedback:** patch **VCA → external in** (step button 6). Dromo's own output replaces the noise and goes round again: NOIS (it reads **EXT** while something is patched there) sets how much, from a little thickness to wild, and VOL stays just the loudness. Cutoff and resonance shape it.

### Uneven rhythms that stay in time

Patch **pitch** or **velocity** into **tempo** and each step sets its own length: the higher or harder the step, the shorter it is. It's a classic DFAM trick. What Dromo adds is **LOCK**, which stretches or squeezes the 8 steps together so one pass always fills the loop exactly. The rhythm is as lopsided as you like, and it still lands on the beat.

**Try it:**

1. On **SETUP** (mode button 4), turn CLK to **LOCK** and LOOP to **1BAR**. Turn PMOD to **OFF** for now, so the pitch row changes only the rhythm.
2. Press Play: eight even 1/8 notes.
3. Hold the **pitch** source (second row from the bottom, 6th pad) and press **step button 13** (tempo).
4. On **PITCH** (mode button 1), set the steps like this. With PMOD off, the screen shows semitones:

| Step | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Pitch | -12 | 0 | 0 | 0 | 0 | 0 | +12 | +12 |
| Length | 1/4 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/16 | 1/16 |

One long hit, five even ones, two quick ones, and round again on the bar. Now turn PMOD back on: high notes are short, low notes long, and the melody and the rhythm move together.

**How the lengths work:**

- **An octave up is half as long,** an octave down twice as long.
- **Only the differences count.** Make one step longer and the others shrink to make room; move all eight together and nothing changes.
- **LOOP** sets how long one pass takes: 1 beat, 2 beats, 1 bar or 2 bars. The same rhythm, faster or slower.

**With velocity instead,** the pitch row stays free for your melody. Hold the **velocity** source (the 7th pad, next to pitch) and press step button 13; tempo takes one cable, so it replaces the pitch one. **Every 20 points of velocity halves the step:** 50 for step 1, 70 for steps 2-6 and 90 for steps 7-8 is the same rhythm as above. The quick steps are now the loud, bright ones too. A velocity of 0 is a rest, and a very long one; for a short silent step, keep its velocity high and mute it (Mute + its pad).

**In the other clocks:** in **FREE** the same cable works as it does on a DFAM: each step runs at its own speed, so the pattern gets longer or shorter as you turn and drifts against the song. In **SYNC** every step is the same length, so the cable does nothing. LOOP works only in LOCK.

The **Swing Time** preset is a ready-made example.

### TEMP: try anything

Press **Capture** and the sound is remembered. Turn and patch whatever you like, then press Capture again and it's back as it was. Or hold Capture, play, and let go.

### Saving your own presets

Click the jog for the presets and choose **+ NEW** at the end of the list: the sound, its steps and cables are saved as USER 1, 2 and so on, for any project. **Shift + click** one of yours to save over it.

Even without a preset, they're saved with your project.

## Keeping your work

- **Capture** turns what a mode is playing (an arp, a Euclid rhythm, a Gen line, GEARS) into plain Notes steps.
- **Shift + Record** captures the last full loop exactly as you heard it, with every live change written in, and the CC knob moves too (not on drum lanes).
- **Patterns:** each track has 8, on the bottom pad row of Track Performance View. Switching is linked across tracks by default, at the end of the loop (both in Setup). An empty slot asks for a second tap, then starts a blank pattern. Copy + a slot, then another, copies one.
- **Projects** (Shift + Step 1): up to 32 songs, saved automatically. Also on seque's browser page: open **move.local:7700** on a computer while seque is running, **Tool** tab, to open, rename, reorder or delete them. The page's **Devices** tab is where you add your own gear (up to 16, straight from midi.guide's charts) for the CC knobs.
- **Undo / Shift + Undo:** undo and redo almost anything.

## Settings and help

- **Track settings** (Shift + Note/Session): Output (with the channel), Type (MEL / DRUM / KIT), Device, direction, and **NoPerf**, which keeps a track out of Session View's song-wide changes.
- **Shift + step buttons** work as on Move:
  - 1 Projects · 2 Setup (clock, quit) · 3 Workflow (recording)
  - 5 Tempo · 6 Metronome · 7 Groove and swing
  - 9 Keys & Scales (key, scale, pad layout, Follow track) · 10 Full Velocity · 13 Back to Move
  - 15 Double the loop · 16 Quantize
- **Shift + Delete** stops every stuck note.
- **Shift + Volume** sets the tempo from any screen.
- **Screen reader:** turn it on in Schwung's Global Settings and seque speaks where you are, knob values with units, menus and messages.
- **Every control in detail:** [CONTROLS.md](CONTROLS.md).
