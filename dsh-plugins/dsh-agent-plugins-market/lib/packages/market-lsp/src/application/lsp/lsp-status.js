import { qualifiedSuiteId } from '../../../../market-catalog/src/index.js';
/** Sentinel suite id for user-configured (non-suite) LSP servers. */
export const DIRECT_LSP_SUITE_ID = 'direct';
/** The fields one diagnostic contributes to its status row. */
function diagnosticReport(diagnostic) {
    if (diagnostic === undefined)
        return {};
    return {
        reason: diagnostic.reason,
        ...(diagnostic.code === undefined ? {} : { code: diagnostic.code }),
        ...(diagnostic.causes === undefined ? {} : { causes: diagnostic.causes }),
        ...(diagnostic.mountMs === undefined ? {} : { mountMs: diagnostic.mountMs })
    };
}
/**
 * Derive one row's state from its suite's diagnostic and the live-mount flag.
 * Shared by suite rows and direct rows so both kinds report identically.
 */
function deriveState(disabled, diagnostic, anyLive) {
    if (disabled)
        return { state: 'disabled' };
    const reported = diagnosticReport(diagnostic);
    if (diagnostic?.code === 'host-missing')
        return { state: 'host-missing', ...reported };
    if (diagnostic?.code === 'seam-conflict')
        return { state: 'conflict', ...reported };
    if (diagnostic?.code === 'mount-failed' || diagnostic?.code === 'unmount-failed') {
        return { state: 'failed', ...reported, retryable: true };
    }
    if (diagnostic !== undefined)
        return { state: 'failed', ...reported };
    if (anyLive)
        return { state: 'mounted' };
    // A declaration with neither a diagnostic nor a live mount is mid-flight:
    // the reconciler runs after the host finishes discovery, so the first
    // panel reads during startup land here. Report `starting` — the panel
    // polls while any row is starting — instead of the misleading
    // host-missing verdict, which is reserved for an actual import failure.
    return { state: 'starting' };
}
/**
 * Build the status payload from declarations, direct configuration, and mount diagnostics.
 *
 * A row carries only its server key, and a name is never translated: the
 * declaration has no description, so the LSP surface yields no translation unit
 * and the localization read answers with no fields. The parameter is optional,
 * and a caller that omits it renders the same upstream key.
 * @param suites - the discovered suites whose LSP declarations form the inventory.
 * @param registry - the mount registry's diagnostics and live-mount flag.
 * @param direct - the user's own configured servers.
 * @param localization - the locale this whole inventory renders in and the
 * resolver bound to it, when the deployment translates at all. Resolved once by
 * the caller: every declared server is localized from this one value, never from
 * a fresh read of the host preference.
 * @returns the status payload.
 */
export function buildLspStatus(suites, registry, direct = { servers: {}, errors: [] }, localization) {
    const diagnostics = registry.diagnosticsSnapshot();
    const anyLive = registry.hasLiveMounts();
    const disabledServers = registry.disabledServers?.() ?? new Set();
    // The last call routed to a provider, when the composition root observes the
    // lsp tool. A mounted row whose last call failed is the state the seam cannot
    // report by itself; the row carries the evidence instead of inventing a state.
    const observations = registry.observationSnapshot?.() ?? new Map();
    // Per-suite liveness when the registry can report it: a suite whose own mount
    // never came up must not read as mounted because a sibling's did.
    const liveKeys = registry.liveKeys?.();
    const entries = [];
    const mountedSuiteIds = new Set();
    for (const suite of suites) {
        // Operational inventory, mirroring mcp-status: only installed+enabled
        // suites' declarations appear. The diagnostic key is the qualified suite
        // id, matching the mount registry's wanted key exactly.
        if (suite.lsp === undefined || suite.installedAt === undefined || !suite.enabled)
            continue;
        const suiteKey = qualifiedSuiteId(suite.sourceId, suite.id);
        const disabled = suite.activeSurfaces.lsp === false;
        const diagnostic = diagnostics.get(suiteKey);
        for (const spec of Object.values(suite.lsp.servers)) {
            // Liveness is per provider: the registry mounts one child per server, so a
            // suite's second server can fail while the first is answering. The row id
            // is the mount key, and it is what the registry reports.
            const rowId = `${suiteKey}/${spec.key}`;
            const { state, reason, code, causes, mountMs, retryable } = deriveState(disabled, diagnostic, liveKeys === undefined ? anyLive : liveKeys.has(rowId));
            if (state === 'mounted')
                mountedSuiteIds.add(suiteKey);
            const observation = observations.get(rowId);
            entries.push({
                id: rowId,
                serverKey: spec.key,
                suiteId: suiteKey,
                suiteName: suite.manifest.name,
                sourceId: suite.sourceId,
                kind: 'plugin',
                command: spec.command,
                args: spec.args,
                extensions: spec.extensionToLanguage,
                state: disabled || disabledServers.has(rowId) ? 'disabled' : state,
                ...(localization === undefined ? {} : localization.localizeFields('lsp', spec.key, { name: spec.key }, localization.locale).fields),
                ...(reason === undefined ? {} : { reason }),
                ...(code === undefined ? {} : { code }),
                ...(causes === undefined ? {} : { causes }),
                ...(mountMs === undefined ? {} : { mountMs }),
                ...(retryable === undefined ? {} : { retryable }),
                ...(observation === undefined ? {} : { observation })
            });
        }
    }
    // Direct user-configured rows: no install state or surface toggle of their
    // own — configured means on; the mount diagnostic decides the state.
    const directDiagnostic = diagnostics.get(DIRECT_LSP_SUITE_ID);
    for (const spec of Object.values(direct.servers)) {
        const rowId = `${DIRECT_LSP_SUITE_ID}/${spec.key}`;
        const { state: directState, reason: directReason, code: directCode, causes: directCauses, mountMs: directMountMs, retryable: directRetryable } = deriveState(false, directDiagnostic, liveKeys === undefined ? anyLive : liveKeys.has(rowId));
        if (directState === 'mounted')
            mountedSuiteIds.add(DIRECT_LSP_SUITE_ID);
        const observation = observations.get(rowId);
        entries.push({
            id: rowId,
            serverKey: spec.key,
            suiteId: DIRECT_LSP_SUITE_ID,
            suiteName: spec.key,
            sourceId: '',
            kind: 'direct',
            command: spec.command,
            args: spec.args,
            extensions: spec.extensionToLanguage,
            state: disabledServers.has(`${DIRECT_LSP_SUITE_ID}/${spec.key}`) ? 'disabled' : directState,
            ...(localization === undefined ? {} : localization.localizeFields('lsp', spec.key, { name: spec.key }, localization.locale).fields),
            ...(directReason === undefined ? {} : { reason: directReason }),
            ...(directCode === undefined ? {} : { code: directCode }),
            ...(directCauses === undefined ? {} : { causes: directCauses }),
            ...(directMountMs === undefined ? {} : { mountMs: directMountMs }),
            ...(directRetryable === undefined ? {} : { retryable: directRetryable }),
            ...(observation === undefined ? {} : { observation })
        });
    }
    const mounted = entries.filter(entry => entry.state === 'mounted').length;
    const failed = entries.filter(entry => entry.state === 'failed').length;
    const disabled = entries.filter(entry => entry.state === 'disabled').length;
    const blocked = entries.filter(entry => entry.state === 'host-missing' || entry.state === 'conflict').length;
    return {
        entries,
        observedAt: new Date().toISOString(),
        totals: { all: entries.length, mounted, failed, blocked, disabled },
        hostMissing: entries.length > 0 && mountedSuiteIds.size === 0 && entries.every(entry => entry.state === 'host-missing')
    };
}
