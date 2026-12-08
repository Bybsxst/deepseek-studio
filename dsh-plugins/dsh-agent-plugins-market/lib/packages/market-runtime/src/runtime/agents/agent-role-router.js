/** Execute user and installed-suite agent cards through the host subagent service. */
import { readFile } from 'node:fs/promises';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { mountSubagentCatalog } from './subagent-catalog.js';
import { isAbsentPath } from '../../application/fs-probe.js';
import { namedAgentRoles } from './agent-role-names.js';
import { expandPluginPaths } from '../../../../market-catalog/src/index.js';
import { parseAgentRole } from '../../application/agent-roles.js';
import { roleInstructionChannel, startContinuableChild, startOneShotChild } from './subagent-seam.js';
import { mintRoleChildId, requireReservedChild, roleInstructionsError, RoleComposition } from './role-composition.js';
export { parseAgentRole };
export const AGENT_ROLE_TOOL_NAME = 'subagent_role';
/**
 * Absolute delegation-depth cap applied to every role child. The host default is
 * the same value; keeping it explicit preserves the shipped recursion budget.
 */
const MAX_AGENT_ROLE_DEPTH = 3;
/** The parent's effective route, which an unusable child declaration falls back to. */
function parentRouteOf(parent) {
    const agent = parent;
    return agent?.session?.requestHeader?.()?.config ?? agent?.options ?? {};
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
export async function resolveAgentOptions(policy, requested, parent, llm, signal, subject, diagnose) {
    const cardRoute = policy.provider !== undefined && policy.model !== undefined ? { provider: policy.provider, model: policy.model } : undefined;
    if (cardRoute === undefined && (policy.provider !== undefined || policy.model !== undefined)) {
        const declared = [policy.provider, policy.model].filter(value => value !== undefined).join('/');
        diagnose(`agent "${subject}": route "${declared}" needs an exact provider and model pair; it is ignored and the child inherits the parent route`);
    }
    const callRoute = requested.provider !== undefined && requested.model !== undefined ? { provider: requested.provider, model: requested.model } : undefined;
    if (callRoute === undefined && (requested.provider !== undefined || requested.model !== undefined)) {
        const declared = [requested.provider, requested.model].filter(value => value !== undefined).join('/');
        diagnose(`agent "${subject}": the call's route "${declared}" needs an exact provider and model pair; it is ignored`);
    }
    // One value, so a half-specified route can never be forwarded downstream.
    const route = callRoute ?? cardRoute;
    const routeEffort = callRoute === undefined ? policy.reasoningEffort : undefined;
    const effort = requested.reasoningEffort ?? routeEffort;
    if (effort === undefined && route === undefined)
        return undefined;
    const inherited = parentRouteOf(parent);
    const provider = route?.provider ?? inherited.provider;
    const model = route?.model ?? inherited.model;
    if (provider === undefined || model === undefined) {
        /* v8 ignore next 3 -- an effective route is always known once a parent Agent ran a request. */
        if (effort !== undefined)
            diagnose(`agent "${subject}": reasoning effort "${effort}" has no effective route to validate against; it is ignored`);
        return undefined;
    }
    // An explicit route choice starts from the selected model's default effort.
    const effectiveEffort = effort ?? (route === undefined ? inherited.reasoningEffort : undefined);
    try {
        await llm.resolveCallConfig({ provider, model, ...(effectiveEffort === undefined ? {} : { reasoningEffort: effectiveEffort }) }, signal);
    }
    catch (error) {
        signal.throwIfAborted();
        diagnose(`agent "${subject}": route ${provider}/${model} is unusable (${String(error)}); it is ignored and the child inherits the parent route`);
        return undefined;
    }
    // Cancellation raised during the adapter lookup must not create a child.
    signal.throwIfAborted();
    return {
        ...(route ?? {}),
        ...(effort === undefined ? {} : { reasoningEffort: effort })
    };
}
/** Stable summaries; invalid declarations are excluded and transient read failures abort publication. */
export async function agentRoleCatalog(entries, signal, diagnose = () => { }, projectDir) {
    const summaries = [];
    const counts = new Map();
    for (const entry of entries)
        counts.set(entry.name, (counts.get(entry.name) ?? 0) + 1);
    for (const entry of namedAgentRoles(entries)) {
        signal.throwIfAborted();
        if (entry.disabled && entry.selectionEnabled !== true)
            continue;
        if (counts.get(entry.name) !== 1) {
            diagnose(`ambiguous subagent role: ${entry.name}`);
            continue;
        }
        let text;
        try {
            text = entry.rawText ?? (await readFile(entry.path, 'utf8'));
        }
        catch (error) {
            // Only a confirmed disappearance is a normal removal; any other failure
            // aborts the publication instead of publishing a smaller catalog.
            if (!(await isAbsentPath(entry.path)))
                throw error;
            continue;
        }
        let policy;
        try {
            policy = expandPolicyPaths(parseAgentRole(text), entry, projectDir);
        }
        catch (error) {
            diagnose(`${entry.path}: ${String(error)}`);
            continue;
        }
        if (policy.disabled && entry.selectionEnabled !== true)
            continue;
        const description = (policy.description ?? entry.description).replaceAll(/\s+/g, ' ').trim();
        // Advertise a route only when the executor would apply it.
        const exact = policy.provider !== undefined && policy.model !== undefined;
        summaries.push({
            name: entry.callName,
            roleId: entry.name,
            title: policy.title ?? entry.title ?? entry.callName,
            description: description.length <= 500 ? description : `${description.slice(0, 497)}...`,
            ...(exact ? { provider: policy.provider, model: policy.model } : {}),
            ...(policy.reasoningEffort === undefined ? {} : { reasoningEffort: policy.reasoningEffort })
        });
    }
    signal.throwIfAborted();
    return summaries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
/** A suite card carries the same path variables as every other surface its author wrote for. */
function expandPolicyPaths(policy, entry, projectDir) {
    if (entry.suiteRoot === undefined && entry.suiteData === undefined && projectDir === undefined)
        return policy;
    const context = {
        ...(entry.suiteRoot === undefined ? {} : { root: entry.suiteRoot }),
        ...(entry.suiteData === undefined ? {} : { data: entry.suiteData }),
        ...(projectDir === undefined ? {} : { projectDir })
    };
    return {
        ...policy,
        content: expandPluginPaths(policy.content, context),
        ...(policy.title === undefined ? {} : { title: expandPluginPaths(policy.title, context) }),
        ...(policy.description === undefined ? {} : { description: expandPluginPaths(policy.description, context) })
    };
}
/** Read the same declaration for catalog summaries and execution, including inline resources. */
export async function readAgentRole(entry, projectDir) {
    return expandPolicyPaths(parseAgentRole(entry.rawText ?? (await readFile(entry.path, 'utf8'))), entry, projectDir);
}
/** The calling session's directory, which is what a card's `${CLAUDE_PROJECT_DIR}` names. */
export function sessionCwd(parent) {
    const cwd = parent?.session?.header?.cwd;
    return typeof cwd === 'string' && cwd !== '' ? cwd : undefined;
}
/** Resolve one current, enabled role for either host delegation surface. */
export async function resolveRolePolicy(listRoles, agentName, parent) {
    const [entry, ...duplicates] = namedAgentRoles(await listRoles(parent)).filter(candidate => candidate.callName === agentName);
    if (entry === undefined || duplicates.length > 0)
        throw new Error(`agent "${agentName}" is unavailable or ambiguous`);
    if (entry.disabled && entry.selectionEnabled !== true)
        throw new Error(`agent "${agentName}" is disabled`);
    const policy = await readAgentRole(entry, sessionCwd(parent));
    if (policy.disabled && entry.selectionEnabled !== true)
        throw new Error(`agent "${agentName}" is disabled`);
    return { entry, policy };
}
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
export async function requireCurrentRole(listRoles, resolved, parent) {
    const matches = namedAgentRoles(await listRoles(parent)).filter(candidate => candidate.name === resolved.name);
    if (matches.length !== 1 || matches[0].callName !== resolved.callName)
        throw new Error('agent "' + resolved.callName + '" is unavailable');
    const current = matches[0];
    const policy = await readAgentRole(current, sessionCwd(parent));
    if ((current.disabled || policy.disabled) && current.selectionEnabled !== true)
        throw new Error('agent "' + resolved.callName + '" is disabled');
}
/**
 * The composition the section channel needs, or a named refusal.
 *
 * The type requires the field, but the mount reaches the host through a cast and
 * this executor is exported, so the runtime keeps its own guard: a missing
 * composition must refuse rather than silently skip the child's instructions.
 * @param host - the exact live seams this call owns.
 * @param role - role name used in the refusal.
 * @returns the composition to install and reserve with.
 */
function requireRoleComposition(host, role) {
    if (host.roleComposition === undefined)
        throw roleInstructionsError(role, new Error('the role composition is not mounted'));
    return host.roleComposition;
}
/**
 * Run one role child through the requested channel.
 * @param host - the exact live seams this executor owns: tools, llm and subagents.
 * @param mode - which channel the call asked for.
 */
export async function executeAgentRole(host, listRoles, agentName, prompt, parent, requestedRoute, mode, signal, diagnose = () => { }) {
    if (parent === undefined)
        throw new Error(`${AGENT_ROLE_TOOL_NAME} requires a calling agent`);
    if (prompt.trim() === '')
        throw new Error(`${AGENT_ROLE_TOOL_NAME} requires a non-empty prompt`);
    signal.throwIfAborted();
    const { entry, policy } = await resolveRolePolicy(listRoles, agentName, parent);
    const agentOptions = await resolveAgentOptions(policy, requestedRoute, parent, host.llm, signal, agentName, diagnose);
    signal.throwIfAborted();
    // The route lookup awaited the live LLM runtime; prove the role still stands
    // before either channel creates a child.
    await requireCurrentRole(listRoles, entry, parent);
    signal.throwIfAborted();
    // The seam decides the instruction mechanism from the live member spelling, so
    // the request shape and the composition stay one decision.
    const channel = roleInstructionChannel(host.subagents);
    const childId = mintRoleChildId();
    const sectionChannel = channel === 'prompt-section';
    // A section channel composes the child itself. An absent composition refuses
    // here, before the start call, instead of skipping the instructions silently.
    const composition = sectionChannel ? requireRoleComposition(host, agentName) : undefined;
    if (composition !== undefined) {
        composition.requirePersistence(agentName);
    }
    const request = {
        prompt: [{ type: 'text', text: prompt }],
        parent,
        maxDepth: MAX_AGENT_ROLE_DEPTH,
        ...(sectionChannel ? {} : { persona: policy.content }),
        ...(agentOptions === undefined ? {} : { agentOptions })
    };
    composition?.reserve(childId, { roleId: entry.name, role: agentName, persona: policy.content });
    // The composition is keyed by the reserved id, so the host must publish that
    // id. The older line's one-shot start allocates its own identity, which is why
    // the guard is scoped to the channel that composes.
    const requirePublished = (returned) => requireReservedChild(agentName, childId, returned);
    try {
        if (mode === 'continuable') {
            const started = await startContinuableChild(host.subagents, { provider: 'spawn', label: agentName, request, signal, childId });
            if (composition !== undefined) {
                try {
                    requirePublished(started.childId);
                }
                catch (error) {
                    // The child exists, but it is not the one this call reserved, so it
                    // carries no role instructions. The foreground channel releases its run
                    // in the finally below; this channel releases the published child through
                    // the handle its start returned, so no uninstructed child stays resident.
                    await composition.abandon(started.childId, started.release);
                    throw error;
                }
            }
            return { kind: 'continuable', subagentId: started.childId };
        }
        const run = await startOneShotChild(host.subagents, { provider: 'spawn', label: agentName, request, signal, childId });
        try {
            if (composition !== undefined)
                requirePublished(run.runId);
            const result = await run.result;
            if (result.stopReason !== 'completed') {
                const detail = result.diagnostic === undefined ? '' : `: ${result.diagnostic}`;
                throw new Error(`agent "${agentName}" did not complete (${result.stopReason})${detail}`);
            }
            // The registry performs the authoritative lossless snapshot of the child's
            // output blocks on the way out, exactly as the host's own delegation tool does.
            return { kind: 'foreground', runId: run.runId, output: result.output };
        }
        finally {
            await run.dispose();
        }
    }
    catch (error) {
        // A call that fails before or after the start leaves no reservation behind.
        composition?.release(childId);
        throw error;
    }
}
/** Normalize one observation; a bare list means the read completed. */
export function roleSnapshot(observation) {
    return Array.isArray(observation) ? { entries: observation, complete: true } : observation;
}
export function mountAgentRoleTool(ctx, listRoles) {
    const surface = ctx;
    // The role-instruction composition is this mount's own effect: one reservation
    // map and one `agent/created` subscription per mounted role tool. Reads stay
    // live, because the host services may not exist yet when the tool mounts.
    const composition = new RoleComposition(ctx);
    const host = {
        get tools() {
            return surface.tools;
        },
        get llm() {
            return surface.llm;
        },
        get subagents() {
            return surface.subagents;
        },
        roleComposition: composition
    };
    const entries = async (parent) => roleSnapshot(await listRoles(parent)).entries;
    const tool = defineTool({
        name: AGENT_ROLE_TOOL_NAME,
        description: AGENT_ROLE_TOOL_DESCRIPTION,
        parameters: {
            agent: { type: 'string', required: true, description: 'Exact callable role name listed in the current "subagent-catalog" message.' },
            prompt: {
                type: 'string',
                required: true,
                description: "The complete, self-contained task for the role child. It does not share this conversation's context, so include everything it needs: what the task is and why, the relevant files and known findings, the output you expect, and the boundaries of the task."
            },
            provider: {
                type: 'string',
                description: 'Usually omit: the role card’s route applies, or the parent route when the card declares none. Supply together with model to override the route for this one child.'
            },
            model: {
                type: 'string',
                description: 'Usually omit: the role card’s route applies, or the parent route when the card declares none. Supply together with provider to override the route for this one child.'
            },
            reasoning_effort: {
                type: 'string',
                description: 'Usually omit: the card’s effort applies on its route, otherwise the selected model’s default. Supply to override the effort for this one child.'
            },
            run_in_background: {
                type: 'boolean',
                description: 'Defaults to true, the common case: the child runs in the background and you continue. Set false only when your next action depends on the result.'
            }
        },
        output: {
            schema: {
                oneOf: [
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            kind: { type: 'string', required: true, const: 'continuable' },
                            subagentId: { type: 'string', required: true }
                        }
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            kind: { type: 'string', required: true, const: 'foreground' },
                            runId: { type: 'string', required: true },
                            output: { type: 'array', required: true, items: { type: 'json' } }
                        }
                    }
                ]
            },
            render: (_args, value) => [
                {
                    type: 'text',
                    text: value.kind === 'continuable' ? `started subagent ${value.subagentId}` : `subagent ${value.runId} finished`
                }
            ]
        },
        isConcurrencySafe: () => true,
        async execute(args, exec) {
            // The parameter keeps the host tool's name, shape and semantics: only an
            // explicit `false` leaves the durable-child default for a foreground run.
            const mode = args.run_in_background === false ? 'foreground' : 'continuable';
            return executeAgentRole(host, entries, args.agent, args.prompt, exec.agent, {
                ...(args.provider === undefined ? {} : { provider: args.provider }),
                ...(args.model === undefined ? {} : { model: args.model }),
                ...(args.reasoning_effort === undefined ? {} : { reasoningEffort: args.reasoning_effort })
            }, mode, exec.signal, message => ctx.logger?.warn(message));
        }
    });
    const disposeComposition = composition.install();
    let disposeTool;
    let disposeCatalog;
    try {
        disposeTool = host.tools.register(tool);
        disposeCatalog = mountSubagentCatalog(ctx, tool, async (agent, signal) => {
            const observation = roleSnapshot(await listRoles(agent));
            return {
                entries: await agentRoleCatalog(observation.entries, signal, message => ctx.logger?.warn(message), sessionCwd(agent)),
                complete: observation.complete
            };
        });
    }
    catch (error) {
        disposeTool?.();
        disposeComposition();
        throw error;
    }
    return () => {
        disposeCatalog?.();
        disposeTool?.();
        disposeComposition();
    };
} /**
 * The delegation tool's description, in the measured instruction-list shape.
 *
 * Claude Code tool descriptions open with a purpose line, separate a list of
 * usage notes with one blank line, and put lengthy guidance under a `##` section.
 * The skip rule sits in the bullets because that is what gets skimmed.
 */
export const AGENT_ROLE_TOOL_DESCRIPTION = [
    "Delegate one self-contained task to a role child from the session's subagent-catalog. The role's own instructions and its configured model apply, and the child starts without this conversation.",
    '',
    ' - Delegate proactively for self-contained work: exploration whose raw reads would flood this context, a scoped implementation, a review, an analysis you can brief in one prompt. Start independent children together in one message so they run concurrently.',
    " - When no listed role matches, use the host's own delegation tools instead. Never substitute a similarly named role, and do not load a role through a skill or slash command.",
    ' - The call returns a durable subagent id at once and does not block you. A child usually runs for minutes: advance independent work meanwhile, and do not poll it.',
    ' - Leave run_in_background unset. It defaults to true, the common case; set false only when your next action depends on the result and no independent work remains.',
    " - prompt is the child's whole world: it cannot see this conversation, and nothing answers its questions while it runs. It should decide for itself, keep going, and list in its final reply what it chose alone and what it still lacked.",
    ' - Do not duplicate work a child is already doing. With several children at once, give each its own git worktree and name the files it owns in prompt.',
    '',
    "The settlement notice arrives as a user message, not as a tool result. Until it arrives, do not predict its findings or deliver anything that depends on them. When it arrives, verify its assertions against the files and summarize the result to the user: the child's output is not visible to them. Treat its statements about its own configuration the same way, because a child cannot see how its role instructions were installed.",
    '',
    '## Writing the prompt',
    '',
    'Brief the child like a colleague who just walked into the room: it has not seen this conversation, does not know what you tried, and does not know why the task matters. State the task itself, the relevant files and known findings, the output you expect, and the boundaries of the task (research only, or may edit files). Terse command-style prompts produce shallow, generic work.'
].join('\n');
