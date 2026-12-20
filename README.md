# seque

A step sequencer and synthesizer for [Ableton Move](https://www.ableton.com/move/), running as a
[Schwung](https://github.com/charlesvestal/schwung) tool. The main sequencer has 16 assignable tracks and uses the Move's schema to sequence Move's
internal tracks, two types of built-in synthesizers, and external MIDI gear (connected over the Move's USB-A port).  The sequencer brings multiple generative tools, Elektron-inspired conditional trig sequencing, and many performative features.  For sequencing external gear, you can build DEVICE profiles in a web interface that will download your gear's MIDI CC values from the internet and you can configure 8 destinations that can be loaded up on a per track basis.  The two built-in synthesizers are Moog-inspired: Moono (a two-osc/sub mono synth) and Dromo (a semi modular-style percussive synth with its own 8 step sequencer and patch bay).  

> **New in 0.7.0:**
>
> - **Dromo**, a second built-in synth: percussion in the spirit of Moog's DFAM, with its own 8-step
>   sequencer and a patch bay on the pads. See [Dromo](#dromo).
> - **Moono sounds better and does more:** a reworked filter, an FX page with a compressor,
>   a spring reverb and a Dub delay (Dromo has both effects too), looping envelopes, filter FM from noise,
>   note priority, and pages in a new order. Sounds you
>   saved load as before, but some will sound a little different through the new filter.
> - **Multiple UI and screen improvements**
> - **New and improved effects and better clip prevention with bus limiting** 

New to seque? Start with the [user manual](USERMANUAL.md). Every control is in
[CONTROLS.md](CONTROLS.md); your own grooves are in
[DEVICES.md](DEVICES.md); how it's built (and building it) is in [ARCHITECTURE.md](ARCHITECTURE.md). On the Move,
Global Settings > System > Help > Seque has a short version.

## Features

- **Three track types:**
  - **MEL**: a melodic track, in the project's key.
  - **DRUM**: one drum sound. On USB gear and Moono the pads play it at 16 pitches, each with its own
    lane; on Move's tracks it uses the modes below, ignoring the key.
  - **KIT**: 16 drums, a lane each: a Move drum kit, or a USB drum machine with a note per pad.
  - Every drum lane has its own steps or a Euclidean pattern, with accents, rolls and humanize.
- **Six modes** for melodic tracks: Notes, Chords, Arp, Euclid (two voices, pulse or
  polyphonic), Gen (a generated line) and GEARS (two 4-step sequencers driven by four clock
  dividers).
- **Chords:** every pad is a triad in your key. Hold SUS2, SUS4, 6, 7, 9 or ADD9 on the top row,
  alone or together, to change the chord you play; BORROW reaches outside the key. LEAD moves each
  chord smoothly from the last one. Bass, strum, hold and spread are on the knobs.
- **Per step:** velocity, length, nudge, probability, conditions (Elektron style), ratchets, chords; up to 8 pages
  (128 steps) a track.
- **Live:** a Performance page per track (FOLLOW another track's chords, EVOL, SHIZ, a MIDI LFO, beat
  repeat, Fill, a transpose keyboard) and a Session view with global EVOL+ / SHIZ+ / HUM+ and STUTTER.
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
- **Moono:** a built-in Moog-style mono synth any MEL or DRUM track can play (two built-in synth tracks at
  most, Moono and Dromo together).
- **Dromo:** a built-in drum synth with its own 8-step sequencer and patch bay.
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
itself, every step on its sample. Up to two built-in synth tracks at once, Moono and Dromo together.

- **Sound:** two oscillators (saw, square, pulse, triangle and the Minimoog's sharktooth; Osc 2
  also a narrow pulse), a sub and white / pink noise into a ladder filter with drive (Grit or
  Clean); filter FM from Osc 2 or noise; separate amp and filter envelopes, which can loop; an LFO up to audio rate; Age,
  from gentle drift to a synth that badly needs servicing; a stereo delay, Clean or Dub, with a real send for throws; a spring
  reverb; Mono, Duo or Para voicing.
- **Its own screen:** press **Sample** on a MOONO track for its pages (MAIN, ENV, OSC, LFO, FX,
  FILTER, MISC). Pads, steps and transport stay seque's.
- **Modulation:** LFO> and MOD> send the LFO or the mod wheel / pressure to a control you choose.
- **Presets:** a jog click, on its screen or the track's own view, opens MENU: Settings, the factory presets and your own.
- **Per-step values:** hold steps and turn a knob, or record knob moves.
- Saved with the project. It goes straight to Move's output (Move's track volume and effects
  don't touch it, the master volume does; the built-in synths together pass a limiter, so loud moments get quieter instead of
  clipping). Each Moono uses about 5% of the Move's audio time (7% at Quality High), a Dromo about 6%.

## Dromo

Set a track's Output to **DROMO** for an analog-style percussion synth after Moog's DFAM (Drummer From
Another Mother): kicks, toms, hats, zaps, basslines and patterns that mutate as you patch them.

- **Its own sequencer:** 8 steps, each a pitch and a velocity, a knob per step. It follows the song,
  runs free at its own tempo, or locks to a loop of 1 beat to 2 bars. seque's own sequences don't
  play it.
- **Sound:** two oscillators with FM and hard sync, noise, a low-pass / high-pass ladder filter, and
  three decay envelopes (pitch, filter, amp).
- **Patch bay:** hold a source on the pads (an envelope, an oscillator, the velocity or pitch row,
  the LFO...) and press a step button: that's where its cable goes.
- **Extras the hardware doesn't have:** an LFO, drive, a stereo delay (Clean, or Dub: washed out and wobbly,
  each repeat more worn than the last) with a send you can patch, a spring
  reverb in two sizes (shared with Moono), step mutes, swing, and TEMP, which lets you wreck a sound and get it back with one button.
- **22 presets** and an Init, ten of them after the patch sheets in the DFAM's manual, and your own.

The [user manual](USERMANUAL.md#dromo) shows how to play it. Dromo is an independent project, not made
or endorsed by Moog Music; Moog and DFAM are their trademarks.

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
- **Drum pads:** for a drum machine, name its 16 pads and their notes (or start from General MIDI
  drums), so a USB track of Type KIT on it lays them out in your order, named on screen (KICK, not
  DRUM 1 C1).

Profiles are saved in `devices.json` beside your projects.

## License

MIT. See [LICENSE](LICENSE).
