const SHARED = "/data/UserData/schwung/shared/";
export async function resolve(spec, ctx, next) {
    if (spec.startsWith(SHARED)) return { url: new URL("./shared/" + spec.slice(SHARED.length), import.meta.url).href, shortCircuit: true };
    return next(spec, ctx);
}
