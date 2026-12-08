/**
 * The AI surfaces that remain: a preset suggestion and a failure explanation.
 *
 * The plugin never invents a model. Both calls run on the deployment's own default model (the
 * same one the harness uses for its auxiliary calls), and the routes exist so the client never
 * holds a provider credential or a prompt. Drafting an artifact inside an editor is gone: the
 * editors are for a person's own text.
 *
 * Nothing here writes to disk: a suggestion and an explanation are text a person reads.
 *
 * @module contracts/ai-draft
 */
import { MARKET_API_PREFIX } from './market.js';
/** The routes this contract owns. */
export const AI_DRAFT_ROUTES = {
    /** Draft one artifact from an intent. POST. */
    draft: `${MARKET_API_PREFIX}ai-draft`,
    /** Suggest a preset selection from an intent and the rows the manager shows. POST. */
    suggestPreset: `${MARKET_API_PREFIX}ai-preset`,
    /** Explain one service failure and name the next step. POST. */
    diagnose: `${MARKET_API_PREFIX}ai-diagnose`
};
/** Bounds every auxiliary call is measured against. */
export const AI_ANSWER_LIMITS = {
    /** Output tokens one answer may spend. */
    maxTokens: 1_500,
    /** Wall-clock milliseconds one call may take. */
    timeoutMs: 60_000
};
/** Bounds every preset suggestion is measured against. */
export const AI_PRESET_LIMITS = {
    /** Characters of intent one request may carry. */
    intentChars: 500,
    /** Rows one browser request may offer the model. */
    candidates: 300,
    /** Catalogue rows the server itself may offer; the scan can hold a thousand. */
    catalogueCandidates: 1_000,
    /** Rows one recommendation actually offers the model, after the intent filters them. */
    modelCandidates: 120,
    /** Rows one suggestion may select. */
    picks: 60,
    /** Output tokens one suggestion may spend. */
    maxTokens: 900,
    /** Milliseconds one suggestion may take. */
    timeoutMs: 60_000
};
/** The services whose failures a reader can ask about. */
export const AI_DIAGNOSE_FACES = ['mcp', 'lsp'];
/** Bounds one explanation is measured against. */
export const AI_DIAGNOSE_LIMITS = {
    /** Characters of reason one request may carry. */
    reasonChars: 600,
    /** Causes one request may carry. */
    causes: 6,
    /** Characters of one cause. */
    causeChars: 300,
    /** Output tokens one explanation may spend. */
    maxTokens: 800,
    /** Milliseconds one explanation may take. */
    timeoutMs: 45_000
};
