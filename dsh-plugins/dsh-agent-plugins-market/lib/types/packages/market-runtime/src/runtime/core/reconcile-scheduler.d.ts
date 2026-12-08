/**
 * Coalesced runtime reconciliation for the enabled suite set.
 *
 * Settings, credential and catalog events arrive in bursts and can land while
 * a slow MCP connection is still opening. One pass is kept in flight and at
 * most one fresh follow-up is remembered, so a burst collapses into a single
 * reconcile instead of a queue of stale snapshots that each reconnect the
 * same servers.
 *
 * @module runtime/reconcile-scheduler
 */
import type { Context } from '@deepseek-ai/cordis';
import type { Suite } from '../../../../market-contracts/src/model/types.js';
import type { ExtensionSuiteCandidate } from '../../application/extension-suite-selection.js';
import type { McpMountDiagnostic } from '../../../../market-contracts/src/contracts/mcp.js';
import type { RuntimeReconciler } from './reconciler.js';
/** The catalog surface one reconcile pass reads from and publishes to. */
export interface ReconcileHost {
    /** Enabled user-dimension suites to reconcile. */
    enabledSuites(): Promise<Suite[]>;
    /** Full validated installed declarations, including ordinary disabled resources. */
    declarations?(): Promise<ExtensionSuiteCandidate[]>;
    /** Publish the pass's MCP mount diagnostics for the status surface. */
    publishMcpDiagnostics(diagnostics: McpMountDiagnostic[]): void;
}
export declare class ReconcileScheduler {
    private readonly ctx;
    private readonly runtime;
    private readonly host;
    private disposed;
    private requested;
    private pass;
    private readonly pendingCredentialRefs;
    private readonly credentialFlush;
    private readonly releaseCredentialUpdates;
    constructor(ctx: Context, runtime: RuntimeReconciler, host: ReconcileHost);
    /** Reconcile now, joining the pass in flight and remembering one follow-up for it. */
    request(): Promise<void>;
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
    dispose(): Promise<void>;
    private reconcileOnce;
    /**
     * Coalesce credential updates: the debounce collapses a burst into one pass,
     * and the pending refs are kept until that pass runs, so an update arriving
     * mid-reconcile is never dropped.
     */
    private flushCredentialUpdates;
}
