import type { ProjectHooks, Suite } from '../../../market-contracts/src/model/types.js';
/**
 * The suites whose session inventory exposes one selectable row per command hook.
 *
 * Project-dimension suites and the user hooks configuration suite are the ones
 * the session window lists hook rows for. An installed suite publishes no
 * individual row, so its hooks stay governed by the parent suite grant.
 * @param suite - the suite to classify.
 * @returns whether this suite's hooks are addressed individually.
 */
export declare function exposesIndividualHooks(suite: Pick<Suite, 'sourceId' | 'id' | 'dimension'>): boolean;
/**
 * Whether one declaration admits any hook under the exact published identities.
 *
 * A stale identity — an event the declaration no longer carries, or a position
 * past the end of its hook list — admits nothing, so a preset saved against an
 * older declaration grants no capability it does not name.
 * @param suite - the suite whose declaration is being projected.
 * @param hooks - the validated declaration, when it has one.
 * @param enabledIds - the session selection's resource ids.
 * @returns whether at least one command hook of the declaration is named.
 */
export declare function admitsAnyHook(suite: Pick<Suite, 'sourceId' | 'id'>, hooks: ProjectHooks | undefined, enabledIds: readonly string[]): boolean;
