import type { TranslationProvider } from '../../application/translation/chain.js';
/** The host seams this translator reads; every one is optional at composition. */
export interface TranslatorHost {
    get?(name: string): unknown;
}
/** Ceiling for one call, so a large one cannot ask for an unbounded generation. */
export declare const MAX_OUTPUT_TOKENS_CAP = 4096;
/**
 * The output budget for one call carrying this much source text.
 *
 * Sized from the source rather than from the text count: what a call has to
 * answer is the expansion of the text it was handed, so a batch of one long
 * text and a batch of twenty short ones are budgeted by the same rule.
 * @param sourceChars - characters in the user turn this call will send.
 * @param locale - target language; English uses the larger expansion allowance.
 * @returns the output token ceiling to ask the route for.
 */
export declare function outputTokenBudget(sourceChars: number, locale?: string): number;
/**
 * Build the model-backed provider over one plugin context.
 *
 * Every read is deferred to the call, because the LLM and default-model
 * services provision after apply() returns; a value captured here would stay
 * undefined for the life of the process. available() therefore re-resolves the
 * route on each question, and a deployment with no model configured never
 * queues work nothing can complete.
 * @param host - the plugin context, read structurally so tests can pass a stub.
 * @returns a provider bound to this context.
 */
export declare function createLlmTranslator(host: TranslatorHost): TranslationProvider;
