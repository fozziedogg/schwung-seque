/* Stand-in for Schwung's shared/screen_reader.mjs: what would be spoken, kept for the tests. */
export const spoken = [];
export function announce(text) { if (text) spoken.push(text); globalThis.__spoken = spoken; }
