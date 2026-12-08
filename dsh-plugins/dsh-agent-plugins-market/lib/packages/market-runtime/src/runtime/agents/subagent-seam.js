/**
 * Every host subagent member this plugin drives, named by the operation it
 * performs and listed in the order the seam prefers the spellings.
 */
export const SEAM_MEMBER_ALTERNATIVES = {
    oneShotChild: ['start', 'startActivation'],
    continuableChild: ['startContinuable', 'startActivation'],
    drainChildren: ['drainContinuableChildren', 'drainChildren'],
    registerProvider: ['registerProvider']
};
/**
 * Resolve the first live spelling for one operation from the member table.
 *
 * The returned caller applies the member with the seam as its receiver: a host
 * service method reads its own context from `this`, and a detached reference
 * loses it.
 */
function resolveMember(seam, operation) {
    const members = seam;
    for (const name of SEAM_MEMBER_ALTERNATIVES[operation]) {
        const member = members?.[name];
        if (typeof member !== 'function')
            continue;
        const call = (...args) => Reflect.apply(member, seam, args);
        return { name, call };
    }
    return undefined;
}
/** The refusal for a host that exposes no spelling of one operation. */
function missingMember(operation) {
    const alternatives = SEAM_MEMBER_ALTERNATIVES[operation];
    return new Error(`the host subagent service exposes no ${alternatives.join(' or ')} member`);
}
/**
 * Resolve the role-instruction mechanism for the live host line.
 * @param seam - the live `ctx.subagents` service.
 * @returns the mechanism the plugin must use for this host.
 */
export function roleInstructionChannel(seam) {
    return resolveMember(seam, 'continuableChild')?.name === 'startContinuable' ? 'request-persona' : 'prompt-section';
}
/**
 * One activation spec in the newer host's spelling: the child request's fields
 * sit at the top level, and `delivery` states who receives the result.
 * @param input - provider, label, delegation request, and cancellation.
 * @param delivery - parent notification or caller-only result.
 * @returns the spec the activation member accepts.
 */
function activationSpec(input, delivery) {
    const request = (input.request ?? {});
    return {
        ...request,
        provider: input.provider,
        label: input.label,
        signal: input.signal,
        delivery,
        ...(input.childId === undefined ? {} : { childId: input.childId })
    };
}
/**
 * Start one continuable child on whichever start member the host exposes.
 * @param seam - the live `ctx.subagents` service.
 * @param input - provider, label, delegation request, and cancellation.
 * @returns the child identity the host reserved.
 * @throws when the host exposes neither start member.
 */
export function startContinuableChild(seam, input) {
    const resolved = resolveMember(seam, 'continuableChild');
    if (resolved?.name === 'startContinuable')
        return resolved.call(input);
    if (resolved?.name === 'startActivation') {
        return resolved.call(activationSpec(input, 'parent')).then(activation => ({
            childId: activation.childId,
            ...(activation.messageId === undefined ? {} : { messageId: activation.messageId }),
            release: () => activation.dispose()
        }));
    }
    return Promise.reject(missingMember('continuableChild'));
}
/**
 * Start one foreground child on whichever one-shot member the host exposes.
 *
 * The foreground channel stays blocking on both lines, so the caller receives
 * the settled run. The newer activation asks for caller delivery: it sends no
 * parent notice and settles its result after teardown, which is exactly the
 * foreground contract.
 * @param seam - the live `ctx.subagents` service.
 * @param input - provider, label, delegation request, and cancellation.
 * @returns one normalized run carrying the durable child identity.
 * @throws when the host exposes neither one-shot start member.
 */
export function startOneShotChild(seam, input) {
    const resolved = resolveMember(seam, 'oneShotChild');
    if (resolved?.name === 'start') {
        // The older one-shot start reads cancellation from its request object.
        const request = { ...input.request, signal: input.signal };
        return resolved.call(input.provider, request).then(run => ({ runId: run.id, result: run.result, dispose: () => run.dispose() }));
    }
    if (resolved?.name === 'startActivation') {
        return resolved.call(activationSpec(input, 'caller')).then(activation => ({
            runId: activation.childId,
            result: activation.result,
            dispose: () => activation.dispose()
        }));
    }
    return Promise.reject(missingMember('oneShotChild'));
}
/**
 * Release selected resident continuable children on whichever drain member the
 * older host exposes.
 *
 * The activation line has no per-child drain: its service closes whole trees, so
 * a single child is released through the handle {@link startContinuableChild}
 * returns. Callers prefer that handle and fall back here.
 * @param seam - the live `ctx.subagents` service.
 * @param parent - exact live direct parent authorizing the release.
 * @param childIds - durable direct-child ids to release when resident.
 * @throws when the host exposes neither drain member.
 */
export function drainContinuableChildIds(seam, parent, childIds) {
    const resolved = resolveMember(seam, 'drainChildren');
    if (resolved === undefined)
        return Promise.reject(missingMember('drainChildren'));
    return resolved.call(parent, childIds);
}
/**
 * Register one subagent provider on the host service.
 * @param seam - the live `ctx.subagents` service.
 * @param provider - the provider implementation this plugin supplies.
 * @returns the host registration disposer.
 * @throws when the host exposes no provider registry.
 */
export function registerSubagentProvider(seam, provider) {
    const resolved = resolveMember(seam, 'registerProvider');
    if (resolved === undefined)
        throw missingMember('registerProvider');
    return resolved.call(provider);
}
