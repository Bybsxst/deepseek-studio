/**
 * HTTP routes for the project resource window.
 *
 * Same shape as the rest of the market API: reads are plain GETs, every
 * mutation is a same-origin POST that parses, delegates, and serializes. The
 * handlers live in their own module so the main route table stays untouched
 * by the window; the composition root mounts both under one disposer.
 */
import { isTrustedMutation, requestTrustAuthoritiesOf } from './request-trust.js';
import { routeFailurePayload } from './route-errors.js';
import { readJsonBody, sendJson } from './route-http.js';
import { RESOURCE_ROUTES, resolveFavoriteInput } from '../../market-contracts/src/contracts/resource-window.js';
import { SURFACE_TOGGLE_KEYS } from '../../market-contracts/src/contracts/surface-toggles.js';
import { buildResourceWindow } from './application/resource-inventory.js';
/** Mount the resource-window routes; returns the disposer releasing them all. */
export function mountResourceRoutes(hostCtx, deps) {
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
    get(RESOURCE_ROUTES.inventory, async (_request, response) => {
        sendJson(response, 200, await buildResourceWindow(deps));
    });
    post(RESOURCE_ROUTES.setEntry, async (body) => {
        const face = body.face;
        if (typeof face !== 'string' || !SURFACE_TOGGLE_KEYS.includes(face))
            throw new Error('invalid resource face');
        if (typeof body.entryId !== 'string' || body.entryId === '')
            throw new Error('missing entry id');
        if (typeof body.enabled !== 'boolean')
            throw new Error('enabled must be a boolean');
        await deps.setEntry(face, body.entryId, body.enabled);
        return { window: await buildResourceWindow(deps) };
    });
    post(RESOURCE_ROUTES.applyFavorite, async (body) => {
        if (typeof body.id !== 'string' || body.id === '')
            throw new Error('missing favorite id');
        await deps.applyFavorite(body.id);
        return { window: await buildResourceWindow(deps) };
    });
    post(RESOURCE_ROUTES.saveFavorite, async (body) => {
        // The snapshot is read server-side from the live workspace state, so a
        // client cannot store a state it never had.
        const input = resolveFavoriteInput(body);
        if (input === undefined)
            throw new Error('favorite name is required');
        const favoriteId = await deps.saveFavorite(input.name);
        return { window: await buildResourceWindow(deps), favoriteId };
    });
    post(RESOURCE_ROUTES.deleteFavorite, async (body) => {
        if (typeof body.id !== 'string' || body.id === '')
            throw new Error('missing favorite id');
        await deps.deleteFavorite(body.id);
        return { window: await buildResourceWindow(deps) };
    });
    // Follow global: the workspace drops every project-level opinion — no entry
    // filters, all six surface switches back on — and the payload returns the
    // plain installed inventory.
    post(RESOURCE_ROUTES.reset, async () => {
        await deps.resetWorkspace();
        return { window: await buildResourceWindow(deps) };
    });
    return () => {
        for (const dispose of disposers)
            dispose();
    };
}
