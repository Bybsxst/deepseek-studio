/**
 * Explaining one service failure.
 *
 * A failed connector or language server shows a state word, a code, a reason and sometimes a
 * list of causes. Those are the facts a builder could establish; what a reader usually needs
 * next is the step they can take. That is what this asks the model for, and it is the whole
 * scope: an explanation and a next step, never a configuration change.
 *
 * The answer cannot touch anything. It is text in a dialog, and the row keeps the state it
 * had, so a wrong explanation costs a reading, not a working setup.
 *
 * @module application/ai-diagnose
 */
import { type AiDiagnoseFace, type AiDiagnoseFailure, type AiDiagnosis } from '../../../market-contracts/src/contracts/ai-draft.js';
import type { AiPort } from './ai-port.js';
/** What one explanation needs. */
export interface AiDiagnoseInput {
    face: AiDiagnoseFace;
    failure: AiDiagnoseFailure;
    locale: 'zh' | 'en';
    signal?: AbortSignal;
}
/** The service the route calls. */
export interface AiDiagnoseService {
    /**
     * Explain one failure.
     * @param input - the service family, the facts, the language and cancellation.
     * @returns the explanation and the route that produced it.
     */
    diagnose(input: AiDiagnoseInput): Promise<AiDiagnosis>;
}
/**
 * Build the two messages one explanation sends.
 * @param face - the service family.
 * @param failure - the facts the panel established.
 * @param locale - the language the explanation should be written in.
 * @returns the system and user messages.
 */
export declare function buildDiagnosePrompt(face: AiDiagnoseFace, failure: AiDiagnoseFailure, locale: 'zh' | 'en'): {
    system: string;
    user: string;
};
/**
 * Compose the diagnosis service over a model port.
 * @param port - the model call, or undefined when this deployment has none.
 * @returns the service.
 */
export declare function createAiDiagnoseService(port: AiPort | undefined): AiDiagnoseService;
