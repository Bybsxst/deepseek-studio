import type { FinishReason, StreamChunk } from '@deepseek-ai/dsh-llm';
/** The host seams this module reads; every one is optional at composition. */
export interface AuxiliaryCallHost {
    get?(name: string): unknown;
}
/** The LLM service surface these calls use. */
export interface AuxiliaryLlm {
    stream(options: unknown): AsyncIterable<StreamChunk>;
    /** Validates an explicit effort against the exact model, rejecting unsupported ones. */
    resolveCallConfig?(config: {
        provider: string;
        model: string;
        reasoningEffort?: string;
    }, signal?: AbortSignal): Promise<unknown>;
}
/** The route one call resolved. */
export interface AuxiliaryRoute {
    provider: string;
    model: string;
    /** The effort the deployment's own selection carries, when it names one. */
    reasoningEffort?: string;
}
/**
 * Read the deployment's default model, at call time.
 *
 * Services provision after apply() returns, so a value captured at mount would stay undefined
 * for the life of the process: every call re-reads the selection.
 * @param host - the plugin context, read structurally so tests can pass a stub.
 * @returns the route, or undefined when no model is configured yet.
 */
export declare function readDefaultModelRoute(host: AuxiliaryCallHost): AuxiliaryRoute | undefined;
/**
 * The LLM service these calls stream through.
 * @param host - the plugin context, read structurally.
 * @returns the service, or undefined when the deployment has no model layer at all.
 */
export declare function auxiliaryLlmOf(host: AuxiliaryCallHost): AuxiliaryLlm | undefined;
/**
 * Pick the cheapest reasoning effort the route accepts.
 *
 * Each candidate is offered to the live LLM runtime, which validates it against the exact
 * model: an effort the model cannot do rejects rather than reaching the provider. If every
 * candidate is refused, the deployment's own selection (or the adapter default) is used, so a
 * model that requires reasoning still gets a working call.
 * @param llm - live LLM runtime owning effort validation, when it exposes it.
 * @param route - the resolved provider/model route.
 * @param signal - cancellation for the capability lookups.
 * @returns the effort to send, or undefined to accept the adapter default.
 */
export declare function chooseOffEffort(llm: AuxiliaryLlm, route: AuxiliaryRoute, signal: AbortSignal): Promise<string | undefined>;
/**
 * Translate a terminal finish reason into an auxiliary-call failure.
 * @param finish - the assembled finish reason.
 * @param truncatedMessage - what a token-cap stop means to this caller.
 * @returns the error to throw, or undefined when the stream ended normally.
 */
export declare function auxiliaryFinishError(finish: FinishReason, truncatedMessage: string): Error | undefined;
/**
 * Collect the assistant text from one stream, rejecting on a terminal failure.
 * @param stream - the chunk stream from the LLM service.
 * @param signal - cancellation, checked between chunks.
 * @param truncatedMessage - what a token-cap stop means to this caller.
 * @param options.join - how to join the text blocks; translation wants spaces, drafting none.
 * @param options.emptyMessage - what an empty answer means to this caller; absent accepts one.
 * @returns the assembled assistant text.
 */
export declare function collectAuxiliaryText(stream: AsyncIterable<StreamChunk>, signal: AbortSignal, truncatedMessage: string, options?: {
    join?: string;
    emptyMessage?: string;
}): Promise<string>;
