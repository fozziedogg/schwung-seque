# seque

A 16-track MIDI step sequencer for [Ableton Move](https://www.ableton.com/move/), running as a
[Schwung](https://github.com/charlesvestal/schwung) tool. It plays your USB MIDI gear (through
Move's USB-A port) and Move's own four tracks, with sample-accurate timing from a native DSP plugin.  The idea was to have a sequencer that could control other DAW-less gear in addition to Move's internal tracks, and provide more interesting methods of sequencing.  

- **Seven track modes:** Notes, Chords, Arp, Euclid (two voices - pulse or polyphonic), Gen (a generated
  line), GEARS (two 4-step sequencers driven by four clock dividers) and Drum (Move drum kits,
  lane by lane, with Euclidean lanes, accents, rolls and humanize control; or any USB drum machine, each pad a
  note of its own).
- **Per step:** velocity, length, nudge, probability, conditions, ratchets, chords.
- **Live:** a Performance page per track (FOLLOW a chord track's progression, EVOL (evolve notes over time), SHIZ (rhythmic variations), a MIDI LFO, beat repeat,
  a transpose keyboard) and a Session view with global EVOL+ / SHIZ+ / HUM+ and STUTTER controls.
- **Patterns, projects, grooves:** 8 patterns per track, 64 projects, SWING or a groove on every
  mode, recording, Capture, undo.
- **Pass capture (Shift + Record):** the last loop pass exactly as heard (transposes, FOLLOW / HARM,
  HUM, EVOL / SHIZ, the LFO, probability rolls, CC knob moves) becomes a MIDI only sequence.
- **CC knobs:** 8 knobs per track for your gear, controllable with the track's MIDI LFO
- **Screen reader:** with Schwung's screen reader on, the Move says where you are (track, mode,
  view), each knob's name and value with its units, the menus, and every message on screen.

New to seque? Start with the [user manual](USERMANUAL.md). Every control is in [CONTROLS.md](CONTROLS.md); how it's built is in
[ARCHITECTURE.md](ARCHITECTURE.md). On the Move, Global Settings > System > Help > Seque has a
short version.

## Install

Needs Schwung 1.9.4 or newer.

- **Schwung Manager** (the web page your Move serves on port 7700): find Seque in the module
  list and install it.
- **By hand:** download `seque-module.tar.gz` from the
  [latest release](../../releases/latest) and unpack it on the Move into
  `/data/UserData/schwung/modules/tools/`.

Open it from Schwung's Tools menu. Projects are saved in `/data/UserData/schwung/seque/`.

## Your gear: `devices.json`

seque comes with one device profile, **GENERIC** (plain CC numbers). Add your own gear in a
`devices.json` beside the projects, `/data/UserData/schwung/seque/devices.json`:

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
  Type DRUM on this device gets its 16 pads laid out in this order, named on screen.
- Optional `"id"`: what projects remember (default: the name in lower case). Keep it the same if
  you rename a device.
- Up to 32 devices and 128 parameters each. Entries that don't make sense are skipped.

Check a file on a computer with `node scripts/devices.mjs devices.json` (it lists what seque
will use and what it skips), copy it to the Move, e.g.
`scp devices.json ableton@move.local:/data/UserData/schwung/seque/`, and reopen seque. Pick the
device in Track settings (Shift + Note/Session) > Device.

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

## License

MIT. See [LICENSE](LICENSE).
