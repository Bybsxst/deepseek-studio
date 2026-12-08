/**
 * The live MCP connection phases, one entry per serverName.
 *
 * A bridge plugin instance lives inside the host's plugin tree, while the
 * status surface is built by the application layer — they share no object. This
 * module is that seam: each supervisor publishes its lifecycle edges here, and
 * the status builder reads the snapshot when it composes a row. Entries are
 * keyed by the derived serverName, the same identity the status rows carry, and
 * they disappear when the bridge is disposed, so a torn-down mount cannot leave
 * a stale "reconnecting" behind.
 *
 * The same publication feeds {@link observeMcpConnections}: the health monitor
 * folds these edges into the few transitions a session is told about, so a
 * server that dies silently reaches the model and the user.
 *
 * @module runtime/mcp/connection-registry
 */
import type { McpConnectionObservation } from '../../../../market-contracts/src/contracts/mcp-status.js';
/** One supervisor's lifecycle edges, observed rather than polled. */
export interface McpConnectionListener {
    /**
     * A supervisor published its current phase.
     * @param observation - the phase, attempt count, and last error at this moment.
     */
    observed?(observation: McpConnectionObservation): void;
    /**
     * A supervisor went away; its phase is no longer current.
     * @param serverName - the derived serverName whose bridge was disposed.
     */
    forgotten?(serverName: string): void;
}
/**
 * Record one supervisor's current phase.
 * @param observation - the phase, attempt count, and last error at this moment.
 */
export declare function recordMcpConnection(observation: McpConnectionObservation): void;
/**
 * Forget one server's phase, on bridge disposal.
 * @param serverName - the derived serverName whose bridge went away.
 */
export declare function forgetMcpConnection(serverName: string): void;
/**
 * Observe every published edge from now on.
 * @param listener - receives observations and disposals until the returned disposer runs.
 * @returns the disposer removing this listener.
 */
export declare function observeMcpConnections(listener: McpConnectionListener): () => void;
/**
 * The live phases, for the status payload.
 * @returns one observation per connected, reconnecting, or stopped server.
 */
export declare function mcpConnectionSnapshot(): readonly McpConnectionObservation[];
