import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { pluginMarketHealthSource } from '../../../../market-contracts/src/host/plugin-message-source.js';
import { bindHostLocale } from './host-locale.js';
/** The owning suite and key, as the localized parenthetical. */
function originOf(owner, translate) {
    return owner === undefined ? '' : translate('mcpServerOrigin', { suite: owner.suiteId, key: owner.serverKey });
}
/** The trailing "last error" clause, or nothing when the supervisor recorded none. */
function failureOf(problem, translate) {
    const error = problem.observation.error;
    return error === undefined ? '' : translate('mcpServerFailureClause', { error });
}
/**
 * Render one transition in the reader's language.
 * @param event - the transition to describe.
 * @param translate - the host copy resolver.
 * @param now - epoch ms the copy is built at, for the retry countdown.
 * @returns the message body and its collapsed summary.
 */
export function mcpHealthNoticeCopy(event, translate, now) {
    if (event.kind === 'recovered') {
        return {
            text: translate('mcpServerRecovered', { server: event.serverName }),
            summary: translate('mcpServerRecoveredSummary', { server: event.serverName })
        };
    }
    const { problem } = event;
    const params = {
        server: problem.serverName,
        origin: originOf(problem.owner, translate),
        attempt: String(problem.observation.attempt),
        max: String(problem.observation.maxAttempts)
    };
    if (event.kind === 'stopped') {
        return {
            text: translate('mcpServerStopped', { ...params, failure: failureOf(problem, translate) }),
            summary: translate('mcpServerStoppedSummary', params)
        };
    }
    const retryAt = problem.observation.retryAt ?? now;
    return {
        text: translate('mcpServerDegraded', {
            ...params,
            delay: String(Math.max(1, Math.round((retryAt - now) / 1000))),
            failure: failureOf(problem, translate)
        }),
        summary: translate('mcpServerDegradedSummary', params)
    };
}
/**
 * Hand one notice to every eligible live session.
 * @param ctx - context carrying the host agent registry.
 * @param copy - the rendered notice.
 * @param eligible - per-agent delivery filter, when the caller restricts it.
 */
function deliver(ctx, copy, eligible) {
    const registry = ctx.agents;
    if (registry?.list === undefined)
        return;
    let agents;
    try {
        agents = registry.list();
    }
    catch {
        return;
    }
    for (const agent of agents) {
        if (eligible?.(agent) === false)
            continue;
        try {
            agent.inject(createUserMessage({
                content: [{ type: 'text', text: copy.text }],
                source: pluginMarketHealthSource(copy.summary)
            }));
        }
        catch {
            // A session disposing under us cannot take the notice; the others still can.
        }
    }
}
/**
 * Mount the notice delivery on one connection-health source.
 * @param ctx - context carrying the host agent registry.
 * @param events - the transitions to deliver; the monitor's own subscription seam.
 * @param options - language, optional targeting, and clock.
 * @returns the disposer ending the subscription.
 */
export function mountMcpHealthNotices(ctx, events, options) {
    const now = options.now ?? Date.now;
    return events.subscribe(event => {
        deliver(ctx, mcpHealthNoticeCopy(event, bindHostLocale(options.locale()), now()), options.eligible);
    });
}
