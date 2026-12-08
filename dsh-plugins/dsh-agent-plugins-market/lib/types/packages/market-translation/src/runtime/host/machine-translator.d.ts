/**
 * The two keyless public machine-translation endpoints, as batch adapters.
 *
 * Both are called by the chain in `application/translation/chain.ts`; the
 * network effect lives here so the chain stays pure orchestration. Each
 * endpoint takes one array and answers with one array in the same order, which
 * is what lets a batch of twenty units travel as a single request.
 *
 * Neither requires registration, a token or a proxy, and that is the whole
 * point of the pair: the market ships translation on by default, with nothing
 * for the operator to configure.
 * @module runtime/host/machine-translator
 */
import type { TranslationProviderId } from '../../../../market-contracts/src/contracts/translation.js';
/** One batch translation over a keyless public endpoint. */
export interface MachineTranslationRequest {
    /** The texts to translate, in the order the answers must come back in. */
    texts: readonly string[];
    /** Target locale id, as the host names it (for example `zh`). */
    locale: string;
    /** Caller cancellation, merged by the chain with this provider's deadline. */
    signal: AbortSignal;
}
/** One batch translation result, tagged with the endpoint that produced it. */
export interface MachineTranslationResult {
    /** The translations, positionally aligned with the request. */
    texts: string[];
    /** The endpoint that answered. */
    provider: TranslationProviderId;
}
/**
 * Translate one batch through Google's public endpoint.
 *
 * The body is the endpoint's own protobuf-JSON envelope: a single triple of
 * texts, source language and target language, tagged `wt_lib` so the answer
 * comes back as a plain array rather than as the widget's HTML payload.
 * @param request - the batch, its target locale and cancellation.
 * @returns the translations and the provider id.
 * @throws when the request fails, the endpoint refuses it, or the answer does not line up.
 */
export declare function googleTranslate(request: MachineTranslationRequest): Promise<MachineTranslationResult>;
/**
 * Translate one batch through Microsoft's public endpoint.
 *
 * The body is the bare string array, and the languages ride the query string.
 * `isEnterpriseClient=false` selects the consumer backend, which is the one
 * that answers without authentication.
 * @param request - the batch, its target locale and cancellation.
 * @returns the translations and the provider id.
 * @throws when the request fails, the endpoint refuses it, or the answer does not line up.
 */
export declare function microsoftTranslate(request: MachineTranslationRequest): Promise<MachineTranslationResult>;
