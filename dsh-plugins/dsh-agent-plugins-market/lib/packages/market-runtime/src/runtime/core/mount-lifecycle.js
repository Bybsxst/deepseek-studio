/**
 * Shared mount lifecycle: the pass queue and the bounded retry schedule that
 * every surface registry runs on top of its own mount/unmount semantics. Which
 * failures are worth retrying stays the surface's own decision; only the timing
 * and the bookkeeping live here.
 */
/** A pass failure reaches the caller's promise, so the queue tail stays usable. */
const swallow = () => undefined;
/** Serializes reconcile passes: each pass starts after the previous one settles. */
export class SerialPassQueue {
    tail = Promise.resolve();
    /** Queue one pass behind the in-flight one, so a disable cannot race an in-flight spawn. */
    run(pass) {
        const run = this.tail.then(pass);
        this.tail = run.then(swallow, swallow);
        return run;
    }
}
/**
 * Bounded retry schedule for a failed mount/unmount. The cap keeps a
 * crash-looping or permanently broken server from consuming attempt budget
 * forever; a key that later mounts is settled by its registry, so the next
 * failure starts from the first delay again.
 */
const RETRY_SCHEDULE_MS = [1_500, 5_000, 15_000, 45_000, 120_000];
const MAX_RETRY_ATTEMPTS = RETRY_SCHEDULE_MS.length;
/** Delayed re-attempts for a mount that is not live yet, keyed by mount key. */
export class RetryScheduler {
    options;
    /** Pending retry timers keyed by mount key, so a teardown can cancel them. */
    timers = new Map();
    /** Attempt count per mount key, dropped when its target stops being retryable. */
    attempts = new Map();
    constructor(options) {
        this.options = options;
    }
    /**
     * Arm the retry for one failed mount, replacing any timer already pending for
     * its key. A target carrying no reason is a deterministic skip rather than a
     * transient failure: it drops that key's budget and cancels its timer.
     */
    schedule(target) {
        const pending = this.timers.get(target.key);
        if (pending !== undefined)
            clearTimeout(pending);
        this.timers.delete(target.key);
        if (target.reason === undefined) {
            this.attempts.delete(target.key);
            return;
        }
        const attempt = (this.attempts.get(target.key) ?? 0) + 1;
        this.attempts.set(target.key, attempt);
        if (attempt > MAX_RETRY_ATTEMPTS) {
            this.options.log(`${target.label}: giving up after ${MAX_RETRY_ATTEMPTS} attempts — ${target.reason}`);
            return;
        }
        const delay = RETRY_SCHEDULE_MS[attempt - 1] ?? RETRY_SCHEDULE_MS[RETRY_SCHEDULE_MS.length - 1];
        const timer = setTimeout(() => {
            this.timers.delete(target.key);
            // Replay the surface's last known input: a retry must not resurrect a
            // server that has since been disabled or uninstalled.
            void this.options.replay().catch(() => { });
        }, delay);
        timer.unref?.();
        this.timers.set(target.key, timer);
    }
    /**
     * Drop one key's budget and its pending timer: its target is live again, so
     * the next failure is a new outage rather than the sixth attempt of an old
     * one. Without this a mount that failed five times across its life could
     * never be retried again, however long it had been healthy in between.
     * @param key - the mount key that just mounted.
     */
    settle(key) {
        const pending = this.timers.get(key);
        if (pending !== undefined)
            clearTimeout(pending);
        this.timers.delete(key);
        this.attempts.delete(key);
    }
    /** Cancel every pending retry and drop all attempt budgets. */
    clear() {
        for (const timer of this.timers.values())
            clearTimeout(timer);
        this.timers.clear();
        this.attempts.clear();
    }
}
