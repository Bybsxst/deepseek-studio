/**
 * Connection supervisor: owns the MCP client/transport generations for one
 * bridge instance, keeps the harness tool registry in sync with the live
 * generation, and — when the connection drops — restarts the configured
 * server with bounded exponential backoff.
 *
 * One outage shares one attempt budget (`maxAttempts` consecutive failed
 * attempts, delays doubling from `initialDelayMs` up to `maxDelayMs`). A
 * connection that stays up past the stability window closes the outage, so
 * the next disconnect starts a fresh budget while a crash-looping server —
 * even one whose connects briefly succeed — still exhausts the cap instead of
 * restarting forever. Exhaustion unregisters the server's tools and stops;
 * disposal (including HMR) is the only way back from that state.
 *
 * Ported from the harness `dsh-mcp-client` supervisor (including the OAuth
 * browser-leg hold: a failed initialize during a pending browser
 * authorization holds the generation open — up to the loopback callback
 * budget — instead of tearing down the authorization the user is mid-way
 * through approving).
 *
 * @module runtime/mcp-client/connection
 */
import type { BrowserOpener } from './oauth.js';
import type { ToolHost } from './tools.js';
import type { Config } from '../../../application/mcp/mcp-bridge-config.js';
import type { McpConnectionObservation } from '../../../../../market-contracts/src/contracts/mcp-status.js';
/** Automatic reconnect policy for one MCP server connection. */
import type { ReconnectConfig } from '../../../application/mcp/mcp-bridge-config.js';
export type { ReconnectConfig };
/** Defaults shared by the config and {@link resolveReconnectPolicy}. */
export declare const RECONNECT_DEFAULTS: Required<ReconnectConfig>;
/** Fully resolved reconnect policy captured at plugin load. */
export type ResolvedReconnectPolicy = Readonly<Required<ReconnectConfig>>;
/**
 * The one explicit resolve step from raw reconnect config to the policy the
 * supervisor runs. Programmatic construction bypasses any schema layer, so
 * every default and bound is re-judged here — misconfiguration fails the
 * bridge instance at load.
 *
 * @param config - Raw `reconnect` config; omission uses the defaults.
 * @param path - Diagnostic prefix naming the config location in thrown messages.
 * @returns The frozen resolved policy.
 */
export declare function resolveReconnectPolicy(config: ReconnectConfig | undefined, path: string): ResolvedReconnectPolicy;
/** Result from the initial connection attempt, for startup-await semantics. */
export interface ConnectionOutcome {
    /** If the initial connection or tool sync failed, the error; otherwise absent. */
    error?: unknown;
}
/** Handle for one bridge instance's supervised connection. */
export interface ConnectionHandle {
    /**
     * Settles when the first connection attempt completes (success or failure).
     * The supervisor enters its reconnect loop regardless; the caller decides
     * whether a failed startup is fatal via `failOnStartupError`.
     */
    ready: Promise<ConnectionOutcome>;
    /**
     * Stop reconnection, close the live client, wait for the in-flight attempt
     * and queued tool syncs to quiesce, then unregister every tool this server
     * still owns.
     */
    dispose(): Promise<void>;
}
/**
 * Start the supervised connection for one MCP server and keep it alive per
 * the reconnect policy.
 *
 * @param host - The bridge host providing the tool registry and logger.
 * @param config - Resolved bridge config selecting the transport and server identity.
 * @param policy - Resolved reconnect policy from {@link resolveReconnectPolicy}.
 * @param credentials - The composition's credential store, when mounted; OAuth
 *   state persists only when it is.
 * @param opener - Browser opener for the OAuth human leg; the platform browser
 *   by default.
 * @returns Handle with a `ready` promise for startup-await and a `dispose` for teardown.
 */
export declare function startConnection(host: ToolHost, config: Config, policy: ResolvedReconnectPolicy, credentials?: unknown, opener?: BrowserOpener, observe?: (observation: McpConnectionObservation) => void): ConnectionHandle;
