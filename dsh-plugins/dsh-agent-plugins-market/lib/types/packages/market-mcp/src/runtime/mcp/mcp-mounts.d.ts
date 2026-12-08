/**
 * Runtime MCP mounts: one live self-built bridge child plugin per enabled
 * suite's mcp.json server, mounted through `ctx.plugin`.
 *
 * Mounts reconcile against the enabled-suite set: reconcile() unmounts rows
 * whose suite was disabled or removed and mounts rows that appeared. A
 * duplicate derived serverName or a load failure is contained per server — a
 * broken third-party suite must not take the host down — and reported through
 * the manager's diagnostic list.
 */
import type { Context } from '@deepseek-ai/cordis';
import type { ExtensionMcpTool } from '../../../../market-runtime/src/index.js';
import type { McpBackend } from '../../../../market-contracts/src/contracts/mcp.js';
import type { McpSuiteOverrides } from '../../application/mcp/mcp-overrides.js';
import type { Suite } from '../../../../market-contracts/src/model/types.js';
import type { McpMountDiagnostic } from '../../../../market-contracts/src/contracts/mcp.js';
export type { McpMountDiagnostic };
/** Host compatibility has no exact registration-ownership callback and remains globally managed. */
export declare function supportsMcpSessionControl(backend: McpBackend): boolean;
export declare class McpMountRegistry {
    private readonly ctx;
    private readonly pluginDataRoot;
    private readonly live;
    private readonly names;
    private readonly credentialRefs;
    private overridesProvider;
    /** Live model-facing tool names, for foreign-namespace detection before a mount. */
    private toolNamesProvider;
    /** The active MCP mount backend ('builtin' bridge or host client compat mode). */
    private backendProvider;
    /** Per-workspace entry filter; an absent provider mounts everything wanted. */
    private entryFilter;
    /** Serialize mount and unmount passes so a disable cannot race an in-flight spawn. */
    private readonly passes;
    /** Delayed re-attempts for mounts that are not live yet. */
    private readonly retries;
    /**
     * Mount keys flagged for an explicit rebuild (re-authorize): the next
     * reconcile must tear down and remount them even when the resolved config
     * fingerprint is unchanged — dropping a grant changes no config field.
     */
    private readonly forcedRemounts;
    /** Snapshot of the last reconciled suite set, replayed by retry passes. */
    private lastEnabled;
    constructor(ctx: Context, pluginDataRoot: string);
    /** Install the per-suite overrides provider (suiteId -> overrides). */
    setOverridesProvider(provider: () => Promise<Map<string, McpSuiteOverrides>>): void;
    /**
     * Install the live model-facing tool-name provider (the host registry
     * snapshot) used to detect foreign `mcp__<serverName>__` namespaces before
     * a mount is attempted.
     */
    setToolNamesProvider(provider: () => string[]): void;
    /** Install the backend provider deciding which client mounts each server. */
    setBackendProvider(provider: () => Promise<McpBackend>): void;
    /**
     * Install the per-workspace entry filter read at wanted-row time. A filtered
     * server simply never becomes wanted, which is the same unmount path a
     * removed suite takes; the registry stays attached and reconciles normally
     * when the filter changes.
     */
    setEntryFilter(filter: () => {
        allows(face: 'mcp', entryId: string): boolean;
    }): void;
    /** Whether the last catalog snapshot uses one credential reference. */
    usesCredential(ref: string): boolean;
    /**
     * Flag one mount for an explicit rebuild on the next reconcile: used by
     * re-authorize, which deletes a grant without changing any resolved config
     * field, so a fingerprint-only reconcile would keep the live bridge (and
     * its in-memory tokens) untouched.
     */
    forceRemount(suiteId: string, serverKey: string): void;
    /**
     * Flag every live mount for a rebuild on the next reconcile: the manual
     * retry path. A bridge whose server died underneath it still matches its own
     * config fingerprint, so nothing else would ever re-verify that mount.
     */
    forceRemountAll(): void;
    /** The mount key owning one derived serverName; undefined when not mounted here. */
    serverOwner(serverName: string): {
        suiteId: string;
        serverKey: string;
    } | undefined;
    /** Current exact definitions, including an initializing bridge, independent of Native/PTC presentation. */
    toolOwnership(): ExtensionMcpTool[];
    /** Queue one reconciliation behind any in-flight mount/unmount pass. */
    reconcile(enabledSuites: Suite[]): Promise<McpMountDiagnostic[]>;
    /** Mount/unmount MCP servers to match the enabled suites exactly. */
    private reconcileNow;
    /** Unmount one row and report it, whichever way the teardown ends. */
    private unmountThenReport;
    /** Mount one addition and report it, so a bounded batch never rejects. */
    private mountThenReport;
    /** Turn an unexpected throw inside one bounded slot into a reported failure. */
    private unexpectedFailure;
    /** Dispose every live mount after queued reconciliation passes settle. */
    disposeAll(): Promise<void>;
    /** Mount one precomputed request (source config merged with overrides). */
    private mountWith;
    private unmount;
}
