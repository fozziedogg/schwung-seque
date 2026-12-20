# moono — spec

A very simple, very analog-sounding Moog-style mono synth for Ableton Move, as a Schwung sound
generator in C. Quality target: u-he Diva's "Fast" tier (a nonlinear zero-delay-feedback ladder
with 2× oversampling), on a fraction of Move's CPU.

## Goals

- It should sound like a hardware Moog: a ladder that squashes, rings and loses bass as
  resonance rises, snappy rounded envelopes, oscillators that drift.
- Few controls. One page of 8 knobs makes most of the sounds. Three more pages hold the rest.
- **CPU budget: ≤ 10 % of a 128-frame block on Move** (Model-72 LO, the nearest comparable
  module, measures about 7 %; Model-72 HI is 26-31 % and clicks).
- Realtime-safe by construction: one fixed-size state struct, no allocation, no I/O, no locks,
  no logging after create.

## Non-goals

- Polyphony, an arpeggiator, effects, a modulation matrix.
- Circuit-exact emulation of a specific instrument (Model-72 already does that).

## What research says matters (most to least)

1. **Ladder nonlinearity, solved without a unit delay.** Diva's Draft mode uses a z⁻¹ feedback;
   its Fast mode is the same code with an iterative zero-delay solve (about 12-bit accuracy),
   both at 2× oversampling. Almost all of the "analog" sound is in that step.
2. **Envelope curves.** RC-style attack (charging toward an overshoot target) and exponential
   decay/release. Much of a Moog's snap comes from here.
3. **Free-running, drifting oscillators.** A Minimoog's VCOs never reset on a note. Slow random
   pitch wander, small fixed mistuning. **Age** scales it all, linearly (2026-12-13, "more drastic";
   was 5 cents / 4 cents / 0.04 oct at 10): at 10 each oscillator drifts up to ±20 cents, toward a new
   target every 0.3-1 s (0.4-2 s at 0), Osc 2 sits up to 10 cents off, each note lands up to ±8 cents
   and ±10 % cutoff off, and the cutoff wanders ±15 %. Ladder stage mismatch ±2.5 %.
4. **Mixer drive** into the ladder's input pair.
5. **Part tolerances.** Slightly mismatched ladder stages, slight waveform asymmetry.
6. **Aliasing control.** PolyBLEP/PolyBLAMP oscillators and oversampling.

## Architecture

```
note stack ─► pitch (glide, bend, drift) ─► OSC1 ┐
                                           OSC2 ├─► mixer ─► AC 23 Hz (squares: 5) ─► drive ─► LADDER ─► VCA ─► DC block ─► soft clip
                                           SUB  │              ▲          ▲
                                           NOISE┘     filter env ┘  amp env ┘
         [ everything from the oscillators to the VCA runs at OS × 44.1 kHz, then a halfband decimator ]
```

- **Oversampling.** The oscillators produce samples directly at the oversampled rate, so
  nothing is upsampled. A cascade of halfband FIR decimators returns to 44.1 kHz.
  OS = 2 is the default; 4 is a harness option to measure what it buys.
- **Oscillators.** Phase accumulators. Saw and pulse use PolyBLEP; triangle uses PolyBLAMP
  (its corners rounded and leaning a little, as measured off a DFAM: `tri_round`).
  Waves: triangle, saw, square, pulse (width set by PW), shark (rises over 3/4 of the cycle, falls over
  the last 1/4: the Minimoog's triangle-saw) and, Osc 2 only, narrow (a fixed 10% pulse; Osc 1 has PW).
  The knob steps Saw Square Pulse (Narrow) Tri Shark; sounds store the engine's index (Tri 0, Saw 1,
  Square 2, Pulse 3, Shark 4, Narrow 5), so nothing saved moved (params.h MOONO_WAVE*_ORDER).
  **Filter FM** (Osc 2 > Filter, Shift + 1VOL, CC 55): Osc 2's wave, before its level, moves the
  cutoff per oversampled sample by up to +-4 octaves (amount squared x 4); off in Lo. About +20 % CPU
  while on, nothing while off. Osc 2 has an octave (-2..+2) and a
  detune (±50 cents). The sub is a square one octave below osc 1. Noise is white with a gentle
  low-pass, or pink (Shift + NOIS: Kellet's filter, 30 Hz high-pass, as loud as white); made at
  the base rate whatever the Quality.
- **Ladder: `pair` chosen (2026-12-11, by ear: "more alive" than `stages`).** The other two stay
  in the engine as harness references, not on the panel. The three models:
  - `linear`: a TPT ladder solved exactly. The reference, and what not to sound like.
  - `pair`: CA-72's light model. A tanh on (input − k·feedback + bias), four linear stages,
    the loop solved by scalar Newton. Cheap. The bias gives the 2nd harmonic of an offset
    differential pair.
  - `stages`: tanh in all four stages and in the feedback (Huovilainen's topology), solved
    zero-delay by linearizing each tanh around its last value (Mystran's method), with 1 or 2
    passes. Closest to Diva.
  - Common to all three: per-stage cutoff mismatch scaled by Age, resonance up to
    self-oscillation, bass compensation (Bass Comp, at 10 by default), keytracking (from C1, MIDI 36, as a Minimoog's
    keyboard voltage starts at its bottom key: the cutoff as set there; before state version 7 it
    pivoted at middle C, and older sounds' cutoff is lowered on loading to sound the same). VEL>:
    full velocity = the sound as set, softer notes pushed away (as Vel>Filt / Vel>Amp). KEY>: C1 and
    below nothing, the whole range two octaves up. The cutoff coefficient is
    computed exactly every 8 samples and ramped in between.
- **Envelopes.** Two ADSRs, exponential segments, attack toward 1.3 and stopped at 1.0, times
  1 ms to 10 s. Retrigger restarts the attack from the current level (no reset to zero).
  Legato skips the retrigger. Env Reset (off by default) drops both envelopes to zero over ~2 ms
  before the attack, so every note hits the same.
- **Voice.** A 16-note stack that returns to the held note. Mono: **Note Priority** (Settings, CC 60):
  Last (the default), Low (a Minimoog's: notes pressed above a held low one don't sound or retrigger)
  or High; Duo and Para assign their own way. **Amp Loop / Filt Loop** (Shift + A / F Release, CC
  61 / 62, Sub 37 style): held, once the decay is where its knob time ends (-26 dB of the way to
  sustain), the attack starts again from there; sustain at the top: nothing to loop. Glide is
  exponential in pitch. Velocity can modulate the filter and the amp.
- **Output.** A DC blocker, the VCA, a level control and a gentle soft clip; mono duplicated
  to L and R as int16.
- **Smoothing.** Every continuous parameter is smoothed per sample (cutoff in the log domain)
  so knob moves never zipper.

## Controls

| Page | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 |
|---|---|---|---|---|---|---|---|---|
| Main | Cutoff | Resonance | Env Amt | Drive | F Decay | A Decay | Glide | Detune |
| Osc | Osc1 wave | Osc2 wave | Osc2 oct | Osc1 lvl | Osc2 lvl | Sub | Noise | PW |
| Env | F Attack | F Decay | F Sustain | F Release | A Attack | A Decay | A Sustain | A Release |
| Voice | Keytrack | Vel→Filter | Vel→Amp | Legato | Env Reset | Age | Bass Comp | Level |

The filter model and the oversampling factor are harness options, not panel controls. A
"Quality" switch is added only if the chosen model can't fit the CPU budget at OS = 2.

## Files

```
dsp/moono_dsp.h, .c   the engine: plain C11, no Schwung headers, no allocation
dsp/params.h          parameter table (keys, ranges, defaults), shared by harness and plugin
tools/render.c        desktop harness: renders scenarios to WAV, analyzes WAVs, benchmarks
Makefile              builds the harness
(phase 4) src/plugin.c, module.json, scripts/ — the Schwung wrapper and arm64 Docker build
```

## Test plan

Harness scenarios (`build/render <scenario> [key=value ...] -o out.wav`):

| Scenario | What it shows |
|---|---|
| `sweep` | cutoff 0→1 over 8 s on a held saw: smoothness, no zipper, resonance character |
| `reso` | emphasis 0→1 at fixed cutoff: bass loss, squash, onset of self-oscillation |
| `selfosc` | no oscillators, emphasis max, keytrack 1, notes C2-C6: ladder sings and tracks |
| `drive` | drive 0→1 on a chord-like saw pair: saturation that thickens rather than fizzes |
| `bass` | a filter-envelope pluck riff |
| `lead` | a legato glide line |
| `alias` | a C7 saw, filter open: aliasing floor |

Analysis (`build/render analyze file.wav [f0]`): fundamental, the first 10 harmonics in dB,
energy off the harmonic series (the aliasing measure), and the pitch error in cents.

Acceptance:
- Aliasing at C7 with the filter open: everything off the harmonic series ≤ −60 dB below the fundamental.
- Self-oscillation tracks within ±10 cents from C2 to C6 at keytrack 1.
- No denormal slowdowns: a 10-minute render of silence costs the same per block as playing.
- On Move: ≤ 10 % of a block, measured with the module alone in a chain.
- Listening: A/B against renders from CA-72 (the open-source Minimoog circuit model, which
  runs on macOS) and Model-72 on Move.

## Phases

0. Scaffold, spec (this file).
1. Engine and harness; three ladder models; pick one by ear and by measurement.
2. Oscillators, mixer, envelopes, voice logic.
3. The analog layer: drift, tolerances, Age.
4. Schwung wrapper, parameter pages, ~8 presets, state save/restore, arm64 build, CPU on device.
5. Listening and tuning against CA-72.

## Modulation (added 2026-12-11)

Against Diva (2026-12-15; Diva's Minimoog patch, Triple VCO + Ladder, Divine, rendered by script
beside Moono, never shipped): the ladder's small-signal response already matched (slope, bass loss,
peak), but a full-level oscillator overdrove it, so high resonance spread over two harmonics that beat
once a cycle (heard: "struggling to establish the note"). Three changes, picked by ear ("much closer",
"all better"): the mixer into the ladder 7 dB lower (LADDER_IN 0.55 -> 0.2475; the output takes it
back, presets within +-0.7 dB rms); Resonance's top spread out (`moono_res_k`: 4.6 x the knob to 8,
the singing range 8..9.5, k 3.68..4.0, self-oscillation only in the last half step, pulled into tune
within 6 cents to 1.3 kHz, was 40-45 flat; state 8 moves older sounds' knob to the same loop gain);
an 18 Hz one-pole coupling between mixer and ladder, as a Minimoog's, so the saw's ramp curves after
each reset (crest at C1 2.25 -> 3.06, Diva 3.16): peaks up to 2 dB higher, Long Pluck's level .741 -> .68.
Osc Reset clears the coupling too. CPU +2 %.
Since 2026-12-19 squares, pulses and the square Subs have their own coupling at 5 Hz and their edges
rounded (two poles, 15.6 kHz), as a Moog Grandmother's; the rest's is 23 Hz with the DC blocker at 3 (was 18 and 8: the same saw).
The loudness contour falls to silence aiming 0.15 under it, and stops there (a Mother-32's): notes end.

FX page (2026-12-15, was DELAY): the delay plus **COMP** and **COLR**, after the VCA, before the
delay (moono_delay.c `mglue_*`), one knob each, the rest worked out from the sound (user: "too many
controls"; a day as Session knobs on seque's bus, then each Moono's own). COMP: VCA-style, RMS (10
ms) and a peak ear beside it (a note from silence heard at once), soft knee, threshold -6 .. -30 dB
and ratio 1:1 .. 4:1 with the knob, the detector without the deep lows (90 Hz, 12 dB/oct). How sharp
the sound's fronts are (a 0.5 ms against a 6 ms envelope, held over the recent notes) sets the
attack (1 .. 30 ms) and how far above the dry sound anything may go (+1.5 dB a pad or a lead, +4 a
pluck: its punch). Release AUTO (80 ms, a slow 0.4 s / 1.5 s stage once it keeps working). Make-up:
the curve at the sound's own average level (~0.3 s, kept through silence), moving as the reduction
does. Measured on the presets: level within 3 dB at any COMP. COLR: a transformer's iron, the lows
(one-pole, 220 Hz) through tanh (at the top, the strength picked on Round Bass and Slow Pad); the
share of the sound that's low end (~0.3 s) decides whether the core reaches the mids too (flux =
the signal integrated, saturating, its loss differentiated back; Glide Lead .11, Duo Lead .16,
Long Pluck .26: yes; Para Keys .45, Slow Pad .46, Round Bass .92: no; between .28 and .43 a blend),
as picked by ear on each preset against tube and tape. Both settings glide (20 ms); both 0: untouched.
**COLR has no control any more** (user 2026-12-19: no knob, no CC 59; the engine's stays, at 0). CC 58 COMP. **REL** (Shift + COMP, CC 63, user: "release brought back"): 0 AUTO (80 ms and the slow stage), else a single 40 ms .. 1.2 s release. Make-up matches plus 0.5 .. 3 dB with COMP (user: "still not enough makeup"): presets +1.2 .. +1.5 dB at 50, +1.3 .. +2.6 at 100. A peak guard (user: it "clips easily"): no more than 1 dB over the dry sound's recent peak (~0.3 s) where it's at its peak, the body gets the make-up; at a note's very front a soft ceiling there (and under 0.95): peaks within +1 dB of dry.

Pages (2026-12-14, in the order played): MAIN (BRIT, LEN, drive, sub; filter decay,
env amount, cutoff, emphasis, as Dromo's VCF row: 2026-12-19), ENV, OSC, FILTER (filter FM, its source, the noise's colour,
pressure; keytrack, Grit / Clean, cutoff, emphasis), FX (in seque by mode button 3 only), LFO, MISC (glide, Age, MOD>, velocity to filter / amp, VEL>, KEY>).
THIK is gone (Drive does it). Filter FM's **source** (Osc 2 / Noise / Both, CC 56): the noise is white
through a one-pole (20 Hz .. 20 kHz, **Noise Colour**, CC 57), at the base rate, scaled back to a saw's
RMS whatever its colour, so Colour changes the character and not the depth; Both: each at 0.7.
LFO page (was **Modulation**): LFO Rate (Time: 0.05 Hz–1 kHz, the curve as before up to 5 Hz, then bending into audio rate; Tempo: 4 bars–1/32), LFO Wave (Tri, Saw, Square, S&H), Vibrato (±12 st at full),
LFO > Filter (±5 oct at full), LFO Delay (fade-in after each new note, up to ~3 s), **LFO>** (the
LFO on a control from a list, up to its whole range; Shift + turn picks it; after Tune: Filter FM
(Osc 2 > Filter's depth), Delay Time, Delay Fdbk, Age and Delay L:R. Age is read before the LFO runs and the
delay after the engine, so those four take the LFO's offset kept from the tick (moono_fx_params
hands the delay its parameters with it); Delay Time glides as a turned knob does (~0.25 s), so a
slow LFO warbles and a fast one barely moves it. On a pitch (Tune, Osc 2 Tune) LFO>, MOD>, VEL> and KEY>
square their amount (a x |a|): 0.1 of 5 is 2 cents, 5 still the whole 48 semitones. MOD> adds Filter FM; VEL> / KEY> add Filter FM,
Filter Decay and Amp Decay), **MOD>** (the mod wheel
CC1, or pressure, likewise; on LFO Amt it scales the LFO), Pressure > Filter (up to +6 oct).
(Mod Control, gone 2026-12-12: an old sound's Wheel / Pressure loads as MOD> on LFO Amt at +5 from
that source; Off zeroes Vibrato and LFO>Filt.) LFO Polarity and MOD Source: MENU > Settings.
The LFO runs in the engine at the control rate (5.5 kHz), free-running, with its own random source;
free above 20 Hz (Trig Free / Trig) it runs per sample instead, on pitch (FM) and cutoff directly.
Pressure: channel pressure, or poly pressure from the sounding pad only; reset to 0 on each new note;
smoothed 15 ms. module.json declares the `aftertouch` capability. Quality defaults to High (4x);
a saved sound keeps the quality it was saved with.
Filter (Settings) is a sound's: Grit = Stages, one pass (the default; cheaper than Pair: no Newton
loop), Clean = Pair. Saved with the sound (`filter=1|2`); a sound saved before state version 6
loads as Clean (as it was made), Linear as Clean. CC 54. Chosen by a level-matched blind test (2026-12-13): Grit on driven sounds, bass, leads.
