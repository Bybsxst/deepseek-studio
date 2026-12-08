/**
 * The shared mutable core of one catalog: the persisted state, the serialized
 * mutation queue, the revision and scan generations, and the change pipeline
 * every mutation funnels through.
 *
 * The collaborators receive this object instead of reaching into each other,
 * so the invariants they share — one queue, one generation counter, one
 * notification path — have a single owner.
 */
import { join } from 'node:path';
import { MARKET_SETTINGS_DEFAULTS } from '../../../market-contracts/src/contracts/settings.js';
import { STATE_FILE_NAME } from '../scanning/paths.js';
import { settlesWithin } from './deadline.js';
import { EMPTY_STATE, loadState, saveState } from './state/state-store.js';
import { effectiveSurfaces } from '../../../market-contracts/src/model/types.js';
import { LOCAL_SOURCE_TTL_MS, SnapshotCache } from './snapshot-cache.js';
/** Key of one install entry in the persisted `installed` record. */
export function installKey(sourceId, suiteId) {
    return `${sourceId}/${suiteId}`;
}
/**
 * How long an explicit caller waits for the derived refresh before answering
 * anyway. The refresh keeps running; only the wait ends.
 */
export const DERIVED_REFRESH_WAIT_MS = 10_000;
export class CatalogContext {
    currentState = EMPTY_STATE;
    mutationQueue = Promise.resolve();
    currentRevision = 0;
    currentScanGeneration = 0;
    /**
     * The project-layout switch in effect. The host settings document owns the
     * value and pushes it here on registration and on every change; the initial
     * value is the contract's declared default, which is what the catalog would
     * read from the document before the settings service resolves.
     */
    scanProjectLayoutsEnabled = MARKET_SETTINGS_DEFAULTS.scanProjectLayouts;
    /** The derived refresh in flight, shared by every change that lands while it runs. */
    refreshPass;
    /** Whether a change landed after the running pass started; it earns one more pass. */
    refreshQueued = false;
    statePath;
    userRoot;
    dataRoot;
    agentsRoot;
    git;
    /** Discovery scans and dimension snapshots derived from {@link state}. */
    snapshots;
    /** The clock every TTL and window in this context is measured against. */
    now;
    onChanged;
    constructor(options) {
        this.statePath = join(options.userRoot, STATE_FILE_NAME);
        this.userRoot = options.userRoot;
        this.dataRoot = options.dataRoot;
        this.agentsRoot = options.agentsRoot;
        this.git = options.git ?? {};
        this.onChanged = options.onChanged;
        this.now = options.now ?? Date.now;
        this.snapshots = new SnapshotCache(this, {
            user: options.userSnapshotTtlMs ?? LOCAL_SOURCE_TTL_MS,
            project: options.projectSnapshotTtlMs ?? 5_000
        }, this.now);
    }
    get state() {
        return this.currentState;
    }
    /** Bumped by every mutation: a snapshot built at an older revision is never published. */
    get revision() {
        return this.currentRevision;
    }
    /** Bumped by every content-changing mutation: a scan started earlier never repopulates its cache. */
    get scanGeneration() {
        return this.currentScanGeneration;
    }
    /** Whether native project layouts (`.claude/`, `.agents/`) take part in discovery. */
    get scanProjectLayouts() {
        return this.scanProjectLayoutsEnabled;
    }
    /** One install entry, or undefined when the suite is not installed. */
    installed(sourceId, suiteId) {
        return this.currentState.installed[installKey(sourceId, suiteId)];
    }
    /** Load persisted user state once at plugin activation. */
    async load() {
        this.currentState = await loadState(this.statePath);
        this.invalidateSnapshot(false);
    }
    /** Replace the persisted state and write it out. */
    async commit(next) {
        this.currentState = next;
        await saveState(this.statePath, next);
    }
    /** Apply the host's project-layout switch and invalidate every project snapshot. */
    async setScanProjectLayouts(enabled) {
        if (this.scanProjectLayoutsEnabled === enabled)
            return;
        this.scanProjectLayoutsEnabled = enabled;
        await this.notifyChanged();
    }
    /**
     * Apply the install state to freshly discovered suites: enablement, the
     * effective surface toggles, and the lock/install timestamps the market
     * cards report.
     */
    project(discovered, state, dimension) {
        return discovered.map(suite => {
            const installed = state.installed[installKey(suite.sourceId, suite.id)];
            // Native project layouts (`.claude/`, `.agents/`) are the repository's
            // own files read in place: they carry no install state and stay enabled.
            const enabled = suite.manifest.layout === 'project-native' || installed?.enabled === true;
            return {
                ...suite,
                enabled,
                activeSurfaces: {
                    ...effectiveSurfaces(installed?.surfaces),
                    ...(suite.manifest.layout === 'project-native' ? suite.activeSurfaces : {}),
                    ...(dimension === 'project' ? { lsp: false } : {})
                },
                ...(installed?.lockCommit === undefined ? {} : { lockCommit: installed.lockCommit }),
                ...(installed?.installedAt === undefined ? {} : { installedAt: installed.installedAt })
            };
        });
    }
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
    async notifyChanged() {
        this.invalidateSnapshot(true);
        this.scheduleRefresh();
    }
    /**
     * Resolve once the queued derived refresh finishes, `false` when the deadline
     * elapses first. The refresh itself is never cancelled.
     */
    async refreshSettled(deadlineMs = DERIVED_REFRESH_WAIT_MS) {
        const pass = this.refreshPass;
        return pass === undefined ? true : settlesWithin(pass, deadlineMs);
    }
    /** Queue one derived refresh; a pass already in flight absorbs it. */
    scheduleRefresh() {
        this.refreshQueued = true;
        this.refreshPass ??= (async () => {
            try {
                while (this.refreshQueued) {
                    this.refreshQueued = false;
                    try {
                        await this.onChanged();
                    }
                    catch {
                        // The pipeline owner reports its own stage failures. A rejected
                        // pass must not wedge the queue for every later change.
                    }
                }
            }
            finally {
                this.refreshPass = undefined;
            }
        })();
    }
    /** Drop every cached dimension snapshot; `increment` advances the revision. */
    invalidateSnapshot(increment) {
        if (increment)
            this.currentRevision++;
        this.snapshots.invalidateSnapshots();
    }
    /** Invalidate before content changes and publish the index before releasing readers. */
    async changeSources(sourceIds, action) {
        this.currentScanGeneration++;
        return this.snapshots.changeSources(sourceIds, action);
    }
    /** Serialize one mutation behind every mutation queued before it. */
    enqueue(operation) {
        const result = this.mutationQueue.then(operation, operation);
        this.mutationQueue = result.catch(() => { });
        return result;
    }
}
