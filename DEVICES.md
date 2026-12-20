# Your own grooves, by hand

The one thing the Move and its browser page can't make yet: grooves of your own. (Device profiles
and drum maps are made on the browser page: see the [README](README.md#the-browser-page).)

## Grooves

seque has SWING and its own grooves (Shift + Step 7). To add your own from Ableton Live's groove
files, on a computer:

```sh
node scripts/grooves.mjs "<a groove>.agr" ...
```

Options go before a file, for that file only: `--velocity 35` (its accents a third as deep),
`--timing 50`, `--name "UK GARAGE"`. The script writes `grooves/grooves.json` (up to 16 grooves; only Live's XML groove files can be read, and
it says which it skipped), and `scripts/deploy.sh` copies it beside your projects on the Move. Or
copy a `grooves.json` there yourself: `{ "name", "len" (16ths, 1-32), "nud" (timing per 16th, in
24ths of a 16th, -23..23), "vel" (velocity change per 16th, 0 or less) }` for each, in a list. Reopen seque
to see the new list. Your grooves are yours: seque ships none of Live's.
