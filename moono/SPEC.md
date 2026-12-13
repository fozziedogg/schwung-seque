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
                                           OSC2 ├─► mixer ─► drive ─► LADDER ─► VCA ─► DC block ─► soft clip
                                           SUB  │              ▲          ▲
                                           NOISE┘     filter env ┘  amp env ┘
         [ everything from the oscillators to the VCA runs at OS × 44.1 kHz, then a halfband decimator ]
```

- **Oversampling.** The oscillators produce samples directly at the oversampled rate, so
  nothing is upsampled. A cascade of halfband FIR decimators returns to 44.1 kHz.
  OS = 2 is the default; 4 is a harness option to measure what it buys.
- **Oscillators.** Phase accumulators. Saw and pulse use PolyBLEP; triangle uses PolyBLAMP.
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
    self-oscillation, optional bass compensation, keytracking. The cutoff coefficient is
    computed exactly every 8 samples and ramped in between.
- **Envelopes.** Two ADSRs, exponential segments, attack toward 1.3 and stopped at 1.0, times
  1 ms to 10 s. Retrigger restarts the attack from the current level (no reset to zero).
  Legato skips the retrigger. Env Reset (off by default) drops both envelopes to zero over ~2 ms
  before the attack, so every note hits the same.
- **Voice.** A 16-note stack with last-note priority that returns to the held note. Glide is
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

Page **Modulation**: LFO Rate (Time: 0.05 Hz–1 kHz, the curve as before up to 5 Hz, then bending into audio rate; Tempo: 4 bars–1/32), LFO Wave (Tri, Saw, Square, S&H), Vibrato (±12 st at full),
LFO > Filter (±5 oct at full), LFO Delay (fade-in after each new note, up to ~3 s), **LFO>** (the
LFO on a control from a list, up to its whole range; Shift + turn picks it), **MOD>** (the mod wheel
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
