/**
 * Suggesting a preset from an intent.
 *
 * A preset is a selection, so the answer has to be one: a name, a reason, and the ids the
 * model picked. The model never sees the whole world — only the rows the manager is showing —
 * and every id it answers is checked against that list, because a suggestion that names a row
 * the runtime does not have is worse than no suggestion.
 *
 * @module application/ai-preset
 */
import { type AiPresetCandidate, type AiPresetSuggestion } from '../../../market-contracts/src/contracts/ai-draft.js';
import type { AiPort } from './ai-port.js';
/** What one suggestion needs. */
export interface AiPresetInput {
    intent: string;
    candidates: readonly AiPresetCandidate[];
    /** What the selection is for; see `AiPresetRequest.purpose`. */
    purpose?: 'preset' | 'install';
    locale: 'zh' | 'en';
    signal?: AbortSignal;
}
/** A suggestion failure a caller can act on. */
export type AiPresetFailure = 'ai-invalid-suggestion' | 'ai-empty-selection';
/** The service the route calls. */
export interface AiPresetService {
    /**
     * Suggest one preset.
     * @param input - the intent, the rows on offer, the language and cancellation.
     * @returns the suggestion, with every id checked against the rows on offer.
     */
    suggest(input: AiPresetInput): Promise<AiPresetSuggestion>;
}
/**
 * The prompt one suggestion call sends.
 *
 * The answer contract is stated as a JSON object with three keys and nothing else, because the
 * caller has to read it: prose around it would make the parse a guess. Ids are listed verbatim
 * beside their labels so a pick is a copy, not a recollection.
 * @param intent - what the preset should be for.
 * @param candidates - the rows on offer.
 * @param locale - the language for the name and the reason.
 * @returns the system and user messages.
 */
export declare function buildPresetPrompt(intent: string, candidates: readonly AiPresetCandidate[], locale: 'zh' | 'en', purpose?: 'preset' | 'install'): {
    system: string;
    user: string;
};
/**
 * Read one suggestion out of the model's answer, keeping only ids that were on offer.
 * @param text - the model's raw answer.
 * @param candidates - the rows on offer.
 * @returns the suggestion.
 */
export declare function parsePresetSuggestion(text: string, candidates: readonly AiPresetCandidate[]): AiPresetSuggestion;
/**
 * Compose the suggestion service over a model port.
 * @param port - the model call, or undefined when this deployment has none.
 * @returns the service.
 */
export declare function createAiPresetService(port: AiPort | undefined): AiPresetService;
