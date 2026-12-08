import type { Context } from '@deepseek-ai/cordis';
import { type UserMessage } from '@deepseek-ai/dsh-llm';
export interface SubagentCatalogEntry {
    /** Exact execution identity, independent of the human-readable title. */
    name: string;
    /** Durable identity for change detection; never rendered in the model-facing catalog. */
    roleId?: string;
    title: string;
    description: string;
    provider?: string;
    model?: string;
    reasoningEffort?: string;
}
export interface SubagentCatalogSource {
    kind: 'subagent-catalog';
    form: 'catalog';
    update?: true;
    entries: readonly SubagentCatalogEntry[];
    /** Fingerprint of the model-facing guidance, independent of the role entries. */
    guidanceHash?: string;
}
declare module '@deepseek-ai/dsh-llm' {
    interface MessageSourceMap {
        'subagent-catalog': SubagentCatalogSource;
    }
}
/** Structural host contract avoids a second installation of the agent/session runtimes. */
export interface CatalogAgent {
    session: {
        seq: number;
        surface: {
            nodes: readonly number[];
        };
        eventAt(seq: number): {
            type: string;
            seq: number;
            data: unknown;
        } | undefined;
    };
}
export type CatalogStepDecision = {
    kind: 'reject';
} | {
    kind: 'enter';
    messages: UserMessage[];
    startsRequestSeries?: true;
};
export type CatalogStepListener = (payload: {
    agent: CatalogAgent;
    signal: AbortSignal;
}, next: () => Promise<CatalogStepDecision>) => Promise<CatalogStepDecision>;
/**
 * One observation of the roles a session can delegate to.
 *
 * The complete flag is the discovery contract the host skill registry already
 * uses: an observation that could not read every source carries no authority to
 * replace the published list, because a failed read is not evidence that its
 * roles were removed. Only a complete observation may publish, including a
 * complete observation that is genuinely empty.
 */
export interface SubagentCatalogSnapshot {
    entries: readonly SubagentCatalogEntry[];
    complete: boolean;
}
/** A snapshot, or a bare entry list, which the protocol treats as complete. */
export type SubagentCatalogObservation = SubagentCatalogEntry[] | SubagentCatalogSnapshot;
/**
 * Register after the exact tool definition; teardown removes guidance before execution.
 *
 * The snapshot callback follows the host skill registry's provider protocol: it may
 * return the entries directly (meaning a complete read) or an explicit snapshot
 * whose `complete` flag reports whether every source answered.
 */
export declare function mountSubagentCatalog(ctx: Context, tool: {
    name: string;
}, snapshot: (agent: CatalogAgent, signal: AbortSignal) => Promise<SubagentCatalogObservation>): () => void;
/**
 * Model-facing catalog text in the host skill catalog's shape: one sentence, the
 * tagged list, and nothing else. What the list is for, when to delegate, how to
 * brief a child and what its result means belong to the tool description, which
 * every request carries; a catalog that repeated them would spend the same
 * tokens twice and drift from the tool it describes.
 *
 * Role lines carry the callable name and what the role does. The configured route
 * stays in the durable entries for execution and change detection: publishing it
 * would tell the model which model each role runs on without changing what it
 * does.
 */
export declare function renderCatalogText(entries: readonly SubagentCatalogEntry[], update: boolean): string;
