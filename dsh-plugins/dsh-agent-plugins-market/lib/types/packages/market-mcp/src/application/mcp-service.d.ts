import type { McpStatusPayload } from './mcp/mcp-status.js';
import type { ServerConfigPayload } from '../../../market-contracts/src/contracts/market.js';
import type { Suite } from '../../../market-contracts/src/model/types.js';
import type { McpBackend } from '../../../market-contracts/src/contracts/mcp.js';
import type { McpMountDiagnostic } from '../../../market-contracts/src/contracts/mcp.js';
import { type McpServerOverride, type McpSuiteOverrides } from './mcp/mcp-overrides.js';
import type { CatalogContext } from '../../../market-catalog/src/index.js';
import type { CatalogPorts, LocalizeFields, McpBackendInfo } from '../../../market-contracts/src/ports/ports.js';
import type { SourceStore } from '../../../market-catalog/src/index.js';
export declare class McpService {
    private readonly context;
    private readonly ports;
    private readonly sources;
    private readonly localizeFields;
    private readonly switchSettleMs;
    /** Latest MCP mount diagnostics (suiteId -> reasons), fed by host reconcile. */
    diagnostics: McpMountDiagnostic[];
    /**
     * @param context - the catalog context every mutation is enqueued through.
     * @param ports - host seams this service reads per call.
     * @param sources - source store used to refresh a checkout before an override write.
     * @param localizeFields - status builder's translation seam.
     * @param switchSettleMs - how long one switch waits for the pass it scheduled,
     *   as resolved by the composition root; omitted keeps the built-in default.
     */
    constructor(context: CatalogContext, ports: CatalogPorts, sources: SourceStore, localizeFields: LocalizeFields, switchSettleMs?: number);
    /** Build the flat MCP service inventory for the status surface. */
    status(installedOnly?: boolean): Promise<McpStatusPayload>;
    /**
     * Validate configuration and policy before publishing a user-owned service.
     * Policy is saved first: interruption can leave an unused override, never a
     * declaration missing its requested policy. A failed declaration write restores
     * the previous override; the two files are not a cross-file transaction.
     */
    addServer(name: string, server: unknown, policy?: unknown): Promise<void>;
    /**
     * Remove one user-owned server from the declaration file and drop everything
     * the plugin stored about it: the override record (edited config, enablement,
     * policy) and the OAuth grant. Only the user's own declaration may be removed
     * — a suite's `mcp.json` is source-owned, so a refresh would restore a server
     * deleted from it, and disabling is the supported operation there.
     *
     * The declaration is written first. An interruption can then leave an inert
     * override or grant record behind, never a live server whose stored policy was
     * silently dropped.
     */
    removeServer(suiteKey: string, serverKey: string): Promise<void>;
    /** Read one MCP service without credential literals, or an unsaved creation template. */
    serverConfig(id: string, create?: boolean): Promise<ServerConfigPayload>;
    /**
     * Validate a complete replacement before writing; plugin checkouts remain
     * untouched. `policy` carries what the portable document has no seat for —
     * the two timeouts, the user's tool denials and the OAuth opt-in; an absent
     * field keeps its stored value, `null` clears it.
     */
    saveServerConfig(id: string, config: unknown, policy?: unknown): Promise<void>;
    /** One suite's persisted MCP overrides, addressed by qualified suite id. */
    overrides(sourceId: string, suiteId: string): Promise<McpSuiteOverrides>;
    /**
     * Set or clear one server's MCP override and remount it. `override === null`
     * clears the override (back to the source config). The serverKey must exist
     * in the suite's parsed mcp.json.
     */
    setOverride(sourceId: string, suiteId: string, serverKey: string, override: McpServerOverride | null): Promise<void>;
    /**
     * Enable or disable one declared server, addressed by the source-qualified
     * suite id the status rows carry. The qualified id is split here rather than
     * by callers so the separator stays a server-side detail.
     */
    setServerEnabled(suiteKey: string, serverKey: string, enabled: boolean): Promise<void>;
    /**
     * Allow or deny one tool of a declared server, addressed by the
     * source-qualified suite id the status rows carry. The stored record lists
     * only the tools the user turned off, so a server with nothing denied
     * carries no tool field at all.
     */
    setServerToolEnabled(suiteKey: string, serverKey: string, tool: string, enabled: boolean): Promise<void>;
    /**
     * Rewrite one declared server's override record and remount it. The mutate
     * callback receives the stored record — absent when none is persisted — and
     * returns the replacement, or `null` to drop the record entirely.
     */
    private updateServerOverride;
    /**
     * Re-run the MCP reconcile pass: retries failed mounts and clears residual
     * tools, without changing any catalog state.
     *
     * Every live mount is rebuilt rather than fingerprinted: a bridge whose
     * server died underneath it keeps matching its own resolved config, so a
     * retry is the only path that re-verifies a mount that looks connected. The
     * wait is bounded — the pass keeps running, so a slow server reports its
     * outcome to the status surface instead of holding the request open.
     */
    retryMounts(): Promise<void>;
    /** The persisted backend choice without the host-client probe (mount-time provider). */
    backend(): Promise<McpBackend>;
    /**
     * The active MCP mount backend plus a live probe of the host client, and
     * the download-region setting with its locale-resolved effective route —
     * everything the plugin-config card renders.
     */
    backendInfo(): Promise<McpBackendInfo>;
    /**
     * Drop one MCP server's OAuth grant record so the next mount re-runs the
     * browser authorization — the path for "I picked too narrow a scope".
     * @param serverName - the derived serverName whose folded form keys the record.
     * @throws when the credentials service is not mounted.
     */
    reauthorize(serverName: string): Promise<void>;
    /** Whether the re-authorize action can run in this composition. */
    reauthorizeAvailable(): boolean;
    /** MCP overrides for a supplied runtime selection, or the full market catalog when omitted. */
    allOverrides(suites?: readonly Suite[]): Promise<Map<string, McpSuiteOverrides>>;
    /**
     * Resolve one editable MCP server: its key, owning suite, root, and the
     * service document the editor renders. An MCP document carries the portable
     * shape only; the client policy behind it rides `policy`.
     */
    private resolveServerConfig;
}
