/**
 * Runtime reconciliation for enabled suites.
 *
 * One catalog snapshot is fanned out to the existing MCP, command, hook, and
 * LSP mount adapters. The adapters remain separate because their host surfaces
 * and failure semantics differ; this module owns ordering, containment, and
 * disposal only.
 */
import type { Context } from '@deepseek-ai/cordis';
import type { McpBackend, McpMountDiagnostic } from '../../../../market-contracts/src/contracts/mcp.js';
import type { LspMountDiagnostic } from '../../../../market-contracts/src/contracts/lsp.js';
import type { Suite } from '../../../../market-contracts/src/model/types.js';
import { type CommandMountDiagnostic } from '../surfaces/commands-mounts.js';
import type { MenuRowRegistration } from '../host/menu-row-identities.js';
import { type HooksMountDiagnostic } from '../surfaces/hooks-mounts.js';
import { type ExtensionSuiteCandidate } from '../../application/extension-suite-selection.js';
import { type HostTranslate } from '../host/host-locale.js';
import type { LspMountPort, McpOverridesPort, RuntimeMounts } from '../../adapter-contracts.js';
/**
 * The per-surface mount gates one reconcile pass reads.
 *
 * A switched-off surface is gated here rather than by filtering the suite
 * snapshot: the reconciler owns both the MCP and the LSP mount branch, so
 * dropping suites from the shared list would unmount a sibling surface's
 * mounts along with it. Gating each branch instead keeps the two orthogonal —
 * an off MCP mount reconciles to zero servers while the same suites keep their
 * language servers.
 */
export interface RuntimeSurfaceGates {
    /** Whether the named surface may mount on this pass. */
    allows(surface: RuntimeSurfaceKey): boolean;
}
/**
 * The toggle keys the reconciler's own mount branches answer to.
 *
 * Hooks have no per-workspace switch, so that branch stays ungated; skills and
 * agents mount through their own providers and the market through its routes.
 */
export type RuntimeSurfaceKey = 'commands' | 'mcp' | 'lsp';
/** Diagnostics returned by one runtime reconciliation pass. */
export interface RuntimeDiagnostics {
    mcp: McpMountDiagnostic[];
    commands: CommandMountDiagnostic[];
    hooks: HooksMountDiagnostic[];
    lsp: LspMountDiagnostic[];
    errors: Array<{
        surface: 'mcp' | 'commands' | 'hooks' | 'lsp';
        reason: string;
    }>;
}
export interface SessionDemandReceipt {
    /** Publish staged identities after durability; never throws, and revoked receipts are no-ops. */
    commit(): void;
    rollback(): Promise<void>;
}
export declare class RuntimeReconciler {
    private readonly mcp;
    private readonly commands;
    private readonly hooks;
    private readonly lspRegistry;
    private readonly queues;
    private gates;
    private disposed;
    private agentScopedContributors;
    private authority;
    private authorityEpoch;
    private globalSuites;
    private readonly committed;
    private readonly staged;
    private sharedQueue;
    private demandedMcp;
    private demandedLsp;
    private overridesProvider;
    private disposal?;
    private readonly warn;
    /** Disposer for the lsp-tool observer, so disposal leaves no listener behind. */
    private lspObserver;
    /**
     * @param ctx - the context every mount registers through.
     * @param dataRoot - the plugin data root the mount adapters store under.
     * @param mounts - the transport adapters this coordinator drives. The
     * composition root builds them, so no transport package is imported here.
     * @param t - host translator for the command registry's own diagnostics.
     */
    constructor(ctx: Context, dataRoot: string, mounts: RuntimeMounts, t?: HostTranslate);
    /** Transfer commands and hooks to per-agent registries; call before the first reconcile. */
    setAgentScopedContributors(): void;
    /** Exact live MCP definitions and their owning extension resources. */
    mcpToolOwnership(): import('../host/extension-tool-gates.js').ExtensionMcpTool[];
    /** The LSP mount registry, consumed by the LSP status surface. */
    get lsp(): LspMountPort;
    /** The suite commands the global layer currently holds, for the slash menu's row faces. */
    commandRegistrations(): MenuRowRegistration[];
    /** Install the per-workspace entry filter on the MCP mount registry. */
    setMcpEntryFilter(filter: () => {
        allows(face: 'mcp', entryId: string): boolean;
    }): void;
    /** Install the per-workspace entry filter on the command mount registry. */
    setCommandsEntryFilter(filter: () => {
        allows(face: 'commands', entryId: string): boolean;
    }): void;
    /**
     * Install the per-workspace surface gates, read on every pass.
     *
     * Set after construction because the toggle service is built later in
     * composition; until then every surface mounts, which is the all-on default.
     */
    setSurfaceGates(gates: RuntimeSurfaceGates): void;
    /** Install the per-suite MCP overrides provider used at mount time. */
    setMcpOverridesProvider(provider: () => Promise<Map<string, McpOverridesPort>>): void;
    /** Install the live tool-name provider used for foreign-namespace mount guards. */
    setMcpToolNamesProvider(provider: () => string[]): void;
    /** Install the backend provider deciding which MCP client mounts each server. */
    setMcpBackendProvider(provider: () => Promise<McpBackend>): void;
    /** Whether the current MCP snapshot uses one credential reference. */
    usesCredential(ref: string): boolean;
    /** Flag one MCP mount for an explicit rebuild on the next reconcile. */
    forceMcpRemount(suiteId: string, serverKey: string): void;
    /** Flag every live MCP mount for a rebuild on the next reconcile. */
    forceMcpRemountAll(): void;
    /**
     * Flag one LSP mount for a rebuild on the next reconcile.
     *
     * The LSP seam exposes no provider snapshot and no process probe, so a
     * language server that died underneath its mount keeps matching its own
     * config and its status row keeps reading `mounted`. Rebuilding that one
     * mount is the only path that re-verifies it, and it leaves every other
     * provider's in-flight work alone.
     * @param id - the status-row id, which is also the mount key.
     */
    forceLspRemount(id: string): void;
    /** Flag every live LSP mount for a rebuild; the whole-workspace recovery path. */
    forceLspRemountAll(): void;
    /** The mount key owning one derived serverName; undefined when not mounted here. */
    mcpServerOwner(serverName: string): {
        suiteId: string;
        serverKey: string;
    } | undefined;
    /**
     * The suite/server pairs a live session's selection keeps mounted.
     *
     * This is the demand the mount pass merged in as `enabled: true`, so a server
     * listed here stays live however its stored override reads. The MCP status
     * surface needs it to tell a server its user switched off — kept mounted by
     * that user's own preset — from one whose teardown genuinely failed.
     * @returns the demanded pairs, in suite-then-server order.
     */
    demandedMcpMounts(): ReadonlyArray<{
        suiteId: string;
        serverKey: string;
    }>;
    /**
     * Seed authority from the catalog if no pass has published it yet.
     *
     * A session apply needs authority to project its own demand, but it must not
     * REPLACE authority: what one session's declaration read returned would then
     * decide which suites every other session still has mounted, and a read that
     * raced a source update would unmount another session's servers. Only the
     * catalog pipeline, which owns a fresh read on every change, may replace it.
     * @param candidates - validated declarations this caller read.
     * @param global - the enabled user-dimension suites the same read produced.
     */
    ensureCatalogAuthority(candidates: readonly ExtensionSuiteCandidate[], global: readonly Suite[]): void;
    /**
     * Publish fresh immutable authority without mounting or waiting behind network work.
     *
     * Reserved for the catalog owner. A session-scoped caller uses
     * {@link ensureCatalogAuthority} so one session cannot narrow what another
     * session may mount.
     */
    setCatalogAuthority(candidates: readonly ExtensionSuiteCandidate[], global: readonly Suite[]): void;
    /** Update full validated authority and the ordinary global base in one shared-service pass. */
    refreshCatalog(candidates: readonly ExtensionSuiteCandidate[], global: readonly Suite[]): Promise<RuntimeDiagnostics>;
    /** Legacy enabled-only refresh never replaces full authority or session demand. */
    reconcile(global: readonly Suite[]): Promise<RuntimeDiagnostics>;
    private reconcileSnapshot;
    private surface;
    private enqueue;
    /** Stage only identities; configuration always comes from current validated authority. */
    stageSessionDemand(owner: object, requested: readonly Suite[], directLspIds?: readonly string[]): Promise<SessionDemandReceipt>;
    releaseSessionDemand(owner: object): Promise<void>;
    private project;
    private reconcileShared;
    private assertMounted;
    /** Stop receipt admission before draining shared and independently queued local work. */
    dispose(): Promise<void>;
}
