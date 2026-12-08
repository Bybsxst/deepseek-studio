function seatOf(ctx) {
    const seat = ctx.get('timer');
    if (seat === undefined)
        return undefined;
    return typeof seat.interval === 'function' && typeof seat.timeout === 'function' && typeof seat.debounce === 'function' ? seat : undefined;
}
/**
 * Repeat `callback` every `delayMs` until the returned disposer runs or the
 * fiber disposes.
 * @param ctx - the owning plugin context.
 * @param callback - the repeating work.
 * @param delayMs - the period.
 * @returns the disposer that stops the repetition.
 */
export function repeat(ctx, callback, delayMs) {
    const seat = seatOf(ctx);
    if (seat !== undefined)
        return seat.interval(callback, delayMs);
    const timer = setInterval(callback, delayMs);
    timer.unref?.();
    return () => {
        clearInterval(timer);
    };
}
/**
 * Run `callback` once after `delayMs`, unless the returned disposer runs first
 * or the fiber disposes.
 * @param ctx - the owning plugin context.
 * @param callback - the deferred work.
 * @param delayMs - the delay.
 * @returns the disposer that cancels the pending run.
 */
export function defer(ctx, callback, delayMs) {
    const seat = seatOf(ctx);
    if (seat !== undefined)
        return seat.timeout(callback, delayMs);
    const timer = setTimeout(callback, delayMs);
    timer.unref?.();
    return () => {
        clearTimeout(timer);
    };
}
/**
 * Collapse a burst of calls into one run of `callback`, `delayMs` after the
 * last call, until the trigger is disposed or the fiber disposes.
 * @param ctx - the owning plugin context.
 * @param callback - the coalesced work.
 * @param delayMs - the quiet period.
 * @returns the trigger to call per event and to dispose at teardown.
 */
export function coalesce(ctx, callback, delayMs) {
    const seat = seatOf(ctx);
    if (seat !== undefined) {
        const debounced = seat.debounce(callback, delayMs);
        // The seat returns the debounced function itself, carrying its own
        // disposer; capture that disposer before this wrapper replaces the field.
        const stopSeat = debounced.dispose;
        const trigger = debounced;
        trigger.dispose = () => {
            stopSeat?.call(debounced);
        };
        return trigger;
    }
    let timer;
    const trigger = (() => {
        if (timer !== undefined)
            clearTimeout(timer);
        timer = setTimeout(() => {
            timer = undefined;
            callback();
        }, delayMs);
        timer.unref?.();
    });
    trigger.dispose = () => {
        if (timer !== undefined)
            clearTimeout(timer);
        timer = undefined;
    };
    return trigger;
}
