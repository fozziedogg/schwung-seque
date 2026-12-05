/*
 * Keys, scales and pad layouts. Pure, unit-tested with Node.
 *
 * Pads are indexed 0-31 from the bottom-left, 8 per row (row = i >> 3).
 * Layouts follow stock Move (manual, "Keys & Scales"):
 *   4ths      in key: right = next scale degree, up = a fourth higher
 *   Octaves   in key: right = next scale degree, up = an octave higher
 *   Chromatic right = +1 semitone, up = +5; out-of-scale pads stay unlit
 */

export const KEY_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/* The common set for now; Digitone II's 36 come later. Names as Move
 * spells them where Move has the scale, so the Set's scale can be matched. */
export const SCALES = [
    { name: "Major",            steps: [0, 2, 4, 5, 7, 9, 11] },
    { name: "Minor",            steps: [0, 2, 3, 5, 7, 8, 10] },
    { name: "Dorian",           steps: [0, 2, 3, 5, 7, 9, 10] },
    { name: "Phrygian",         steps: [0, 1, 3, 5, 7, 8, 10] },
    { name: "Lydian",           steps: [0, 2, 4, 6, 7, 9, 11] },
    { name: "Mixolydian",       steps: [0, 2, 4, 5, 7, 9, 10] },
    { name: "Locrian",          steps: [0, 1, 3, 5, 6, 8, 10] },
    { name: "Harmonic Minor",   steps: [0, 2, 3, 5, 7, 8, 11] },
    { name: "Melodic Minor",    steps: [0, 2, 3, 5, 7, 9, 11] },
    { name: "Major Pentatonic", steps: [0, 2, 4, 7, 9] },
    { name: "Minor Pentatonic", steps: [0, 3, 5, 7, 10] },
    { name: "Minor Blues",      steps: [0, 3, 5, 6, 7, 10] },
    { name: "Whole Tone",       steps: [0, 2, 4, 6, 8, 10] },
    { name: "Half-whole Dim.",  steps: [0, 1, 3, 4, 6, 7, 9, 10] },
    { name: "Whole-half Dim.",  steps: [0, 2, 3, 5, 6, 8, 9, 11] },
    { name: "Chromatic",        steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
];

export const LAYOUTS = ["4ths", "Octaves", "Chromatic"];
export const LAYOUT_4THS = 0, LAYOUT_OCTAVES = 1, LAYOUT_CHROMATIC = 2;

/* Octave setting: the bottom-left root is C(octave), with 60 = C3. */
export const OCTAVE_MIN = -1, OCTAVE_MAX = 6, OCTAVE_DEFAULT = 3;

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");

/* Index of a scale by name (Move's spelling or close), or -1. */
export function findScale(name) {
    if (!name) return -1;
    const n = norm(name);
    return SCALES.findIndex((s) => norm(s.name) === n);
}

export function isInScale(note, root, scale) {
    return SCALES[scale].steps.includes((((note - root) % 12) + 12) % 12);
}
/* The nearest note in the key and scale (exactly between two: the lower).
 * Gen and Euclid play their stored notes through this, so a scale change
 * moves them without losing what you played (user, 2026-11-27). */
export function snapToScale(note, root, scale) {
    for (let d = 0; d <= 6; d++) {
        if (note - d >= 0 && isInScale(note - d, root, scale)) return note - d;
        if (note + d <= 127 && isInScale(note + d, root, scale)) return note + d;
    }
    return note;
}
export function snapNotes(notes, root, scale) {
    return [...new Set(notes.map((n) => snapToScale(n, root, scale)))].sort((a, b) => a - b);
}
export function isRoot(note, root) { return (((note - root) % 12) + 12) % 12 === 0; }

/*
 * Move notes through the scale by `deg` degrees (knob 1 on a held step).
 * An off-scale note first snaps to the next scale note in that direction.
 * Returns null if any note would leave 0..127.
 */
export function transposeInScale(notes, root, scale, deg) {
    if (deg === 0) return notes.slice();
    const dir = deg > 0 ? 1 : -1;
    const out = [];
    for (const n of notes) {
        let x = n;
        for (let k = 0; k < Math.abs(deg); k++) {
            do { x += dir; } while (x >= 0 && x <= 127 && !isInScale(x, root, scale));
        }
        if (x < 0 || x > 127) return null;
        out.push(x);
    }
    return [...new Set(out)].sort((a, b) => a - b);
}

/* Scale degree d (0 = root, may exceed the scale length or be negative) -> semitones. */
function degreeSemis(steps, d) {
    const n = steps.length;
    const oct = Math.floor(d / n);
    return oct * 12 + steps[d - oct * n];
}

/* How many degrees "up a fourth" is: the first degree at 5 semitones or more.
 * 3 for every 7-note scale; for 5- and 6-note scales the nearest step above. */
function fourthDegrees(steps) {
    const i = steps.findIndex((s) => s >= 5);
    return i < 0 ? steps.length : i;
}

/*
 * The 32 pad notes for a layout. -1 = outside MIDI range (silent, unlit).
 * In-key layouts put the root on the bottom-left pad; Chromatic puts it on
 * the fourth pad of the bottom row, as stock Move does (C3 there in C Major).
 */
export function padNotes(layout, root, scale, octave) {
    const steps = SCALES[scale].steps;
    const base = 12 * (octave + 2) + root;          /* 60 = C3 -> octave 3 */
    const out = new Array(32);
    for (let i = 0; i < 32; i++) {
        const row = i >> 3, col = i & 7;
        let note;
        if (layout === LAYOUT_CHROMATIC) note = base - 3 + row * 5 + col;
        else {
            const rowDeg = layout === LAYOUT_OCTAVES ? steps.length : fourthDegrees(steps);
            note = base + degreeSemis(steps, row * rowDeg + col);
        }
        out[i] = note >= 0 && note <= 127 ? note : -1;
    }
    return out;
}
