import { type AuxiliaryCallHost } from '../../../market-translation/src/index.js';
import type { AiPort } from '../application/ai-port.js';
/**
 * Build the host-backed drafting port over one plugin context.
 * @param host - the plugin context.
 * @returns the port the draft service calls.
 */
export declare function createLlmDraftPort(host: AuxiliaryCallHost): AiPort;
