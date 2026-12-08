import { USER_HOOK_EVENTS, USER_HOOK_LIMITS, USER_HOOKS_ROUTES } from '../../market-contracts/src/contracts/user-hooks.js';
import { appendUserHook } from './application/user-hooks-writer.js';
import { isTrustedMutation, requestTrustAuthoritiesOf } from './request-trust.js';
import { routeFailurePayload } from './route-errors.js';
import { readJsonBody, sendJson } from './route-http.js';
/** The one failure a document can earn that is the reader's to fix. */
const MALFORMED = 'user-hooks-malformed';
/** Mount the user-hooks routes. */
export function mountUserHooksRoutes(ctx, deps) {
    const server = ctx.get('webServer');
    if (server === undefined)
        return () => undefined;
    const readEntry = (body) => {
        if (typeof body.event !== 'string' || !USER_HOOK_EVENTS.includes(body.event))
            return undefined;
        if (typeof body.command !== 'string' || body.command.trim() === '' || body.command.length > USER_HOOK_LIMITS.commandChars)
            return undefined;
        if (Array.from(body.command).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127))
            return undefined;
        if (body.matcher !== undefined && (typeof body.matcher !== 'string' || body.matcher.length > USER_HOOK_LIMITS.matcherChars))
            return undefined;
        return {
            event: body.event,
            command: body.command.trim(),
            ...(typeof body.matcher === 'string' && body.matcher.trim() !== '' ? { matcher: body.matcher.trim() } : {})
        };
    };
    const disposeSave = server.register({
        kind: 'exact',
        path: USER_HOOKS_ROUTES.save,
        handler: async (request, response) => {
            if (request.method !== 'POST') {
                sendJson(response, 405, { error: 'method not allowed' });
                return;
            }
            if (!isTrustedMutation(request, requestTrustAuthoritiesOf(ctx))) {
                sendJson(response, 403, { error: 'untrusted request' });
                return;
            }
            const body = (await readJsonBody(request));
            const entry = readEntry(body);
            if (entry === undefined) {
                sendJson(response, 400, { error: 'the event or the command is not usable' });
                return;
            }
            try {
                const file = await appendUserHook(deps.agentsRoot, entry);
                sendJson(response, 200, { ok: true, file });
            }
            catch (error) {
                const code = error.code;
                const payload = routeFailurePayload(error, 'user hooks save', deps.logger);
                sendJson(response, code === MALFORMED ? 409 : code === 'user-hooks-duplicate' ? 409 : 500, payload);
            }
        }
    });
    return () => {
        disposeSave();
    };
}
