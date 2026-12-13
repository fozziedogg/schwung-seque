/* The plugin's factory macros (src/plugin.c MACRO_FACTORY), for the fake synths of the tests and
 * the previews, so they can't drift from the plugin. */
import { readFileSync } from "node:fs";

export function factoryMacros() {
    const src = readFileSync(new URL("../../src/plugin.c", import.meta.url), "utf8");
    const body = src.slice(src.indexOf("MACRO_FACTORY[NMACROS] = {"), src.indexOf("};", src.indexOf("MACRO_FACTORY[NMACROS] = {")));
    return [...body.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
}

/* the fake synth's macro keys: the factory set, knobs centred / at 0; "factory" and "default" */
export function fakeMacros(vals) {
    const f = factoryMacros();
    for (let i = 1; i <= 8; i++) { vals["macro" + i] = f[i - 1] || ""; vals[`macro${i}_v`] = "0"; }
    return (k, v) => {
        const m = /^macro(\d)(_v)?$/.exec(k);
        if (!m) return v;
        if (!m[2] && v === "factory") { vals[`macro${m[1]}_v`] = "0"; return f[m[1] - 1] || ""; }
        if (m[2] && v === "default") return "0";
        return v;
    };
}
