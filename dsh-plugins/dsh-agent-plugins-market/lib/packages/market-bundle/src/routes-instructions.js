/**
 * HTTP routes for the workspace instructions page.
 *
 * One read and two writes. The read answers for the session named by the
 * `sessionId` query, so the chain it reports is the one that session's model
 * receives; with no session named it answers for the process working directory.
 * Both writes name a candidate (scope, directory, file name) and never a path,
 * so a request can only reach a file the server itself derived from that
 * session's chain.
 *
 * The handlers live here rather than in `routes.ts` so the main table stays
 * readable; the composition root mounts both under one disposer.
 */
import { isTrustedMutation, requestTrustAuthoritiesOf } from './request-trust.js';
import { routeFailurePayload } from './route-errors.js';
import { queryOf, readJsonBody, sendJson } from './route-http.js';
import { isAbsolute } from 'node:path';
import { INSTRUCTION_ROUTES } from '../../market-contracts/src/contracts/instructions.js';
import { readInstructions, saveInstruction, deleteInstruction, userScopeDirectory } from './application/instructions.js';
/** Mount the instruction routes; returns the disposer releasing them all. */
export function mountInstructionRoutes(hostCtx, deps) {
    const host = hostCtx;
    const disposers = [];
    const get = (path, handler) => {
        disposers.push(host.webServer.register({ kind: 'exact', path, handler }));
    };
    const post = (path, handler) => {
        disposers.push(host.webServer.register({
            kind: 'exact',
            path,
            handler: (request, response) => {
                if (!isTrustedMutation(request, requestTrustAuthoritiesOf(hostCtx))) {
                    sendJson(response, 403, { ok: false, error: 'cross-origin request rejected' });
                    return;
                }
                void (async () => {
                    const body = await readJsonBody(request);
                    if (body === undefined) {
                        sendJson(response, 400, { ok: false, error: 'invalid JSON body' });
                        return;
                    }
                    try {
                        const value = await handler(body, request);
                        sendJson(response, 200, { ok: true, ...value });
                    }
                    catch (error) {
                        sendJson(response, 400, routeFailurePayload(error, 'route ' + path, host.logger));
                    }
                })();
            }
        }));
    };
    /**
     * The directory one request answers for: the named session's workspace, or
     * the user's own Agent root when no session is named.
     *
     * The second case is the settings page: it belongs to no workspace, so it must not answer for
     * the directory the harness happens to be started in. Reading the user root keeps the page to
     * the user-level half of the chain instead of reporting a project the reader never chose.
     * An unknown session is a diagnostic, never a quiet fallback to another directory.
     */
    const cwdOf = (request) => {
        const sessionId = queryOf(request).get('sessionId');
        if (sessionId === null || sessionId === '')
            return { cwd: userScopeDirectory(), scope: 'user' };
        const agent = deps.session?.agent(sessionId);
        if (agent === undefined)
            return { error: `no live session "${sessionId}"` };
        const cwd = agent.session.header.cwd;
        if (typeof cwd !== 'string' || !isAbsolute(cwd))
            return { error: `session "${sessionId}" has no absolute workspace` };
        return { cwd, scope: 'all' };
    };
    get(INSTRUCTION_ROUTES.read, async (request, response) => {
        const resolved = cwdOf(request);
        if ('error' in resolved) {
            sendJson(response, 404, { ok: false, error: resolved.error });
            return;
        }
        sendJson(response, 200, await readInstructions(resolved.cwd, deps.limits, resolved.scope));
    });
    post(INSTRUCTION_ROUTES.save, async (body, request) => {
        const resolved = cwdOf(request);
        if ('error' in resolved)
            throw new Error(resolved.error);
        await saveInstruction(resolved.cwd, body, deps.limits);
        return {};
    });
    post(INSTRUCTION_ROUTES.remove, async (body, request) => {
        const resolved = cwdOf(request);
        if ('error' in resolved)
            throw new Error(resolved.error);
        const result = await deleteInstruction(resolved.cwd, body, deps.limits);
        return { aliases: result.aliases, targetIsLink: result.targetIsLink };
    });
    return () => {
        for (const dispose of disposers)
            dispose();
    };
}
