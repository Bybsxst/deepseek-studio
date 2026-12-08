import type { GitOptions } from '../scanning/git.js';
import { type DiscoveredSuite, type InstalledEntry, type Suite, type SuiteDimension, type SuiteState } from '../../../market-contracts/src/model/types.js';
import type { CatalogPortsOverride } from '../../../market-contracts/src/ports/ports.js';
import { SnapshotCache, type SnapshotHost } from './snapshot-cache.js';
/**
 * Git network tuning, plumbed from the host config to every remote-touching
 * invocation (proxy, `insteadOf` mirrors, timeout, retry). `fallbackTarball`
 * additionally lets a failed GitHub clone fall back to a codeload tarball
 * download through the archive pipeline.
 */
export interface CatalogGitOptions extends GitOptions {
    /** Retry a failed GitHub clone as a codeload tarball download; default false. */
    fallbackTarball?: boolean;
    /** Allow plain-http archive downloads (intranet mirrors); default false. */
    allowHttpArchives?: boolean;
}
/** Dependencies and host callback used by the catalog application module. */
export interface CatalogOptions {
    userRoot: string;
    dataRoot: string;
    /** Shared Agent layout root holding the user's hand-authored resources and service declarations. */
    agentsRoot: string;
    onChanged: () => void | Promise<void>;
    /** Git/archive acquisition tuning. */
    git?: CatalogGitOptions;
    /** Host seams; unwired members fall back to the defaults in `ports.ts`. */
    ports?: CatalogPortsOverride;
    /**
     * Freshness window for cached project-dimension snapshots. The project
     * catalog sits on the skill-list hot path (every provider `list()` call),
     * and its inputs — the project's own files — change only through editor
     * saves; a short window keeps listing cheap without going stale. Defaults
     * to 5 seconds; 0 disables caching.
     */
    projectSnapshotTtlMs?: number;
    /**
     * Freshness window for the cached user-dimension snapshot (defaults to the
     * scan-cache TTL). It bounds how long out-of-band edits to local sources
     * stay invisible; 0 disables snapshot caching. Tests pass a small value so
     * staleness regressions need no real sleeps.
     */
    userSnapshotTtlMs?: number;
    /**
     * How long a switch request waits for the change pipeline it scheduled,
     * already resolved by the composition root through `resolveSwitchSettleMs`.
     * Omitted keeps the built-in default.
     */
    switchSettleMs?: number;
    /**
     * Clock seam for every TTL and window the snapshot cache keeps. Defaults to
     * `Date.now`; a test injects a hand-driven clock so freshness, the scan
     * cache, and the keep-warm window are asserted instead of waited for.
     */
    now?: () => number;
}
/** Key of one install entry in the persisted `installed` record. */
export declare function installKey(sourceId: string, suiteId: string): string;
/**
 * How long an explicit caller waits for the derived refresh before answering
 * anyway. The refresh keeps running; only the wait ends.
 */
export declare const DERIVED_REFRESH_WAIT_MS = 10000;
export declare class CatalogContext implements SnapshotHost {
    private currentState;
    private mutationQueue;
    private currentRevision;
    private currentScanGeneration;
    /**
     * The project-layout switch in effect. The host settings document owns the
     * value and pushes it here on registration and on every change; the initial
     * value is the contract's declared default, which is what the catalog would
     * read from the document before the settings service resolves.
     */
    private scanProjectLayoutsEnabled;
    /** The derived refresh in flight, shared by every change that lands while it runs. */
    private refreshPass;
    /** Whether a change landed after the running pass started; it earns one more pass. */
    private refreshQueued;
    readonly statePath: string;
    readonly userRoot: string;
    readonly dataRoot: string;
    readonly agentsRoot: string;
    readonly git: CatalogGitOptions;
    /** Discovery scans and dimension snapshots derived from {@link state}. */
    readonly snapshots: SnapshotCache;
    /** The clock every TTL and window in this context is measured against. */
    readonly now: () => number;
    private readonly onChanged;
    constructor(options: CatalogOptions);
    get state(): SuiteState;
    /** Bumped by every mutation: a snapshot built at an older revision is never published. */
    get revision(): number;
    /** Bumped by every content-changing mutation: a scan started earlier never repopulates its cache. */
    get scanGeneration(): number;
    /** Whether native project layouts (`.claude/`, `.agents/`) take part in discovery. */
    get scanProjectLayouts(): boolean;
    /** One install entry, or undefined when the suite is not installed. */
    installed(sourceId: string, suiteId: string): InstalledEntry | undefined;
    /** Load persisted user state once at plugin activation. */
    load(): Promise<void>;
    /** Replace the persisted state and write it out. */
    commit(next: SuiteState): Promise<void>;
    /** Apply the host's project-layout switch and invalidate every project snapshot. */
    setScanProjectLayouts(enabled: boolean): Promise<void>;
    /**
     * Apply the install state to freshly discovered suites: enablement, the
     * effective surface toggles, and the lock/install timestamps the market
     * cards report.
     */
    project(discovered: readonly DiscoveredSuite[], state: SuiteState, dimension: SuiteDimension): Suite[];
    /**
     * Publish policy changes and schedule the change pipeline. Content mutations
     * use changeSources separately; state changes reuse the source indexes.
     *
     * The invalidation is synchronous and the refresh is coalesced in the
     * background: resolving here means the state is durable, never that every
     * mount has finished. Callers that must observe the refreshed surfaces await
     * {@link refreshSettled}, whose wait is bounded so one stuck mount cannot
     * hold a request — or the next mutation behind it — open.
     */
    notifyChanged(): Promise<void>;
    /**
     * Resolve once the queued derived refresh finishes, `false` when the deadline
     * elapses first. The refresh itself is never cancelled.
     */
    refreshSettled(deadlineMs?: number): Promise<boolean>;
    /** Queue one derived refresh; a pass already in flight absorbs it. */
    private scheduleRefresh;
    /** Drop every cached dimension snapshot; `increment` advances the revision. */
    invalidateSnapshot(increment: boolean): void;
    /** Invalidate before content changes and publish the index before releasing readers. */
    changeSources<T>(sourceIds: readonly string[], action: () => Promise<T>): Promise<T>;
    /** Serialize one mutation behind every mutation queued before it. */
    enqueue<T>(operation: () => Promise<T>): Promise<T>;
}
