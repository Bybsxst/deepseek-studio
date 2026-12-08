import type { ExtensionSelection } from '../../../market-contracts/src/contracts/extension-presets.js';
import type { Suite, SuiteSurfaceKey } from '../../../market-contracts/src/model/types.js';
export interface ExtensionSuiteCandidate {
    /** Already installed/local declarations, including parser-validated system prompts and materialized valid markdown lists. */
    suite: Suite;
    /** Evidence from the existing parse owner, not global toggles or an all-true fallback. Unknown/invalid surfaces are false. */
    validSurfaces: Readonly<Record<SuiteSurfaceKey, boolean>>;
}
export interface ExtensionSuiteProjection {
    suite: Suite;
    globalEnabled: boolean;
    globalSurfaces: Record<SuiteSurfaceKey, boolean>;
}
/**
 * Whether one resource id belongs to this suite's own selectable surface.
 *
 * The inventory addresses a suite's children with these exact spellings, so
 * this one predicate decides both "the suite is selected" (the parent id, or
 * any child id for a configuration parent whose card no client renders) and
 * "this child is selected". It is the single derivation point the session
 * selection and the shared reconciler share.
 */
export declare function suiteOwnsResourceId(suite: Pick<Suite, 'sourceId' | 'id'>, resourceId: string): boolean;
/**
 * Project validated declarations without scanning, mounting, or changing global defaults.
 * Callers retain credential, tool-policy and execution checks; this is not shared-service union ownership.
 * Unmaterialized markdown is empty rather than a request for downstream filesystem discovery.
 * Surface counts remain declaration metadata; activeSurfaces and filtered tables govern execution.
 */
export declare function projectExtensionSuites(candidates: readonly ExtensionSuiteCandidate[], selection: ExtensionSelection): ExtensionSuiteProjection[];
