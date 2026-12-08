import type { Config } from './mcp-bridge-config.js';
import { type McpServerOverride, type McpSuiteOverrides } from './mcp-overrides.js';
import type { McpStatusCode } from '../../../../market-contracts/src/contracts/mcp-status.js';
import type { HarnessMcpPolicy, McpServer, McpServerPolicy, McpServerSse, McpServerStdio, McpServerStreamableHttp, Suite } from '../../../../market-contracts/src/model/types.js';
export interface McpMountRequest {
    suiteId: string;
    serverKey: string;
    config: Config;
}
/** One `mcp.json` server as it will actually be used, with the user's override applied. */
export interface EffectiveMcpServer {
    serverKey: string;
    server: McpServerStdio | McpServerStreamableHttp | McpServerSse;
    /** The override that produced this view; consumers render its state from it. */
    override: McpServerOverride | undefined;
    /** Whether the server is used at all — an override can disable a declaration without removing it. */
    enabled: boolean;
    /** External credential references the effective definition needs. */
    credentialRefs: string[];
    /** The suite declaration and the user's override as they resolved. */
    policy: ResolvedMcpPolicy;
}
/** One timeout as three layers: what the user set, what the suite declared, and the value in force. */
export interface McpTimeoutResolution {
    /** The user's stored value; null when the user inherits. */
    user: number | null;
    /** The suite's declared value; null when the suite declares none. */
    suite: number | null;
    /** The value in force. */
    effective: number;
    /** Which layer supplied `effective`. */
    source: 'user' | 'suite' | 'default';
}
/** One server's client policy after the suite declaration and the user's override meet. */
export interface ResolvedMcpPolicy {
    /** Suite allow-list; the user cannot widen it. */
    enabledTools?: string[];
    /** The suite's own deny list. */
    suiteDisabledTools?: string[];
    /** Effective deny list: the suite's own entries unioned with the user's. */
    disabledTools?: string[];
    /** Per-tool-call timeout. */
    toolCallTimeout: McpTimeoutResolution;
    /** Startup timeout. */
    startupTimeout: McpTimeoutResolution;
}
export type McpMountFailureCode = Extract<McpStatusCode, 'unsupported-transport' | 'missing-credential' | 'credential-error' | 'unmount-failed' | 'mount-failed' | 'foreign-mount' | 'duplicate-mount'>;
export interface McpMountFailure {
    serverKey: string;
    reason: string;
    code?: McpMountFailureCode;
    /** The messages under the failure's `cause` chain, outermost first. */
    causes?: string[];
    credentialRefs?: string[];
}
/** Optional DSH credential resolver used while building an in-memory mount. */
export interface McpCredentialResolver {
    resolve(ref: string): Promise<{
        value: string;
        source?: string;
    } | undefined>;
}
/**
 * Build one mount request per supported mcp.json server, expanding built-in
 * variables (and, for user-owned data, `${NAME}` credential references)
 * before a child process or HTTP request is created. Missing references fail
 * closed per server instead of becoming empty strings.
 *
 * @param overrides user-owned per-server overrides (url/headers/env/args
 *   replacement plus enable/disable); applied before mount. Disabled servers
 *   are omitted entirely.
 * @returns mount requests, per-server failures, and the credential references
 *   the effective servers need. serverName collisions are reported by the
 *   mount registry, not here.
 */
export declare function toMcpMounts(suite: Suite, pluginDataRoot: string, overrides?: McpSuiteOverrides, resolver?: McpCredentialResolver): Promise<{
    mounts: McpMountRequest[];
    failures: McpMountFailure[];
    credentialRefs: string[];
}>;
/**
 * Whether a suite's MCP declarations are package data under the portable
 * format. Installed v1 suites are; the user's own `~/.agents/mcp.json`,
 * project-native config, and every dialect-native file are user-owned data
 * where `${NAME}` credential references stay resolvable.
 */
export declare function isPortableMcp(suite: Suite): boolean;
/**
 * The `com.deepseek.harness` policy declared for one portable server.
 * Server keys in the namespace match the server's own name in `mcp.json`;
 * `serverKey` is that name at discovery time.
 */
export declare function namespaceMcpPolicy(suite: Suite, serverKey: string): HarnessMcpPolicy | undefined;
/**
 * The effective view of one suite's `mcp.json` servers: the user's per-server
 * overrides applied, every row flagged with whether it is used at all, and each
 * row's credential references read off the effective shape. Mounting, status
 * and detail rendering read this one projection, so a server cannot be listed
 * as enabled while mounting something else.
 *
 * Portable v1 suites (`isPortableMcp`) carry package data: their credential
 * reference list is empty by definition (§9.2 leaves unrecognized
 * placeholder-like text literal), and client policy comes from the
 * `com.deepseek.harness` namespace instead. Overrides applied by the user are
 * user-owned data, so a reference a user typed into an override still
 * resolves.
 */
export declare function effectiveMcpServers(suite: Suite, overrides?: McpSuiteOverrides): EffectiveMcpServer[];
/**
 * The suite's declared per-server policy. The `com.deepseek.harness`
 * namespace seat carries the policy a portable `mcp.json` has no room for and
 * wins over an inline declaration; dialect-native files declare it inline.
 */
export declare function declaredMcpPolicy(server: McpServerPolicy, policy: HarnessMcpPolicy | undefined): McpServerPolicy;
/**
 * Bring the suite's declaration and the user's override together.
 *
 * A timeout is a plain override: the user's value wins, a declaration fills in
 * when the user set none, and the built-in default stands behind both. Tool
 * filtering only tightens: the effective deny list is the suite's entries
 * unioned with the user's, and the suite's allow-list stands as declared, so a
 * user cannot open a tool the suite left out.
 */
export declare function resolveMcpPolicy(declared: McpServerPolicy, override: McpServerOverride | undefined): ResolvedMcpPolicy;
/** Find external credential references used by one MCP server definition. */
export declare function credentialRefsInServer(server: McpServer): string[];
/**
 * Derive the bridge serverName of one suite server.
 *
 * A package's servers are namespaced under their suite:
 * `${suiteId}__${serverKey}` sanitized, clamped to 32 chars with a
 * deterministic 12-hex suffix when the join exceeds the budget.
 *
 * Deliberately NOT source-qualified: two sources shipping the same
 * suite/server pair are the same server for the model, so the second mount
 * is skipped with a `duplicate-mount` diagnostic instead of registering a
 * shadow copy under a mangled name.
 *
 * The user's own declaration file is the exception. Its servers are the
 * user's, not a package's, so each mounts under its own server key alone —
 * the model reads `mcp__<serverKey>__<tool>`, the same name that declaration
 * carries in every other MCP client.
 */
export declare function deriveServerName(suite: Pick<Suite, 'sourceId' | 'id'>, serverKey: string): string;
