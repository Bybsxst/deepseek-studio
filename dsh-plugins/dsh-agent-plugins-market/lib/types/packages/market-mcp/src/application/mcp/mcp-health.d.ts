/**
 * The health state machine over one process's MCP connection phases.
 *
 * The supervisor publishes every phase edge; this module decides which edges a
 * session should hear about. It exists because the phases alone are too noisy to
 * broadcast (a server that bounces once and reconnects is not news) and because
 * the same outage must not be announced twice as it backs off.
 *
 * One outage is announced once. `degraded` fires when a reconnect outlives
 * {@link MCP_HEALTH_MIN_ATTEMPTS} attempts, `stopped` when the supervisor
 * spends its budget, and `recovered` once the server has served tools for
 * {@link MCP_HEALTH_MIN_UPTIME_MS} — even when the announcement was a
 * `stopped` one and the bridge was rebuilt before that. A connection that
 * comes back and dies again inside that window has not recovered: the outage
 * simply continues, which is what keeps a crash-looping server to one
 * announcement instead of one per flap. A mount that goes away without
 * recovering is never announced as a recovery.
 *
 * @module application/mcp/mcp-health
 */
import type { McpConnectionObservation } from '../../../../market-contracts/src/contracts/mcp-status.js';
import type { McpHealthEvent, McpHealthOwner, McpHealthProblem } from '../../../../market-contracts/src/contracts/mcp-health.js';
/** Attempts inside one outage before a reconnect becomes worth announcing. */
export declare const MCP_HEALTH_MIN_ATTEMPTS = 2;
/**
 * How long a connection must serve tools before an announced outage counts as
 * recovered.
 *
 * A supervisor reconnects a crash-looping server successfully on every attempt,
 * and each of those connects is real — but announcing one recovery per flap
 * turns a single outage into a stream of contradictory messages. The window is
 * short enough to confirm an ordinary restart and long enough that a server
 * dying within it stays one outage.
 */
export declare const MCP_HEALTH_MIN_UPTIME_MS = 5000;
/** What the monitor reads and where it sends transitions. */
export interface McpHealthMonitorOptions {
    /**
     * Resolve the suite and declaration that mounted one server name.
     * @param serverName - the derived name the supervisor publishes under.
     * @returns the owner, or `undefined` when the registry forgot it.
     */
    owner(serverName: string): McpHealthOwner | undefined;
    /** Attempt count at which a reconnect is announced; defaults to {@link MCP_HEALTH_MIN_ATTEMPTS}. */
    minAttempts?: number;
    /** Uptime that closes an outage; defaults to {@link MCP_HEALTH_MIN_UPTIME_MS}. */
    minUptimeMs?: number;
    /**
     * Run one deferred recovery check.
     * @param run - the check to run once the delay passes.
     * @param delayMs - how long the connection must survive first.
     * @returns the canceller for this check.
     */
    schedule?: (run: () => void, delayMs: number) => () => void;
}
/**
 * Fold a stream of connection phases into the few transitions a session needs.
 *
 * The monitor is edge-driven: every decision comes from the observation the
 * supervisor just published. The one exception is the recovery check, a single
 * timer per announced outage that confirms the connection actually stayed up;
 * any later edge for that server cancels it.
 */
export declare class McpHealthMonitor {
    private readonly options;
    private readonly problems;
    private readonly announced;
    /** Announced servers whose supervisor went away; a later connect is their recovery. */
    private readonly forgotten;
    private readonly listeners;
    /** Pending recovery checks, one per outage whose connection has come back. */
    private readonly timers;
    private readonly minAttempts;
    private readonly minUptimeMs;
    private readonly schedule;
    /**
     * @param options - owner resolution, the announcement threshold, and the recovery window.
     */
    constructor(options: McpHealthMonitorOptions);
    /**
     * Observe every transition, in publication order.
     * @param listener - receives each transition; a throw is contained so one
     *   observer cannot stop another or the supervisor's publication.
     * @returns the disposer removing this listener.
     */
    subscribe(listener: (event: McpHealthEvent) => void): () => void;
    /**
     * Fold one published phase edge.
     * @param observation - the phase and attempt count the supervisor just reached.
     */
    observe(observation: McpConnectionObservation): void;
    /**
     * Forget one server because its supervisor went away.
     *
     * The mount is gone, so the server is no longer listed among missing
     * capabilities. An outage that had been announced keeps a marker: rebuilding
     * the bridge and connecting is still the recovery the session was promised.
     * @param serverName - the supervisor's derived server name.
     */
    forget(serverName: string): void;
    /**
     * The servers that cannot serve their tools right now, ordered by name so the
     * rendered prompt is stable across reads.
     * @returns one record per unavailable server; empty when every mount is healthy.
     */
    unhealthy(): readonly McpHealthProblem[];
    /** Drop every pending recovery check; the plugin's disposal path calls this. */
    dispose(): void;
    /**
     * Cancel the pending recovery check for one server, if any.
     * @param serverName - the supervisor's derived server name.
     */
    private cancelRecovery;
    /**
     * Publish one transition to every listener.
     * @param event - the transition.
     */
    private emit;
}
