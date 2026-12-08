/**
 * Configuration types for the market's self-built MCP client bridge. One
 * bridge instance connects to one MCP server; mounts are built
 * programmatically by `mcp-config.ts`, so there is no Schemastery schema —
 * every field the supervisor relies on is re-judged at load
 * (`resolveReconnectPolicy`, serverName pattern) and misconfiguration fails
 * that instance loudly instead of being normalized silently.
 *
 * @module runtime/mcp-client/config
 */
/** Automatic-reconnect tuning the transport configs carry. */
export interface ReconnectConfig {
    /** Reconnect automatically after a lost connection (default true). */
    enabled?: boolean;
    /** First reconnect delay in milliseconds; doubles per consecutive failed attempt (default 500). */
    initialDelayMs?: number;
    /** Backoff ceiling in milliseconds; also the uptime after which the attempt budget resets (default 30000). */
    maxDelayMs?: number;
    /** Consecutive failed attempts per outage before giving up for good (default 10). */
    maxAttempts?: number;
}
import type { McpServerPolicy } from '../../../../market-contracts/src/model/types.js';
/** Default timeout for individual MCP tool calls (ms). */
export declare const DEFAULT_TOOL_CALL_TIMEOUT_MS = 60000;
/**
 * How long one connection attempt may spend initializing (ms).
 *
 * The budget covers the handshake and the tool listing that follows it: each
 * request in the mount path is capped at this value. It stays deliberately
 * below the MCP SDK's own 60-second request default, which is what a server
 * that never answers would otherwise hold its process, transport and browser
 * leg for - a dead server has to fail visibly instead of hanging. 30 seconds
 * covers a public server's TLS handshake, OAuth discovery and tool listing,
 * and it stays well inside the host's own 60-second tolerance for a single
 * tool call, so mounting a server is never held to a tighter budget than one
 * call against a server that already answered. A genuinely slow server can
 * declare its own `startupTimeoutMs`.
 */
export declare const DEFAULT_STARTUP_TIMEOUT_MS = 30000;
/** Valid `serverName`, kept below the public tool-name budget. */
export declare const SERVER_NAME_PATTERN: RegExp;
/**
 * Loopback callback tuning for the OAuth browser leg. The redirect listener
 * binds `127.0.0.1`; port `0` (the default) picks an ephemeral port, which
 * RFC 8252 §7.3 loopback redirects permit.
 */
export interface OAuthStorageConfig {
    /** Fixed loopback port for the authorization redirect; `0` picks one ephemally. */
    callbackPort?: number;
}
/**
 * OAuth 2.1 authorization config for a Streamable HTTP (or legacy SSE)
 * server. The MCP authorization flow (RFC 9728 discovery, dynamic client
 * registration, PKCE, refresh) is performed by the SDK: on the server's `401`
 * challenge the transport opens a loopback browser authorization, and granted
 * tokens persist through the credentials service when one is mounted.
 *
 * Defaults to enabled — servers that never challenge are unaffected (the
 * provider only activates on a `401`), so a suite needs no OAuth declaration
 * for the flow to work.
 */
export interface OAuthConfig {
    /** Enable the OAuth flow (default `true`; set `false` to opt out explicitly). */
    enabled?: boolean;
    /** Space-separated scope string requested during authorization, when the server needs one. */
    scope?: string;
    /** Loopback callback tuning; omission uses an ephemeral port and the defaults. */
    storage?: OAuthStorageConfig;
}
/** Config for connecting to an MCP server via a spawned child process over stdio. */
export interface StdioConfig extends McpServerPolicy {
    /** Selects child-process stdio transport. */
    transport: 'stdio';
    /**
     * Stable local namespace for this server's model-facing tool names
     * (`mcp__<serverName>__<rawName>`). Must match `[A-Za-z0-9_-]{1,32}` and be
     * unique across live bridge instances.
     */
    serverName: string;
    /** Executable used to start the server. */
    command: string;
    /** Arguments passed directly, without shell interpolation. */
    args: string[];
    /** Extra env vars merged on top of scrubbed ambient env. */
    env: Record<string, string>;
    /** Working directory for the child process. */
    cwd: string;
    /** Per-tool-call timeout in milliseconds. */
    toolCallTimeoutMs: number;
    /** Fail plugin activation when the initial connection or tool synchronization fails. */
    failOnStartupError: boolean;
    /** Automatic reconnect policy after a lost connection; omission uses the defaults. */
    reconnect?: ReconnectConfig;
}
/** Config for connecting to an MCP server over Streamable HTTP. */
export interface StreamableHttpConfig extends McpServerPolicy {
    /** Selects Streamable HTTP transport. */
    transport: 'streamable-http';
    /** Stable local namespace — see {@link StdioConfig.serverName}. */
    serverName: string;
    /** MCP endpoint URL. */
    url: string;
    /** Additional headers attached to MCP requests. */
    headers: Record<string, string>;
    /** OAuth 2.1 authorization (default enabled — see {@link OAuthConfig}); set `enabled: false` to opt out. */
    auth?: OAuthConfig;
    /** Per-tool-call timeout in milliseconds. */
    toolCallTimeoutMs: number;
    /** Fail plugin activation when the initial connection or tool synchronization fails. */
    failOnStartupError: boolean;
    /** Automatic reconnect policy after a lost connection; omission uses the defaults. */
    reconnect?: ReconnectConfig;
}
/**
 * Config for connecting to an MCP server over the legacy HTTP+SSE transport
 * (the pre-Streamable-HTTP protocol some older servers still speak). The SDK
 * owns the protocol pairing; OAuth semantics mirror the Streamable HTTP case.
 */
export interface SseConfig extends McpServerPolicy {
    /** Selects the legacy HTTP+SSE transport. */
    transport: 'sse';
    /** Stable local namespace — see {@link StdioConfig.serverName}. */
    serverName: string;
    /** SSE endpoint URL the server advertises. */
    url: string;
    /** Additional headers attached to both the SSE stream and endpoint requests. */
    headers: Record<string, string>;
    /** OAuth 2.1 authorization (default enabled — see {@link OAuthConfig}). */
    auth?: OAuthConfig;
    /** Per-tool-call timeout in milliseconds. */
    toolCallTimeoutMs: number;
    /** Fail plugin activation when the initial connection or tool synchronization fails. */
    failOnStartupError: boolean;
    /** Automatic reconnect policy after a lost connection; omission uses the defaults. */
    reconnect?: ReconnectConfig;
}
/** Configuration for one stdio, Streamable HTTP, or legacy SSE MCP server. */
export type Config = StdioConfig | StreamableHttpConfig | SseConfig;
/**
 * Validate one programmatically-built config. Programmatic construction
 * bypasses any schema layer, so every invariant the bridge relies on is
 * re-judged here — a misconfiguration rejects the mount with an actionable
 * error before any connection is attempted.
 * @param config - raw bridge config built by `mcp-config.ts`.
 * @returns the same config, narrowed to the validated shape.
 */
export declare function validateConfig(config: Config): Config;
