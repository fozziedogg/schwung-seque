# seque

***DEC 12 2026 update
Have added a lot of changes here and sorry old projects won't load I suspect.  Main improvements are improved Chord layout (with momentary pad switches for different chord types), and Moono - my attempt to vibe code a nice simple Moog-like monosynth with stereo delay.  So it's like a synth that comes with Seque and you assign a track to it (two instances max).  Lots of UI and control improvements.  If you are enjoying this please let me know. - Matt


A 16-track MIDI step sequencer for [Ableton Move](https://www.ableton.com/move/), running as a
[Schwung](https://github.com/charlesvestal/schwung) tool. It plays your USB MIDI gear (through
Move's USB-A port), Move's own four tracks and Moono, a mono synth built into seque, all with
sample-accurate timing from a native DSP plugin. The idea: one sequencer for DAW-less gear and
Move's internal tracks alike, with more interesting ways to sequence.

- **Seven track modes:** Notes, Chords (triads in key, with chord-type pads, voice leading, bass and
  strum), Arp, Euclid (two voices, pulse or polyphonic), Gen (a generated line), GEARS (two 4-step
  sequencers driven by four clock dividers) and Drum (Move drum kits lane by lane, with Euclidean
  lanes, accents, rolls and humanize; or any USB drum machine, each pad a note of its own).
- **Moono, built in:** a Moog-style mono synth any track can play, no MIDI or Schwung slot needed.
- **Per step:** velocity, length, nudge, probability, conditions, ratchets, chords; up to 8 pages
  (128 steps) a track.
- **Live:** a Performance page per track (FOLLOW a chord track's progression, EVOL to evolve notes
  over time, SHIZ for rhythmic variations, a MIDI LFO, beat repeat, a transpose keyboard) and a
  Session view with global EVOL+ / SHIZ+ / HUM+ and STUTTER.
- **Patterns, projects, grooves:** 8 patterns per track, 64 projects, SWING or a groove on every
  mode, recording, Capture, undo.
- **Pass capture (Shift + Record):** the last loop pass exactly as heard (transposes, FOLLOW,
  HUM, EVOL / SHIZ, the LFO, probability rolls, CC knob moves) becomes a plain sequence.
- **CC knobs:** 8 knobs per track for your gear, named from your device profiles, and playable by
  the track's MIDI LFO.
- **Screen reader:** with Schwung's screen reader on, the Move says where you are, each knob's
  name and value, the menus, and every message on screen.

New to seque? Start with the [user manual](USERMANUAL.md). Every control is in
[CONTROLS.md](CONTROLS.md); how it's built is in [ARCHITECTURE.md](ARCHITECTURE.md). On the Move,
Global Settings > System > Help > Seque has a short version.

## Moono, built in

Set a track's Output to **MOONO** (Track settings: Shift + Note/Session) and seque plays a
Moog-style mono synth itself, every step landing on its sample. Up to two MOONO tracks at once.

- **The sound:** two oscillators, a sub and white / pink noise into a ladder filter with drive;
  separate amp and filter envelopes; an LFO from slow sweeps up to audio rate; a stereo delay;
  Mono, Duo or Para voicing.
- **Its own screen:** press **Sample** on a MOONO track for Moono's pages (PLAY, ENV, OSC, MOD,
  DELAY, MACRO), with pictures of what each control does. Pads, steps and transport stay seque's.
- **Modulation:** LFO> and MOD> send the LFO or the mod wheel / pressure to a control of your choice.
- **Presets and settings:** a jog click opens MENU: Settings, then the factory presets and your own.
- **Per-step values:** hold steps and turn a knob, or record knob moves, like Move's automation.
- The sound is saved with the project and goes straight to Move's output (Move's track volume
  and effects don't touch it). Each Moono uses about 3% of the Move's audio time (5% at Quality High).

## Install

Needs Schwung 1.9.4 or newer.

- **Schwung Manager** (the web page your Move serves on port 7700): find Seque in the module
  list and install it.
- **By hand:** download `seque-module.tar.gz` from the
  [latest release](../../releases/latest) and unpack it on the Move into
  `/data/UserData/schwung/modules/tools/`.

Open it from Schwung's Tools menu. Projects are saved in `/data/UserData/schwung/seque/`.

## The browser page

While seque is open, its own page is in Schwung's **Tool** tab: open **http://move.local:7700** on
a computer or phone on the same network as the Move.

- **Projects**: the list in the Move's order (the open one marked). Open, rename, duplicate (the
  open one), delete (click twice; not the open one), reorder (↑ / ↓), and new with a name. Up to
  32 projects. Changes on the Move show on the page, and the page's show on the Move.
- **Devices**: your gear's profiles (below), up to 16. **Add from midi.guide** searches
  [midi.guide](https://midi.guide)'s charts (CC BY-SA 4.0; the browser fetches them from GitHub,
  so the computer needs the internet, the Move doesn't) and turns one into a profile: every CC
  parameter named (a 14-character name, a 4-letter knob name), choices and ranges where the chart
  gives them, its section on the chart, and 8 starting knobs (cutoff, resonance, envelopes first).
  A chart's **sections** come first, ticked: sections that share CCs are alternatives (an S-4's
  DISC / TAPE / POLY, a Syntakt's machines and its FX track), so a profile takes one of them; make
  another profile from the same chart for the others (S4 DISC, S4 TAPE). A row the chart puts on
  a channel ("Channel 16": the S-4's MIX) keeps it. **New device** starts one by hand. Edit names, CCs, channels, values and the 8 knobs, then **Save to seque**: it's
  written to `devices.json` at once, and tracks on that device take its new names. Delete (click
  twice) puts tracks on it back on GENERIC.

## Your gear: `devices.json`

seque comes with two device profiles: **GENERIC** (plain CC numbers) and **MOONO** (its built-in
synth, by name). Your own gear lives in `devices.json` beside the projects,
`/data/UserData/schwung/seque/devices.json`. The browser page (above) writes it; you can also
write it yourself:

```json
{
  "devices": [
    {
      "name": "MY SYNTH",
      "params": [
        ["CUT",  "CUTOFF",    74],
        ["RES",  "RESONANCE", 71],
        ["ATK",  "ATTACK",    73],
        ["MAC1", "MACRO 1",   46, 15]
      ],
      "knobs": ["CUT", "RES", "ATK", "MAC1"],
      "drums": [
        ["BD", "KICK",  36],
        ["SD", "SNARE", 38],
        ["CH", "HAT",   42]
      ]
    }
  ]
}
```

- A parameter is `[short, name, CC]`, or `[short, name, CC, channel]`. The short name (up to 4
  characters) labels the knob grid; the name (up to 14) is the knob screen's. A channel (1-16)
  makes that parameter always go out on that channel, for things like global macros; without
  one it goes on the track's channel.
- `knobs`: the up to 8 parameters a track's CC knobs start on (the rest follow in list order).
- `drums` (optional, for drum machines): up to 16 `[short, name, note]`. A USB track set to
  Type KIT on this device gets its 16 pads laid out in this order, named on screen.
- Optional `"on": "move"`: the device lives in a Move track's slot (a Schwung synth), so it's
  offered for MOVE tracks. Without it, it's USB gear, offered for USB tracks.
- Optional values, as the last item of a parameter (after the CC, or the channel): what its
  values mean, shown on the knob screen instead of 0-127.
  - `{"bi": true}`: centred, shown -64 … +63.
  - `{"min": -24, "max": 24, "unit": "ST"}`: a range, shown in the device's numbers.
  - `{"opts": ["SAW", "SQR", "TRI"]}`: choices (up to 32, 8 characters each), the knob steps one at
    a time; add `"at": [0, 32, 64]` for the CC value of each (from the device's chart), else even
    shares.
  - `"def": 100` (with any of these, or alone): where a new knob starts.
  - `"sec": "FILTER"` (with any of these, or alone): its section on the device's chart; the
    browser page groups the parameters by it.
- Optional `"id"`: what projects remember (default: the name in lower case). Keep it the same if
  you rename a device.
- Up to 16 devices and 128 parameters each. Entries that don't make sense are skipped.

Check a file on a computer with `node scripts/devices.mjs devices.json` (it lists what seque
will use and what it skips), copy it to the Move (a deploy copies `devices/devices.json` only to a
Move that has none, so it never overwrites the page's edits), e.g.
`scp devices.json ableton@move.local:/data/UserData/schwung/seque/`, and reopen seque. Pick the
device in Track settings (Shift + Note/Session) > Device.

A Schwung synth in a Move track's slot can be a device too (mark it `"on": "move"`): set the track's Output to a MOVE track, then Device to it, and the CC knobs and
the LFO's CC play its parameters by name.

## Your grooves: `grooves.json`

seque has SWING and its own grooves (Shift + Step 7). To add your own, put a `grooves.json` in
the same folder: up to 16 grooves of `{ "name", "len" (16ths, 1-32), "nud" (timing per 16th, in
24ths of a 16th, -23..23), "vel" (velocity change per 16th, 0 or less) }`.
`node scripts/grooves.mjs <file.agr> ...` makes one from Ableton Live's XML groove files.

## Build from source

Needs Node 20+ (tests) and Docker (the DSP is built for arm64 Linux, glibc 2.35, as on Move).

```sh
./scripts/build.sh                                  # tests, then dist/seque-module.tar.gz
MOVE_HOST=ableton@move.local ./scripts/deploy.sh    # copy it to your Move
```

`scripts/test.sh` runs the Node and C tests on their own. A tag `vX.Y.Z` matching
`src/module.json` builds a release on GitHub.

Moono's source, tests and tools are in `moono/` (engine `moono/dsp`, plugin `moono/src/plugin.c`,
screen `moono/ui`; `bash moono/scripts/test.sh`). The build copies it into `src/` with
`scripts/sync_moono.sh`: edit `moono/`, never the copies.

## License

MIT. See [LICENSE](LICENSE).
