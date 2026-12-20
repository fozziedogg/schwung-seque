/*
 * Screen reader support: what seque shows, made into words for Schwung's
 * screen reader (shared/screen_reader.mjs, spoken on the Move). The screen
 * text is short and upper case ("1/16", "+2", "T3", "66%", "C#3"); this
 * turns it into something a voice reads well ("one sixteenth", "plus 2",
 * "track 3", "66 percent", "C sharp 3"), and a speaker says each change
 * once. Pure.
 */

const FRACTIONS = {
    "1/2": "a half", "1/4": "a quarter", "1/8": "one eighth", "1/16": "one sixteenth", "1/32": "one thirty-second", "1/64": "one sixty-fourth",
    "3/4": "three quarters", "3/8": "three eighths", "3/16": "three sixteenths", "3/32": "three thirty-seconds",
    "5/16": "five sixteenths", "5/32": "five thirty-seconds", "7/16": "seven sixteenths", "7/32": "seven thirty-seconds",
    "1/3": "a third", "2/3": "two thirds", "1/6": "one sixth", "5/6": "five sixths", "1/12": "one twelfth", "5/12": "five twelfths",
    "1/24": "one twenty-fourth", "5/24": "five twenty-fourths", "7/24": "seven twenty-fourths", "11/24": "eleven twenty-fourths",
};
const WORDS = {
    MS: "milliseconds", DB: "decibels", OCT: "octave", OCTS: "octaves", BPM: "B P M", INF: "infinite", ST: "semitones",
    EVOL: "evolve", SHIZ: "shizzle", HUM: "hum", MUT: "mutate", VELO: "velocity", VEL: "velocity", LEN: "length",
    RATCH: "ratchet", PROB: "probability", COND: "condition", NUDG: "nudge", STRM: "strum", ROT: "rotate",
    LFO: "L F O", CC: "C C", USB: "U S B", MEL: "melodic", PERC: "percussion", DIR: "direction", TRNSP: "transpose", KB: "keyboard",
    ARP: "arp", GEN: "gen", POLY: "poly", OFF: "off", ON: "on",
};

/* One screen text as words. */
export function speakable(text) {
    let s = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
    if (!s) return "";
    s = s.replace(/\bT(\d{1,2})\b/g, "track $1");                                   /* T3 */
    s = s.replace(/\bK(\d)\b/g, "knob $1");                                         /* K4 */
    s = s.replace(/\+-/g, "plus or minus ").replace(/±/g, "plus or minus ");
    s = s.replace(/÷\s*(\d+)/g, "divide by $1");
    s = s.replace(/\b(\d+) \/ (\d+)\b/g, "$1 of $2");                                /* hits / steps */
    s = s.replace(/(^|[\s(])([+-]?)(\d+\/\d+)(T|\.)?(?=$|[\s,)])/g, (m, pre, sign, f, mod) => {   /* note values, nudges */
        const w = FRACTIONS[f] || f.replace("/", " over ");
        const signW = sign === "+" ? "plus " : sign === "-" ? "minus " : "";
        return pre + signW + w + (mod === "T" ? " triplet" : mod === "." ? " dotted" : "");
    });
    s = s.replace(/(\d+) \+ (?=(one|a|three|five|seven) )/g, (m, n) => n + (n === "1" ? " beat and " : " beats and "));   /* lengths: "1 + 1/16" */
    s = s.replace(/ \+ /g, " and ").replace(/ > /g, " to ");
    s = s.replace(/\bP(\d)\b/g, "pattern $1").replace(/\bCH\s?(\d+)\b/g, "channel $1");
    s = s.replace(/(\d)(ST|ND|RD|TH)\b/g, (m, d, x) => d + x.toLowerCase());
    s = s.replace(/([A-G])#(-?\d)?/g, (m, n, o) => n + " sharp" + (o !== undefined ? " " + o : ""));   /* note names */
    s = s.replace(/\b([A-G])b(-?\d)\b/g, "$1 flat $2");
    s = s.replace(/(\d)%/g, "$1 percent");
    s = s.replace(/(^|[\s(])\+(\d)/g, "$1plus $2").replace(/(^|[\s(])-(\d)/g, "$1minus $2");
    s = s.replace(/(\d+)-(\d+)/g, "$1 to $2");                                      /* ranges */
    s = s.replace(/\b[A-Z][A-Z']*[A-Z]\b/g, (w) => (WORDS[w] !== undefined ? WORDS[w] : w.toLowerCase()));
    s = s.replace(/\b(\d+) octave\b/g, (m, n) => n + (n === "1" ? " octave" : " octaves"));
    s = s.replace(/[_|]/g, " ").replace(/\s+/g, " ").trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
}

/* Join what changed at once, each part once (a part already said by a longer one is left out). */
export function joinSpoken(parts) {
    const out = [];
    for (const p of parts.map(speakable).filter(Boolean)) {
        const l = p.toLowerCase();
        if (out.some((o) => o.toLowerCase().includes(l))) continue;
        for (let i = out.length - 1; i >= 0; i--) if (l.includes(out[i].toLowerCase())) out.splice(i, 1);
        out.push(p);
    }
    return out.join(", ");
}

/* Says each change once: update(channel, text) per tick for what's on screen
 * (said when it changes, not again while it stays), event(text) for a
 * moment (a toast); flush() sends what gathered, at most every `gap` ms
 * (the last value wins: a knob turned fast is said where it stops). */
export function createSpeaker(send, gap = 150) {
    const shown = new Map();
    let parts = [], lastAt = -Infinity, last = "";
    return {
        update(channel, text) {
            const t = text || "";
            if (shown.get(channel) === t) return;
            shown.set(channel, t);
            if (t) parts = parts.filter((p) => p.channel !== channel).concat([{ channel, text: t }]);
        },
        event(text) { if (text) parts.push({ channel: null, text }); },
        flush(now) {
            if (!parts.length || now - lastAt < gap) return null;
            const said = joinSpoken(parts.map((p) => p.text));
            parts = [];
            if (!said || (said === last && now - lastAt < 1000)) return null;
            last = said; lastAt = now;
            send(said);
            return said;
        },
        reset() { shown.clear(); parts = []; },
    };
}
