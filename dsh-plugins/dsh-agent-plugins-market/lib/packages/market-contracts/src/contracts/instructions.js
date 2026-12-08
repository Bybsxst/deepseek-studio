/**
 * Browser-safe wire records for the workspace instructions page.
 *
 * The page reports the AGENTS.md chain the host injects for one session and
 * rewrites those same files. Discovery, ordering, deduplication and the byte
 * budget belong to `@deepseek-ai/dsh-agent-instructions`; the records here
 * carry that module's own answer so the page cannot disagree with the prompt.
 * @module contracts/instructions
 */
import { MARKET_API_PREFIX } from './market.js';
/** Fixed workspace-instruction HTTP routes. Writes name a candidate, never a path. */
export const INSTRUCTION_ROUTES = {
    /** The chain, the rendered baseline, and the budget. GET. */
    read: `${MARKET_API_PREFIX}instructions`,
    /** Create or replace one candidate. POST. */
    save: `${MARKET_API_PREFIX}instructions/save`,
    /** Remove one candidate. POST. */
    remove: `${MARKET_API_PREFIX}instructions/delete`
};
/** The four project candidate names, in the order the host loads them. */
export const INSTRUCTION_CANDIDATES = ['AGENTS.md', 'CLAUDE.md', 'AGENTS.local.md', 'CLAUDE.local.md'];
/**
 * The only candidate name either user-global root loads. The host reads no
 * `CLAUDE.md` and no local overlay there, so the page never offers one.
 */
export const INSTRUCTION_GLOBAL_CANDIDATE = 'AGENTS.md';
