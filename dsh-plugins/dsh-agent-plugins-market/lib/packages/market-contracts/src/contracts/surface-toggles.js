/** Per-project on/off switches for the six surfaces the plugin mounts. */
/** The six switchable surfaces, in the order the composer control shows them. */
export const SURFACE_TOGGLE_KEYS = ['market', 'skills', 'commands', 'agents', 'mcp', 'lsp'];
/** The all-on default applied when a workspace has no recorded opinion. */
export const ALL_SURFACES_ON = {
    market: true,
    skills: true,
    commands: true,
    agents: true,
    mcp: true,
    lsp: true
};
/**
 * Read one workspace's toggles from an untrusted record.
 *
 * Unknown keys are dropped and wrong-typed values fall back to on, so a
 * hand-edited or future-shaped file degrades to "the known keys apply" the
 * same way the other state files in this plugin do.
 */
export function resolveSurfaceToggles(value) {
    const record = (typeof value === 'object' && value !== null ? value : {});
    const out = { ...ALL_SURFACES_ON };
    for (const key of SURFACE_TOGGLE_KEYS) {
        const raw = record[key];
        if (typeof raw === 'boolean')
            out[key] = raw;
    }
    return out;
}
