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
/** Default timeout for individual MCP tool calls (ms). */
export const DEFAULT_TOOL_CALL_TIMEOUT_MS = 60_000;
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
export const DEFAULT_STARTUP_TIMEOUT_MS = 30_000;
/** Valid `serverName`, kept below the public tool-name budget. */
export const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
/**
 * Validate one programmatically-built config. Programmatic construction
 * bypasses any schema layer, so every invariant the bridge relies on is
 * re-judged here — a misconfiguration rejects the mount with an actionable
 * error before any connection is attempted.
 * @param config - raw bridge config built by `mcp-config.ts`.
 * @returns the same config, narrowed to the validated shape.
 */
export function validateConfig(config) {
    const fields = config;
    for (const field of ['enabledTools', 'disabledTools']) {
        if (fields[field] !== undefined && (!Array.isArray(fields[field]) || !fields[field].every(name => typeof name === 'string')))
            throw new Error(`bridge config ${field} must be an array of strings`);
    }
    if (fields.startupTimeoutMs !== undefined && (!Number.isFinite(fields.startupTimeoutMs) || fields.startupTimeoutMs <= 0 || fields.startupTimeoutMs > 2_147_483_647))
        throw new Error('bridge config startupTimeoutMs must be a positive finite timeout within the timer range');
    if (!SERVER_NAME_PATTERN.test(config.serverName)) {
        throw new Error(`bridge config serverName "${config.serverName}" must match ${String(SERVER_NAME_PATTERN)}`);
    }
    if (!Number.isFinite(fields.toolCallTimeoutMs) || fields.toolCallTimeoutMs <= 0) {
        throw new Error(`bridge config toolCallTimeoutMs must be a positive finite number`);
    }
    if (typeof fields.failOnStartupError !== 'boolean') {
        throw new Error('bridge config failOnStartupError must be a boolean');
    }
    if (config.transport === 'stdio' && (typeof config.command !== 'string' || config.command === '')) {
        throw new Error('bridge stdio config requires a command');
    }
    if (config.transport !== 'stdio' && (typeof config.url !== 'string' || config.url === '')) {
        throw new Error(`bridge ${config.transport} config requires a url`);
    }
    return config;
}
