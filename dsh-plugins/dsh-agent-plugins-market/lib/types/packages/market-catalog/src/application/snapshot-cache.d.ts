import type { DiscoveredSuite, SourceRef, Suite, SuiteDimension, SuiteState } from '../../../market-contracts/src/model/types.js';
/** Maximum age of an on-demand read of a mutable user source; managed indexes do not expire. */
export declare const LOCAL_SOURCE_TTL_MS = 30000;
/** A coherent discovered-and-installed view for one catalog dimension. */
export interface CatalogSnapshot {
    revision: number;
    sources: SourceRef[];
    suites: Suite[];
    enabledSuites: Suite[];
    /** Per-source scan diagnostics (sourceId → notes), absent when clean. */
    scanNotes?: Record<string, string[]>;
    /** Earliest mutable-source expiry; deriving another view cannot extend this bound. */
    freshUntil?: number;
}
/** The state and generation counters a snapshot is built and validated against. */
export interface SnapshotHost {
    readonly state: SuiteState;
    readonly userRoot: string;
    readonly dataRoot: string;
    readonly scanProjectLayouts: boolean;
    readonly revision: number;
    readonly scanGeneration: number;
    project(discovered: readonly DiscoveredSuite[], state: SuiteState, dimension: SuiteDimension): Suite[];
}
export declare class SnapshotCache {
    private readonly host;
    private readonly ttls;
    private readonly now;
    private readonly indexes;
    private readonly snapshots;
    private readonly pending;
    private readonly reads;
    private disposed;
    constructor(host: SnapshotHost, ttls: {
        user: number;
        project: number;
    }, now?: () => number);
    /** Market discovery reads managed indexes and observes mutable sources on demand. No read arms a timer. */
    readUserCatalog(): Promise<CatalogSnapshot>;
    /** Runtime declarations include installed suites even when their global enable switch is off. */
    readInstalledCatalog(enabledOnly?: boolean): Promise<CatalogSnapshot>;
    /** Read one coherent project-dimension snapshot for a workspace cwd. */
    readProjectCatalog(cwd: string): Promise<CatalogSnapshot>;
    /** Re-derive policy from source-owned indexes; filesystem discovery is confined to index misses and mutable reads. */
    build(state: SuiteState, dimension: SuiteDimension, dimensionRoot: string, force?: boolean, installedOnly?: boolean): Promise<CatalogSnapshot>;
    private buildSnapshot;
    /** Hold affected-source readers while the mutation owner changes content and rebuilds indexes. */
    changeSources<T>(sourceIds: readonly string[], action: () => Promise<T>): Promise<T>;
    refreshSources(sources: readonly SourceRef[]): Promise<void>;
    /** Drop policy snapshots while keeping content indexes shared by every query. */
    invalidateSnapshots(): void;
    /** Join the discovery reads and durable writes before storage teardown. */
    dispose(): Promise<void>;
    private read;
    private remember;
}
