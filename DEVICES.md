# Drum maps and grooves, by hand

Two things the Move and its browser page can't make yet: drum maps for your drum machines, and
grooves of your own. Both are small files you edit on a computer.

## Drum maps

Device profiles are made on the browser page (see the [README](README.md#the-browser-page)). The
one thing it can't do yet is a **drum map**: names and notes for a drum machine's 16 pads, so a USB
track of Type KIT on that device lays its pads out in your order, named on screen (KICK, not
DRUM 1 C1).

Make the device on the page first, then add `drums` to its entry in `devices.json` (beside your
projects, `/data/UserData/schwung/seque/devices.json`): up to 16 `[short name, name, note]`, the
first being the bottom-left pad.

```json
{
  "name": "MY DRUMS",
  "params": [ ... as the page made them ... ],
  "drums": [
    ["BD", "KICK",  36],
    ["SD", "SNARE", 38],
    ["CH", "HAT",   42]
  ]
}
```

To fetch, check and put it back, on a computer:

```sh
scp ableton@move.local:/data/UserData/schwung/seque/devices.json .
node scripts/devices.mjs devices.json      # lists what seque will use and what it skips
scp devices.json ableton@move.local:/data/UserData/schwung/seque/
```

Then reopen seque. The page keeps a drum map when you edit the device there afterwards.

## Grooves

seque has SWING and its own grooves (Shift + Step 7). To add your own from Ableton Live's groove
files, on a computer:

```sh
node scripts/grooves.mjs "<a groove>.agr" ...
```

It writes `grooves/grooves.json` (up to 16 grooves; only Live's XML groove files can be read, and
it says which it skipped), and `scripts/deploy.sh` copies it beside your projects on the Move. Or
copy a `grooves.json` there yourself: `{ "name", "len" (16ths, 1-32), "nud" (timing per 16th, in
24ths of a 16th, -23..23), "vel" (velocity change per 16th, 0 or less) }` for each. Reopen seque
to see the new list. Your grooves are yours: seque ships none of Live's.
