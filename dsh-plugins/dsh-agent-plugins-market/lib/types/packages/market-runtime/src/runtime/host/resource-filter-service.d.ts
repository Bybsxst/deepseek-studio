/** One live workspace policy snapshot. Publication follows successful persistence. */
import type { ResourceFace, ResourceFavoriteWire } from '../../../../market-contracts/src/contracts/resource-window.js';
import { type SurfaceToggleKey, type SurfaceToggles } from '../../../../market-contracts/src/contracts/surface-toggles.js';
import { type ResourceFilters } from '../../application/state/workspace-policy.js';
import type { ResourceFavoriteInput } from '../../../../market-contracts/src/contracts/resource-window.js';
export interface ResourceFilterHooks {
    onFiltersChanged(): Promise<void> | void;
    /** Report a change pipeline that outlived the switch budget or failed after the write landed. */
    onPipelineReport?(message: string): void;
}
export declare class ResourceFilterService {
    private readonly dataRoot;
    private readonly hooks;
    private readonly settleMs;
    private filters;
    private readonly workspace;
    private tail;
    /**
     * @param dataRoot - the plugin data root the workspace policy is stored under.
     * @param workspace - the workspace this policy belongs to; empty means memory only.
     * @param hooks - the change pipeline this service schedules and reports on.
     * @param settleMs - how long one write waits for that pipeline before
     *   answering anyway; `0` answers immediately. Resolved from configuration by
     *   the composition root through `resolveSwitchSettleMs`, so this class never
     *   decides a deployment's budget itself.
     */
    constructor(dataRoot: string, workspace: string | undefined, hooks: ResourceFilterHooks, settleMs?: number);
    private enqueue;
    /** Reload shares mutation ordering; an earlier read cannot overwrite a later write. */
    reload(): Promise<void>;
    /** Callers receive detached data, never the owner's mutable snapshot. */
    currentFilters(): ResourceFilters;
    currentToggles(): SurfaceToggles;
    allowsSurface(key: SurfaceToggleKey): boolean;
    allowsEntry(face: ResourceFace, entryId: string): boolean;
    allows(face: ResourceFace, entryId: string): boolean;
    offEntriesOf(face: ResourceFace): string[];
    private mutate;
    /**
     * Wait for the change pipeline this write scheduled, within the switch budget.
     *
     * The write above is the request's durability point: it is on disk and in the
     * published snapshot before this runs, and the pipeline cannot undo it.
     *
     * A pass that settles inside the budget keeps the previous contract: its
     * failure reaches the caller, which is how a broken refresh is reported. A
     * pass still running at the budget does not hold the switch, because it is
     * mounting and unmounting servers and one server can spend its whole startup
     * timeout. Its overrun, and a failure that lands after the answer, are
     * reported instead, and the pass itself is never cancelled.
     */
    private settle;
    /** Report a pipeline failure that arrived after the switch already answered. */
    private reportLateFailure;
    setSurface(key: SurfaceToggleKey, enabled: boolean): Promise<SurfaceToggles>;
    setEntry(face: ResourceFace, entryId: string, enabled: boolean): Promise<ResourceFilters>;
    /** One complete commit and one refresh. Failed refresh does not roll back persisted state. */
    applyFilters(toggles: SurfaceToggles, offEntries: Partial<Record<ResourceFace, string[]>>): Promise<ResourceFilters>;
    favorites(): Promise<ResourceFavoriteWire[]>;
    saveFavorite(input: ResourceFavoriteInput): Promise<ResourceFavoriteWire>;
    deleteFavorite(id: string): Promise<void>;
}
