import { type Suite } from '../../../../market-contracts/src/model/types.js';
export declare const USER_HOOKS_SOURCE = "@user-hooks";
export declare const USER_HOOKS_SUITE = "user-hooks";
/**
 * The Agent layout root's hook documents, relative to that root and read in
 * order. Later files merge additively over earlier ones, the same order and
 * semantics the project `.agents` layout applies. The first entry is also the
 * suite's manifest path and the file a suite with no documents is addressed by.
 */
export declare const USER_HOOK_FILES: readonly [string, string];
/** Resolve one Agent-layout-relative hook document against the layout root. */
export declare function userHookPath(agentsRoot: string, file: string): string;
/**
 * Load the user's Agent layout hooks as one synthetic suite.
 *
 * The suite is always built, so one call answers with both the events and the
 * reasons a document was rejected: an absent, malformed, or event-free set of
 * hook files leaves `surfaces.hooks` at 0 and carries the diagnostics.
 * {@link ../application/catalog.ts} merges the suite into the enabled set only
 * when it declares events.
 */
export declare function loadUserHooksSuite(agentsRoot: string): Promise<Suite>;
