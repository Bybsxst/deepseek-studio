import { coalesce } from './timer-seat.js';
/** Credential updates are batched for this long before one reconcile runs. */
const CREDENTIAL_DEBOUNCE_MS = 150;
export class ReconcileScheduler {
    ctx;
    runtime;
    host;
    disposed = false;
    requested = false;
    pass;
    pendingCredentialRefs = new Set();
    credentialFlush;
    releaseCredentialUpdates;
    constructor(ctx, runtime, host) {
        this.ctx = ctx;
        this.runtime = runtime;
        this.host = host;
        const eventHost = ctx;
        // One reconcile per burst of credential updates: the host fires one event
        // per reference, and every mount that reads them must see the whole set.
        this.credentialFlush = coalesce(ctx, () => this.flushCredentialUpdates(), CREDENTIAL_DEBOUNCE_MS);
        this.releaseCredentialUpdates =
            eventHost.on?.('credentials/reference-updated', ref => {
                this.pendingCredentialRefs.add(ref);
                this.credentialFlush();
            }) ?? (() => { });
    }
    /** Reconcile now, joining the pass in flight and remembering one follow-up for it. */
    request() {
        if (this.disposed)
            return Promise.resolve();
        this.requested = true;
        this.pass ??= (async () => {
            try {
                do {
                    this.requested = false;
                    await this.reconcileOnce();
                } while (this.requested && !this.disposed);
            }
            finally {
                this.pass = undefined;
            }
        })();
        return this.pass;
    }
    /**
     * Stop scheduling and join the pass already running.
     *
     * The flags are set synchronously, so a pass that has not reached its own
     * disposal check yet still sees the stop; the returned promise settles when
     * the in-flight pass finished, which lets an owner that is disposing its
     * fiber report teardown complete instead of leaving one reconcile to run
     * behind it.
     *
     * @returns fulfillment once no pass is running.
     */
    dispose() {
        this.disposed = true;
        this.releaseCredentialUpdates();
        this.credentialFlush.dispose();
        this.pendingCredentialRefs.clear();
        return this.pass ?? Promise.resolve();
    }
    async reconcileOnce() {
        try {
            const [suites, declarations] = await Promise.all([this.host.enabledSuites(), this.host.declarations?.()]);
            if (this.disposed)
                return;
            const diagnostics = declarations === undefined ? await this.runtime.reconcile(suites) : await this.runtime.refreshCatalog(declarations, suites);
            this.host.publishMcpDiagnostics(diagnostics.mcp);
            for (const diagnostic of diagnostics.mcp) {
                this.ctx.logger?.warn(`[dsh-agent-plugins-market] suite "${diagnostic.suiteId}" mcp server "${diagnostic.serverKey}": ${diagnostic.reason}`);
            }
            for (const diagnostic of diagnostics.lsp) {
                this.ctx.logger?.warn(`[dsh-agent-plugins-market] suite "${diagnostic.suiteId}" lsp server "${diagnostic.serverKey}": ${diagnostic.reason}`);
            }
            for (const diagnostic of diagnostics.commands) {
                if (diagnostic.reason !== '')
                    this.ctx.logger?.warn(`[dsh-agent-plugins-market] suite "${diagnostic.suiteId}" command "${diagnostic.command}": ${diagnostic.reason}`);
            }
            for (const diagnostic of diagnostics.hooks) {
                this.ctx.logger?.warn(`[dsh-agent-plugins-market] suite "${diagnostic.suiteId}" hooks: ${diagnostic.reason}`);
            }
            for (const error of diagnostics.errors) {
                this.ctx.logger?.warn(`[dsh-agent-plugins-market] ${error.surface} reconcile failed: ${error.reason}`);
            }
        }
        catch (error) {
            this.ctx.logger?.warn(`[dsh-agent-plugins-market] runtime reconcile failed: ${error instanceof Error ? error.message : String(error)}`);
            throw error;
        }
    }
    /**
     * Coalesce credential updates: the debounce collapses a burst into one pass,
     * and the pending refs are kept until that pass runs, so an update arriving
     * mid-reconcile is never dropped.
     */
    flushCredentialUpdates() {
        const refs = [...this.pendingCredentialRefs];
        this.pendingCredentialRefs.clear();
        // Re-read the catalog first: an unknown ref means the snapshot predates
        // this change, so reconcile anyway to refresh the known reference set.
        void this.request().catch(() => { });
        if (refs.length > 0) {
            this.ctx.logger?.info?.(`[dsh-agent-plugins-market] reconciling after credential update: ${refs.join(', ')}`);
        }
    }
}
