/** Per-project on/off switches for the six surfaces the plugin mounts. */
/** The six switchable surfaces, in the order the composer control shows them. */
export declare const SURFACE_TOGGLE_KEYS: readonly ["market", "skills", "commands", "agents", "mcp", "lsp"];
/** One switchable surface. */
export type SurfaceToggleKey = (typeof SURFACE_TOGGLE_KEYS)[number];
/**
 * The persisted toggle state for one workspace. Every key defaults to on: the
 * file only records a project that turned something off, so the common case —
 * no opinion — costs nothing and an absent file means "all surfaces on".
 */
export interface SurfaceToggles {
    market: boolean;
    skills: boolean;
    commands: boolean;
    agents: boolean;
    mcp: boolean;
    lsp: boolean;
}
/** The all-on default applied when a workspace has no recorded opinion. */
export declare const ALL_SURFACES_ON: SurfaceToggles;
/**
 * Read one workspace's toggles from an untrusted record.
 *
 * Unknown keys are dropped and wrong-typed values fall back to on, so a
 * hand-edited or future-shaped file degrades to "the known keys apply" the
 * same way the other state files in this plugin do.
 */
export declare function resolveSurfaceToggles(value: unknown): SurfaceToggles;
