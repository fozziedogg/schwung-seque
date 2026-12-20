/*
 * Your own Dromo presets, on the Move beside the projects: dromo-presets.json,
 * { "user": [{ "name", "state" }] } (state: the whole sound, as a project saves it).
 * Pure: `files` = { read(path) -> text or null, write(path, text) -> bool }.
 */
export function createDromoPresets(files, path) {
    const ok = (x) => !!x && typeof x.name === "string" && typeof x.state === "string" && /(^|;)engine=dfam(;|$)/.test(x.state);
    /* { user, bad }: bad = there is a file but it can't be read (then it isn't written over) */
    function read() {
        let text = null;
        try { text = files.read(path); } catch (_e) { text = null; }
        if (!text) return { user: [], bad: false };
        try { const j = JSON.parse(text); return { user: Array.isArray(j.user) ? j.user.filter(ok) : [], bad: !Array.isArray(j.user) }; } catch (_e) { return { user: [], bad: true }; }
    }
    return {
        load: () => read().user,
        save(user) {
            if (read().bad) return false;
            try { return !!files.write(path, JSON.stringify({ user }, null, 1)); } catch (_e) { return false; }
        },
    };
}
/* the first free USER n */
export function newPresetName(user) {
    let k = 1;
    while (user.some((u) => u.name === "USER " + k)) k++;
    return "USER " + k;
}
export const namedState = (state, name) => state.replace(/;pname=[^;]*/g, "") + ";pname=" + name.replace(/[;|]/g, "");
