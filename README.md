# seque

A 16-track MIDI step sequencer for [Ableton Move](https://www.ableton.com/move/), running as a
[Schwung](https://github.com/charlesvestal/schwung) tool. It plays your USB MIDI gear (through
Move's USB-A port), Move's own four tracks and Moono, a mono synth built into seque, all with
sample-accurate timing from a native DSP plugin. One sequencer for DAW-less gear and Move's
internal tracks alike, with more interesting ways to sequence.  The sequencer tries to emulate the Move's controls as much as possible.

> **Dec 12 2026 update:** a lot has changed, and older projects probably won't load, sorry. The
> main improvements are a better Chord layout (with momentary pad switches for chord types) and
> Moono, my attempt to vibe code a nice simple Moog-like monosynth with stereo delay. It comes with
> seque and you assign a track to it (two at most). Lots of UI and control improvements too. If
> you're enjoying this, please let me know. – Matt

New to seque? Start with the [user manual](USERMANUAL.md). Every control is in
[CONTROLS.md](CONTROLS.md); drum maps and your own grooves are in
[DEVICES.md](DEVICES.md); how it's built (and building it) is in [ARCHITECTURE.md](ARCHITECTURE.md). On the Move,
Global Settings > System > Help > Seque has a short version.

## Features

- **Seven track modes:** Notes, Chords (triads in key, with chord-type pads, voice leading, bass
  and strum), Arp, Euclid (two voices, pulse or polyphonic), Gen (a generated line), GEARS (two
  4-step sequencers driven by four clock dividers) and Drum (Move drum kits lane by lane, with
  Euclidean lanes, accents, rolls and humanize; or any USB drum machine, a note per pad).
- **Per step:** velocity, length, nudge, probability, conditions (Elektron style), ratchets, chords; up to 8 pages
  (128 steps) a track.
- **Live:** a Performance page per track (FOLLOW a chord track, EVOL, SHIZ, a MIDI LFO, beat
  repeat, a transpose keyboard) and a Session view with global EVOL+ / SHIZ+ / HUM+ and STUTTER.
- **Patterns and projects:** 8 patterns per track, up to 32 projects, SWING or a groove on every
  mode, Capture, undo and redo.
- **Recording:** live (overdub or replace, quantize, count-in) or step entry, with a metronome.
- **Key and scale** for the whole project, with in-key pad layouts per track.
- **Clock:** follows Move's or runs its own, and sends MIDI clock to your gear.
- **Move's tracks:** a track on MOVE T1–T4 plays that Move track, and Sample opens Move's own
  editor for it.
- **Pass capture (Shift + Record):** the last loop pass exactly as heard becomes a plain sequence.
- **CC knobs:** 8 per track, named from your device profiles (see [the browser page](#the-browser-page)), and playable by
  the track's MIDI LFO.
- **Moono:** a built-in Moog-style mono synth any track can play.  
- **A browser page** for projects and device profiles, at move.local:7700.  You can load and customize MIDI CC device profiles from midi.guide and store them for recall.
- **Screen reader:** with Schwung's screen reader on, the Move speaks where you are, knob names
  and values, menus and messages.

## Install

Needs Schwung 1.9.4 or newer.

- **Schwung Manager** (the page your Move serves at http://move.local:7700): find Seque in the
  module list and install it.
- **By hand:** download `seque-module.tar.gz` from the [latest release](../../releases/latest) and
  unpack it on the Move into `/data/UserData/schwung/modules/tools/`.

Open it from Schwung's Tools menu. Projects are saved in `/data/UserData/schwung/seque/`.

## Moono

Set a track's Output to **MOONO** (Track settings: Shift + Note/Session) and seque plays the synth
itself, every step on its sample. Up to two MOONO tracks at once.

- **Sound:** two oscillators (saw, square, pulse, triangle and the Minimoog's sharktooth; Osc 2
  also a narrow pulse), a sub and white / pink noise into a ladder filter with drive (Grit or
  Clean); filter FM from Osc 2; separate amp and filter envelopes; an LFO up to audio rate; Age,
  from gentle drift to a synth that badly needs servicing; a stereo delay; Mono, Duo or Para
  voicing.
- **Its own screen:** press **Sample** on a MOONO track for its pages (PLAY, ENV, OSC, MOD, DELAY,
  MACRO). Pads, steps and transport stay seque's.
- **Modulation:** LFO> and MOD> send the LFO or the mod wheel / pressure to a control you choose.
- **Presets:** a jog click opens MENU: Settings, the factory presets and your own.
- **Per-step values:** hold steps and turn a knob, or record knob moves.
- Saved with the project. It goes straight to Move's output (Move's track volume and effects
  don't touch it) and uses about 3% of the Move's audio time each (5% at Quality High).

## The browser page

While seque is open, open **http://move.local:7700** on a computer or phone on the Move's network
and go to the **Tool** tab.

**Projects:** open, rename, duplicate, delete, reorder and create projects. Changes on either side
show on the other.

**Devices:** your device profiles, up to 16. Edit names, CCs, channels, values and the 8 starting
knobs, then **Save to seque**; tracks on that device pick up the changes at once. Deleting a
device puts its tracks back on GENERIC.

**Add from midi.guide** searches [midi.guide](https://midi.guide)'s charts (CC BY-SA 4.0) and turns
one into a profile: names, ranges and choices where the chart gives them, and 8 starting knobs
(cutoff, resonance and envelopes first). The browser fetches the chart, so the computer needs the
internet; the Move doesn't.

- Sections that share CCs are alternatives (an S-4's DISC / TAPE / POLY, a Syntakt's machines and
  FX track), so pick one per profile and make another for the rest.
- Each parameter keeps its section from the chart, and the editor groups by it.
- A row the chart puts on a fixed channel (the S-4's MIX on channel 16) keeps that channel.

Profiles are saved in `devices.json` beside your projects. Drum maps (named pads for a drum
machine) are added by hand for now: see
[DEVICES.md](DEVICES.md).

## License

MIT. See [LICENSE](LICENSE).
