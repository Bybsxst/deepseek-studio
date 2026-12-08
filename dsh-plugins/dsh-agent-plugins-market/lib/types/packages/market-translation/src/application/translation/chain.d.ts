/**
 * The ordered provider chain: one batch in, the first provider that answers wins.
 *
 * Providers run in the order the composition root hands them over, which is the
 * market's own quality order — the keyless public endpoints first, the user's
 * model last. A provider that fails is remembered for the rest of the process:
 * an unreachable endpoint then costs one timeout per session rather than one
 * per batch, which matters because a blocked network does not refuse the
 * connection, it holds it open until the timeout fires.
 * @module application/translation/chain
 */
import type { TranslationProvider, TranslationProviderId } from '../../../../market-contracts/src/contracts/translation.js';
/** The provider contract lives in the shared contracts; re-exported so chain consumers keep one import. */
export type { TranslationProvider };
/**
 * Per-provider timeout, in chain order.
 *
 * Google is first and shortest because a blocked network makes it hang rather
 * than fail: the whole session should pay that wait at most once. The model
 * gets the longest budget because a generation legitimately takes seconds.
 */
export declare const PROVIDER_TIMEOUT_MS: Record<TranslationProviderId, number>;
/** Clear the circuit breaker. Tests call this between cases. */
export declare function resetCircuitBreaker(): void;
/** Whether a provider has been taken out of the chain by an earlier failure. */
export declare function isTripped(id: TranslationProviderId): boolean;
/**
 * Run one batch through the chain.
 *
 * Every provider failure — a throw, a timeout, a short result — takes that
 * provider out of the chain and moves on to the next. The caller's own
 * cancellation is not a provider failure: it rethrows immediately and leaves
 * the breaker untouched, so a panel that closed does not disable a provider for
 * the rest of the session. Deadline and caller cancellation settle independently
 * of provider cooperation. A late provider result cannot replace the chosen result.
 * @param providers - the ordered chain, best first.
 * @param texts - the batch, already masked.
 * @param locale - target locale id.
 * @param signal - caller cancellation, merged with the per-provider deadline.
 * @param canContinue - live work gate checked before hops and after each result; false cancels without tripping a provider.
 * @returns the translated batch and the provider that produced it.
 * @throws when every provider is unavailable, tripped, or fails.
 */
export declare function runChain(providers: readonly TranslationProvider[], texts: readonly string[], locale: string, signal?: AbortSignal, canContinue?: () => boolean): Promise<{
    texts: string[];
    provider: TranslationProviderId;
}>;
