/**
 * Optional background refresh of every configured market source.
 *
 * The `autoUpdateSources` setting (default off) turns this on from the
 * plugin-config card. While enabled the updater runs one refresh pass every
 * {@link AUTO_UPDATE_INTERVAL_MS} and then waits again; the first pass runs a
 * full interval after the switch flips, so enabling the feature never starts
 * network traffic as a surprise. A pass that is still running when the next
 * tick arrives is skipped rather than queued. The repetition rides the fiber's
 * timer seat, so it dies with this plugin.
 * @module runtime/source-auto-update
 */
import type { Context } from '@deepseek-ai/cordis';
/** How often the background updater refreshes every source. */
export declare const AUTO_UPDATE_INTERVAL_MS: number;
/** Refresh callback shape: one pass over every configured source. */
export type SourceRefresh = () => Promise<void>;
export declare class SourceAutoUpdater {
    private readonly ctx;
    private readonly refresh;
    private readonly intervalMs;
    private stop;
    /** The pass in flight, or undefined. Disposal joins it, so no write outlives the fiber. */
    private pass;
    constructor(ctx: Context, refresh: SourceRefresh, intervalMs?: number);
    /** Whether a refresh timer is currently armed. */
    get enabled(): boolean;
    /** Arm or disarm the interval; repeated calls with the same state do nothing. */
    setEnabled(enabled: boolean): void;
    /**
     * Disarm the interval, and join a pass that is already running.
     *
     * The disarm is synchronous: no further tick starts after this returns. The
     * returned promise is the pass that was in flight, because that pass
     * refreshes sources — cloning checkouts and committing state under the user
     * root — so an owner that disposes this updater must await it before removing
     * that root or reporting its own teardown complete. A failure inside the pass
     * is reported through the logger and does not reject this promise.
     *
     * @returns fulfillment once no pass is running.
     */
    dispose(): Promise<void>;
    /** Start one pass unless the previous one is still running. */
    private start;
    private run;
}
