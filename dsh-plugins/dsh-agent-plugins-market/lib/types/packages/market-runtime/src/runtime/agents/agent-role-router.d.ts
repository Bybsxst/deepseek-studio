import type { Context } from '@deepseek-ai/cordis';
import { type SubagentCatalogEntry } from './subagent-catalog.js';
import { parseAgentRole, type AgentRoleEntry, type AgentRolePolicy } from '../../application/agent-roles.js';
import { type SubagentSeam } from './subagent-seam.js';
import { type RoleChildComposition } from './role-composition.js';
export { parseAgentRole };
export type { AgentRoleEntry, AgentRolePolicy };
/** A declaration that has been through the call-name pass, so it answers exactly one callable name. */
export type NamedAgentRole = AgentRoleEntry & {
    callName: string;
};
export declare const AGENT_ROLE_TOOL_NAME = "subagent_role";
/** Child LLM options this plugin sends; never carries inherited parent values. */
export interface AgentRoleOptions {
    provider?: string;
    model?: string;
    reasoningEffort?: string;
}
/** What the host `ctx.subagents` seam receives for one role delegation. */
export interface AgentRoleDelegation {
    prompt: {
        type: 'text';
        text: string;
    }[];
    parent: unknown;
    maxDepth: number;
    /** Only the older host line still honors this field; the 0.2.1 line gets a prompt section instead. */
    persona?: string;
    agentOptions?: AgentRoleOptions;
}
export interface AgentRoleHost {
    tools: {
        register(definition: unknown): () => void;
    };
    llm: {
        resolveCallConfig(config: {
            provider: string;
            model: string;
            reasoningEffort?: string;
        }, signal?: AbortSignal): Promise<unknown>;
    };
    /** Host subagent seam; the seam module owns every member spelling this plugin drives. */
    subagents: SubagentSeam;
    /**
     * Role-instruction composition. Required, because the section channel cannot
     * compose a role child without it: an absent composition would start an
     * uninstructed child and report success, which is the failure this tool exists
     * to prevent. The runtime refuses too, for a host built outside the compiler's
     * view.
     */
    roleComposition: RoleChildComposition;
}
/**
 * JSON value crossing the tool-result boundary. Declared locally so this plugin
 * keeps its declared host surface: the registry performs the authoritative
 * lossless snapshot of the child's content blocks on the way out.
 */
export type AgentRoleJson = null | boolean | number | string | AgentRoleJson[] | {
    [key: string]: AgentRoleJson;
};
/**
 * The calling Agent as this plugin reads it: the route it would use and the
 * working directory its session carries. One shape covers both reads, so no
 * call site casts the parent for itself. The parent stays opaque to the host
 * call, which receives the Agent itself and derives identity from it.
 */
export interface AgentRoleParent {
    options?: AgentRoleOptions;
    session?: {
        requestHeader?(): {
            config?: AgentRoleOptions;
        } | undefined;
        header?: {
            cwd?: unknown;
        };
    };
}
/**
 * Resolve the child LLM options for one role call.
 *
 * The call's own `provider` + `model` pair wins, and the role card supplies the
 * default when the call names neither. Only an exact pair is applied, and only
 * when the live LLM runtime accepts it; a bare id, a Claude alias, a lone
 * `provider` or an unsupported effort degrades to inheriting the parent route
 * and reports a diagnostic. An explicit route with no explicit effort uses the
 * selected model's default, so a card's effort never leaks onto a route it was
 * not written for.
 * @param policy - the card's parsed routing metadata, used as the default route.
 * @param requested - the route the call itself asked for.
 * @param parent - the calling Agent whose route an unusable declaration falls back to.
 * @param llm - live LLM runtime owning provider, model and effort validation.
 * @param signal - tool-call cancellation signal.
 * @param subject - role name used in diagnostics.
 * @param diagnose - diagnostic sink; degradation is reported, never silent.
 * @returns the options to send, or undefined for pure inheritance.
 */
export declare function resolveAgentOptions(policy: AgentRolePolicy, requested: AgentRoleOptions, parent: unknown, llm: AgentRoleHost['llm'], signal: AbortSignal, subject: string, diagnose: (message: string) => void): Promise<AgentRoleOptions | undefined>;
/** Stable summaries; invalid declarations are excluded and transient read failures abort publication. */
export declare function agentRoleCatalog(entries: AgentRoleEntry[], signal: AbortSignal, diagnose?: (message: string) => void, projectDir?: string): Promise<SubagentCatalogEntry[]>;
/** Read the same declaration for catalog summaries and execution, including inline resources. */
export declare function readAgentRole(entry: AgentRoleEntry, projectDir?: string): Promise<AgentRolePolicy>;
/** The calling session's directory, which is what a card's `${CLAUDE_PROJECT_DIR}` names. */
export declare function sessionCwd(parent: unknown): string | undefined;
/** Resolve one current, enabled role for either host delegation surface. */
export declare function resolveRolePolicy(listRoles: (parent?: unknown) => Promise<AgentRoleEntry[]>, agentName: string, parent: unknown): Promise<{
    entry: NamedAgentRole;
    policy: AgentRolePolicy;
}>;
/**
 * Prove the role this call resolved is still a current, enabled role.
 *
 * Route validation awaits the live LLM runtime, and a global disable or a
 * session selection change can land while that await is in flight. A child
 * created from a role the current catalog no longer authorizes would run
 * instructions that were already revoked, so the catalog is re-read
 * immediately before the spawn and compared by the stable role id parsed from
 * the declaration, never by the display or call name: a role renamed underneath
 * this call cannot be mistaken for the one it resolved.
 * @param listRoles - the same parent-scoped catalog reader the call resolved from.
 * @param resolved - the entry this call resolved before its asynchronous work began.
 * @param parent - the calling agent, so a session-scoped catalog is re-read for that same session.
 * @throws when the role is gone, disabled, ambiguous, or no longer answers its call name.
 */
export declare function requireCurrentRole(listRoles: (parent?: unknown) => Promise<AgentRoleEntry[]>, resolved: NamedAgentRole, parent: unknown): Promise<void>;
/**
 * How one role call reaches a child, carrying the host delegation tool's own
 * two-value semantics: `continuable` is the default, and only an explicit
 * `false` asks for a `foreground` run. A call that passes `true` keeps the
 * default, so one rule covers this tool and the host's `subagent` alike.
 */
export type AgentRoleRunMode = 'continuable' | 'foreground';
/** One role call's outcome, discriminated so the tool can render each channel. */
export type AgentRoleResult = {
    kind: 'continuable';
    subagentId: string;
} | {
    kind: 'foreground';
    runId: string;
    output: AgentRoleJson[];
};
/**
 * Run one role child through the requested channel.
 * @param host - the exact live seams this executor owns: tools, llm and subagents.
 * @param mode - which channel the call asked for.
 */
export declare function executeAgentRole(host: AgentRoleHost, listRoles: (parent?: unknown) => Promise<AgentRoleEntry[]>, agentName: string, prompt: string, parent: unknown, requestedRoute: AgentRoleOptions, mode: AgentRoleRunMode, signal: AbortSignal, diagnose?: (message: string) => void): Promise<AgentRoleResult>;
/**
 * Mount once after tools, llm and subagents are available; the returned disposer belongs to the plugin lifecycle.
 *
 * The delegation contract lives here rather than in the injected catalog: a tool
 * description is present in every request, while the catalog message is
 * re-published whenever roles change, so guidance kept out of the catalog is
 * sent once and stays readable through compaction.
 */
/**
 * One observation of the parent-scoped role source.
 *
 * The complete flag is the discovery contract the host skill registry uses: a
 * reader that could not enumerate every source reports an incomplete
 * observation, and the catalog publisher never replaces a published list from
 * one, because a failed read is not evidence that its roles were removed. A
 * bare entry list is the older protocol and means the read completed.
 */
export interface AgentRoleSnapshot {
    entries: AgentRoleEntry[];
    complete: boolean;
}
/** A role reader answers with entries directly or with an explicit snapshot. */
export type AgentRoleObservation = AgentRoleEntry[] | AgentRoleSnapshot;
/** Normalize one observation; a bare list means the read completed. */
export declare function roleSnapshot(observation: AgentRoleObservation): AgentRoleSnapshot;
export declare function mountAgentRoleTool(ctx: Context, listRoles: (parent?: unknown) => Promise<AgentRoleObservation>): () => void; /**
 * The delegation tool's description, in the measured instruction-list shape.
 *
 * Claude Code tool descriptions open with a purpose line, separate a list of
 * usage notes with one blank line, and put lengthy guidance under a `##` section.
 * The skip rule sits in the bullets because that is what gets skimmed.
 */
export declare const AGENT_ROLE_TOOL_DESCRIPTION: string;
