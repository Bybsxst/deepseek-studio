/**
 * Shared mount lifecycle: the pass queue and the bounded retry schedule that
 * every surface registry runs on top of its own mount/unmount semantics. Which
 * failures are worth retrying stays the surface's own decision; only the timing
 * and the bookkeeping live here.
 */
/** Structural `ctx.plugin` handle for one dynamically mounted plugin. */
export interface MountPluginHandle {
    await(): Promise<unknown>;
    dispose(): void | Promise<void>;
}
/** Structural `ctx.plugin` surface for mounting one plugin instance. */
export interface PluginMountContext {
    plugin(plugin: unknown, config: unknown): MountPluginHandle;
}
/** One failed mount offered to the retry schedule. */
export interface RetryTarget {
    /** Mount key; also the retry identity, so a key holds at most one pending timer. */
    key: string;
    /** How the mount is named in log lines, e.g. `suite/server`. */
    label: string;
    /** Why the mount failed; omitted when the failure must not be retried. */
    reason?: string;
}
/** Serializes reconcile passes: each pass starts after the previous one settles. */
export declare class SerialPassQueue {
    private tail;
    /** Queue one pass behind the in-flight one, so a disable cannot race an in-flight spawn. */
    run<T>(pass: () => Promise<T>): Promise<T>;
}
export interface RetrySchedulerOptions {
    /** Re-run the surface's reconcile against its last known input. */
    replay(): Promise<unknown>;
    /** Write one lifecycle log line through the surface's own logger. */
    log(message: string): void;
}
/** Delayed re-attempts for a mount that is not live yet, keyed by mount key. */
export declare class RetryScheduler {
    private readonly options;
    /** Pending retry timers keyed by mount key, so a teardown can cancel them. */
    private readonly timers;
    /** Attempt count per mount key, dropped when its target stops being retryable. */
    private readonly attempts;
    constructor(options: RetrySchedulerOptions);
    /**
     * Arm the retry for one failed mount, replacing any timer already pending for
     * its key. A target carrying no reason is a deterministic skip rather than a
     * transient failure: it drops that key's budget and cancels its timer.
     */
    schedule(target: RetryTarget): void;
    /**
     * Drop one key's budget and its pending timer: its target is live again, so
     * the next failure is a new outage rather than the sixth attempt of an old
     * one. Without this a mount that failed five times across its life could
     * never be retried again, however long it had been healthy in between.
     * @param key - the mount key that just mounted.
     */
    settle(key: string): void;
    /** Cancel every pending retry and drop all attempt budgets. */
    clear(): void;
}
