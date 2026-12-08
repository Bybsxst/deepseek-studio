import { type SurfaceToggleKey, type SurfaceToggles } from '../../../../market-contracts/src/contracts/surface-toggles.js';
export type FilterFace = SurfaceToggleKey;
export interface ResourceFilters {
    toggles: SurfaceToggles;
    offEntries: Partial<Record<FilterFace, string[]>>;
}
export declare function allFiltersOn(): ResourceFilters;
/** Preserve the existing workspace hash and file location. */
export declare function surfaceTogglesPath(dataRoot: string, workspace: string): string;
export declare function resolveOffEntries(value: unknown): Partial<Record<FilterFace, string[]>>;
/** v1 and v2 share field names. Invalid JSON and access failures still reject. */
export declare function loadResourceFilters(dataRoot: string, workspace: string): Promise<ResourceFilters>;
/**
 * Re-read under the published host file lock, persist once, then return the committed snapshot.
 * The mutation stays synchronous; no runtime refresh or caller callback runs under the file lock.
 */
export declare function mutateResourceFilters(dataRoot: string, workspace: string, mutate: (current: ResourceFilters) => ResourceFilters): Promise<ResourceFilters>;
/** Replace both policy sections as one transaction. */
export declare function saveResourceFilters(dataRoot: string, workspace: string, filters: ResourceFilters): Promise<void>;
