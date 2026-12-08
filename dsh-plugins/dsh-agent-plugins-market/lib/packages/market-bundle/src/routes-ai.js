import { AI_DIAGNOSE_FACES, AI_DIAGNOSE_LIMITS, AI_DRAFT_ROUTES, AI_PRESET_LIMITS } from '../../market-contracts/src/contracts/ai-draft.js';
import { isTrustedMutation, requestTrustAuthoritiesOf } from './request-trust.js';
import { routeFailurePayload } from './route-errors.js';
import { readJsonBody, sendJson } from './route-http.js';
/**
 * Whether a failure is the provider refusing the call because of a limit.
 *
 * A quota answer arrives as a provider-specific message with a status in it, so the test is
 * on the words a provider uses rather than on a type: rate limit, usage limit, quota.
 * @param error - what the model call threw.
 * @returns true when the call can succeed later without anything being fixed.
 */
function looksLikeALimit(error) {
    if (!(error instanceof Error))
        return false;
    const text = error.message.toLowerCase();
    return text.includes('429') || text.includes('rate limit') || text.includes('usage limit') || text.includes('quota');
}
/**
 * Mount the draft route.
 * @param ctx - the context whose web server carries the route.
 * @param deps - the service and logger.
 * @returns the disposer that unmounts the route.
 */
export function mountAiDraftRoutes(ctx, deps) {
    const server = ctx.get('webServer');
    if (server === undefined)
        return () => undefined;
    const disposePreset = server.register({
        kind: 'exact',
        path: AI_DRAFT_ROUTES.suggestPreset,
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
            if (typeof body.intent !== 'string' || body.intent.trim().length === 0) {
                sendJson(response, 400, { error: 'say what the preset should be for' });
                return;
            }
            if (body.intent.length > AI_PRESET_LIMITS.intentChars) {
                sendJson(response, 400, { error: 'the request is too long to build a preset from' });
                return;
            }
            // The world comes from whoever owns it: a preset suggestion is a browser's own rows, an
            // install recommendation is the catalogue the server just scanned.
            const candidates = body.purpose === 'install' ? await catalogueCandidates(deps.catalogue, body.intent) : readCandidates(body.candidates);
            if (candidates.length === 0) {
                sendJson(response, 400, { error: 'there is nothing to build a preset from' });
                return;
            }
            try {
                const suggestion = await deps.presets.suggest({
                    intent: body.intent,
                    candidates,
                    ...(body.purpose === 'install' ? { purpose: 'install' } : {}),
                    locale: body.locale === 'en' ? 'en' : 'zh'
                });
                sendJson(response, 200, { ok: true, ...suggestion });
            }
            catch (error) {
                const code = error.code;
                // The same three families as a draft: a configuration, an unusable answer, and a
                // provider that refused the call. The limit keeps its own code so the client can say it
                // in the reader's language instead of echoing the provider's JSON.
                const payload = looksLikeALimit(error)
                    ? { ok: false, code: 'ai-provider-limited', error: 'the model refused the call: ' + String(error.message) }
                    : routeFailurePayload(error, 'ai preset', deps.logger);
                sendJson(response, code === 'ai-timeout'
                    ? 504
                    : code === 'ai-model-unconfigured' || code === 'ai-unavailable'
                        ? 409
                        : code === 'ai-invalid-suggestion' || code === 'ai-empty-selection'
                            ? 422
                            : 502, payload);
            }
        }
    });
    const disposeDiagnose = server.register({
        kind: 'exact',
        path: AI_DRAFT_ROUTES.diagnose,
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
            if (typeof body.face !== 'string' || !AI_DIAGNOSE_FACES.includes(body.face)) {
                sendJson(response, 400, { error: 'unknown service family' });
                return;
            }
            const failure = readFailure(body.failure);
            if (failure === undefined) {
                sendJson(response, 400, { error: 'there is no failure to explain' });
                return;
            }
            try {
                const diagnosis = await deps.diagnose.diagnose({ face: body.face, failure, locale: body.locale === 'en' ? 'en' : 'zh' });
                sendJson(response, 200, { ok: true, ...diagnosis });
            }
            catch (error) {
                const code = error.code;
                const payload = looksLikeALimit(error)
                    ? { ok: false, code: 'ai-provider-limited', error: 'the model refused the call: ' + String(error.message) }
                    : routeFailurePayload(error, 'ai diagnose', deps.logger);
                sendJson(response, code === 'ai-model-unconfigured' || code === 'ai-unavailable' ? 409 : 502, payload);
            }
        }
    });
    return () => {
        disposePreset();
        disposeDiagnose();
    };
}
/**


/**
 * Read the facts one explanation may carry.
 *
 * The shape is rebuilt here rather than trusted: strings are trimmed and truncated to the
 * contract's bounds, and anything else is dropped. A caller therefore cannot make the model
 * read an arbitrarily long or arbitrarily shaped payload.
 * @param value - the request's failure field.
 * @returns the bounded facts, or undefined when nothing identified the failure.
 */
function readFailure(value) {
    if (typeof value !== 'object' || value === null)
        return undefined;
    const raw = value;
    if (typeof raw['state'] !== 'string' || raw['state'].trim() === '')
        return undefined;
    const text = (key, limit) => {
        const field = raw[key];
        if (typeof field !== 'string')
            return undefined;
        const trimmed = field.trim();
        return trimmed === '' ? undefined : trimmed.slice(0, limit);
    };
    const causes = Array.isArray(raw['causes'])
        ? raw['causes']
            .filter((cause) => typeof cause === 'string' && cause.trim() !== '')
            .slice(0, AI_DIAGNOSE_LIMITS.causes)
            .map(cause => cause.trim().slice(0, AI_DIAGNOSE_LIMITS.causeChars))
        : [];
    const mountMs = typeof raw['mountMs'] === 'number' && Number.isFinite(raw['mountMs']) ? raw['mountMs'] : undefined;
    return {
        state: raw['state'].trim().slice(0, 60),
        ...(text('code', 80) === undefined ? {} : { code: text('code', 80) }),
        ...(text('reason', AI_DIAGNOSE_LIMITS.reasonChars) === undefined ? {} : { reason: text('reason', AI_DIAGNOSE_LIMITS.reasonChars) }),
        ...(text('transport', 40) === undefined ? {} : { transport: text('transport', 40) }),
        ...(causes.length === 0 ? {} : { causes }),
        ...(mountMs === undefined ? {} : { mountMs })
    };
}
/**
 * Build the rows an install recommendation chooses from, out of the server's own catalogue.
 *
 * Only suites that are not switched on are offered: already-enabled rows are not candidates for
 * "what should this workspace add". A read failure is a 500-class failure rather than an empty
 * world, because an empty world would blame the reader's sources for a scan that broke.
 *
 * The catalogue carries a thousand suites, and a prompt listing all of them takes the model
 * longer to read than the call may live. The rows the intent's own words touch are offered
 * first, then the rest until the bound: a narrow brief sees a short list, and a broad one
 * still sees the whole choice.
 * @param catalogue - the catalog service.
 * @param intent - the reader's own words, which rank the rows.
 * @returns the rows on offer, capped at the contract's model bound.
 */
async function catalogueCandidates(catalogue, intent) {
    const overview = await catalogue.overview();
    const rows = overview.suites
        .filter(suite => suite.enabled !== true)
        .slice(0, AI_PRESET_LIMITS.catalogueCandidates)
        .map(suite => ({
        id: suite.sourceId + '/' + suite.suiteId,
        label: suite.name,
        ...(suite.description === undefined || suite.description === '' ? {} : { description: suite.description })
    }));
    const wanted = intentWords(intent);
    if (wanted.length === 0)
        return rows.slice(0, AI_PRESET_LIMITS.modelCandidates);
    const scored = rows.map((row, index) => {
        const haystack = (row.label + ' ' + (row.description ?? '') + ' ' + row.id).toLowerCase();
        return { row, index, score: wanted.filter(word => haystack.includes(word)).length };
    });
    const touched = scored.filter(entry => entry.score > 0).sort((left, right) => right.score - left.score || left.index - right.index);
    const rest = rows.filter(row => !touched.some(entry => entry.row === row));
    return [...touched.map(entry => entry.row), ...rest].slice(0, AI_PRESET_LIMITS.modelCandidates);
}
/** The words an intent offers for ranking: its own, plus the two-character slices of a run. */
function intentWords(intent) {
    const words = intent
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter(word => word.length >= 2);
    const cjk = /[\u4e00-\u9fff]/;
    for (const word of [...words]) {
        if (!cjk.test(word))
            continue;
        for (let index = 0; index + 2 <= word.length; index += 1)
            words.push(word.slice(index, index + 2));
    }
    return [...new Set(words)];
}
/**
 * Read the rows a suggestion may choose from.
 *
 * The client sends its own view of the inventory, so the list is bounded and shaped here: an
 * id and a label, at most the contract's cap, with duplicates dropped. The service then checks
 * every answer against exactly this list.
 * @param value - the request's candidates field.
 * @returns the rows on offer, in request order.
 */
function readCandidates(value) {
    if (!Array.isArray(value))
        return [];
    const seen = new Set();
    const rows = [];
    for (const entry of value) {
        if (typeof entry !== 'object' || entry === null)
            continue;
        const id = entry.id;
        const label = entry.label;
        if (typeof id !== 'string' || id === '' || typeof label !== 'string')
            continue;
        if (seen.has(id))
            continue;
        seen.add(id);
        rows.push({ id, label });
        if (rows.length >= AI_PRESET_LIMITS.candidates)
            break;
    }
    return rows;
}
