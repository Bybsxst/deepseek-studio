/**
 * The fiber's timer seat, with a fallback for contexts that carry none.
 *
 * The host mounts `@deepseek-ai/cordis-plugin-timer`, the service named `timer`
 * whose helpers a callback is scheduled through: the timer is cancelled when
 * the fiber that created it disposes, so a plugin cannot leak one past its own
 * teardown. That is the scheduling this module prefers. The service also mixes
 * `interval`, `timeout` and `debounce` into every context as accessors, but
 * Cordis resolves an accessor through its service, so a fiber that does not
 * inject `timer` reads the service instead. The fallback exists for the minimal
 * contexts tests build and for compositions without the timer plugin; it is the
 * one path that has to unref its own handles, so an armed fallback timer never
 * keeps a host process alive on its own.
 *
 * @module runtime/timer-seat
 */
import type { Context } from '@deepseek-ai/cordis';
/**
 * Repeat `callback` every `delayMs` until the returned disposer runs or the
 * fiber disposes.
 * @param ctx - the owning plugin context.
 * @param callback - the repeating work.
 * @param delayMs - the period.
 * @returns the disposer that stops the repetition.
 */
export declare function repeat(ctx: Context, callback: () => void, delayMs: number): () => void;
/**
 * Run `callback` once after `delayMs`, unless the returned disposer runs first
 * or the fiber disposes.
 * @param ctx - the owning plugin context.
 * @param callback - the deferred work.
 * @param delayMs - the delay.
 * @returns the disposer that cancels the pending run.
 */
export declare function defer(ctx: Context, callback: () => void, delayMs: number): () => void;
/** One coalescing trigger: call it per event; dispose drops any pending run. */
export interface CoalescedTrigger {
    /** Record one event, (re)starting the quiet period. */
    (): void;
    /** Drop a pending run. */
    dispose(): void;
}
/**
 * Collapse a burst of calls into one run of `callback`, `delayMs` after the
 * last call, until the trigger is disposed or the fiber disposes.
 * @param ctx - the owning plugin context.
 * @param callback - the coalesced work.
 * @param delayMs - the quiet period.
 * @returns the trigger to call per event and to dispose at teardown.
 */
export declare function coalesce(ctx: Context, callback: () => void, delayMs: number): CoalescedTrigger;
