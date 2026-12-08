/**
 * Tool bridge: discovers MCP tools, registers them on the harness ToolRuntime
 * under deterministic server-qualified public names, and handles re-sync when
 * the server's tool list changes.
 *
 * Naming contract (mirrored from the harness `dsh-mcp-client` naming
 * invariants): every MCP tool has the stable identity `(serverName, rawName)`;
 * the model-facing public name is `mcp__<serverName>__<rawName>`, normalized
 * to the DeepSeek function-name constraints. The raw name is only ever sent on
 * the wire (`tools/call`); the public name is never parsed to recover it.
 *
 * The registration surface this module targets is mirrored by
 * `./host-contract.js`; MCP results are mapped into host content blocks by
 * `./projection.js`.
 *
 * @module runtime/mcp-client/tools
 */
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { McpConnectionObservation } from '../../../../../market-contracts/src/contracts/mcp-status.js';
import type { ToolHost } from './host-contract.js';
export type { JsonValue, McpResult, ToolDefinition, ToolExecution, ToolExecutionResult, ToolHost } from './host-contract.js';
/** Resolved options relevant to tool bridging. */
export interface ToolBridgeOptions {
    enabledTools?: string[];
    disabledTools?: string[];
    startupTimeoutMs?: number;
    /** Whether a registry conflict is contained or rejects this synchronization. */
    registrationFailure: 'contain' | 'throw';
    serverName: string;
    toolCallTimeoutMs: number;
    /**
     * The supervisor's last published edge for this server.
     *
     * Read when a call fails at the transport, so the failure can say what the
     * connection is doing instead of repeating the SDK's two words.
     * @returns the current observation, or undefined before the first edge.
     */
    connection?: () => McpConnectionObservation | undefined;
}
/**
 * Rewrite a transport-shaped failure so the model can tell a dead server from a
 * tool that ran and failed.
 *
 * A raw `Not connected` names neither the server nor what to do about it, so a
 * model reads it as the tool's own verdict and moves on. The rewritten message
 * keeps the underlying error, adds the public tool name, the server, and the
 * supervisor's phase.
 *
 * @param error - what the call rejected with.
 * @param rawName - the server's own tool name.
 * @param opts - bridge options carrying the server namespace and connection reader.
 * @param aborted - whether the caller cancelled, which is not a health problem.
 * @returns the error to rethrow: rewritten for a transport failure, otherwise the original.
 */
export declare function describeToolFailure(error: unknown, rawName: string, opts: ToolBridgeOptions, aborted: boolean): unknown;
/** State for one sync generation: the current set of disposers keyed by public name. */
export type ToolDisposers = Map<string, () => void>;
/**
 * Derive the model-facing public name for one MCP tool.
 *
 * Deterministic pure function of `(serverName, rawName)`: the clean case is
 * `mcp__<serverName>__<rawName>` verbatim. When character replacement or
 * truncation to the DeepSeek function-name contract (64 chars,
 * `[A-Za-z0-9_-]`) changes the name, a 12-hex-char SHA-256 hash of the
 * identity is appended so distinct MCP identities never collapse into the
 * same public name.
 *
 * @param serverName - Stable local namespace from bridge config.
 * @param rawName - The MCP server's own tool name.
 * @returns The globally unique, model-facing ToolRuntime name.
 */
export declare function publicToolName(serverName: string, rawName: string): string;
/**
 * Sync the MCP server's tool list into the harness ToolRuntime.
 *
 * Two phases keep the swap safe:
 *
 * 1. Fetch: drain uncached `tools/list` pagination and build the full next
 *    generation of `ToolDefinition`s under public names. Any failure here
 *    (network error, duplicate raw name in the server's list) rejects and
 *    leaves the previous generation registered untouched.
 * 2. Swap: dispose the previous generation, register the new one. A registry
 *    conflict here can only mean a foreign registration squats on this
 *    server's `mcp__<serverName>__` namespace — the partial generation is
 *    rolled back (zero tools from this server) and logged. Initial strict
 *    synchronization may propagate the conflict so its parent transaction
 *    rejects; ordinary clients and later re-syncs return an empty map.
 *
 * @param client - Connected MCP Client instance used to list and call tools.
 * @param host - The bridge host providing the tool registry and logger.
 * @param opts - Bridge options: server namespace and per-call timeout.
 * @param previous - Disposer map from the prior sync generation; disposed
 *   during the swap phase (only after the fetch phase succeeded).
 * @returns A map of registered public tool names to their unregister
 *   disposers — the exact set of live registrations owned by this server.
 */
export declare function syncTools(client: Client, host: ToolHost, opts: ToolBridgeOptions, previous: ToolDisposers): Promise<ToolDisposers>;
