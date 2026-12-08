import { type McpSuiteConfig, type Suite } from '../../../../market-contracts/src/model/types.js';
export declare const USER_MCP_SOURCE = "@user-mcp";
export declare const USER_MCP_SUITE = "user-mcp";
/**
 * Whether one suite is the user's own declaration file rather than a package.
 *
 * These servers are local data the user authored, so they are also the one
 * suite whose servers own the top-level MCP namespace: they mount under their
 * own server key instead of a suite-namespaced one (see `deriveServerName` in
 * `mcp-config.ts`).
 */
export declare function isUserMcpSuite(suite: Pick<Suite, 'sourceId' | 'id'>): boolean;
/**
 * Load the user's own MCP declaration file.
 *
 * The suite always carries an `mcp` document — an absent or malformed
 * `mcp.json` leaves an empty one — so callers read `.mcp.servers` directly
 * instead of re-checking the optional field.
 */
export declare function loadUserMcpSuite(agentsRoot: string): Promise<Suite & {
    mcp: McpSuiteConfig;
}>;
/** Add one service atomically; reject collisions and malformed config before writing. */
export declare function addUserMcpServer(agentsRoot: string, name: string, server: unknown): Promise<void>;
/**
 * Validate an addition without publishing it. Call the returned atomic write
 * once, within the same serialized mutation, after any policy has been saved.
 */
export declare function prepareUserMcpServer(agentsRoot: string, name: string, server: unknown): Promise<() => Promise<void>>;
/**
 * Validate a removal without publishing it. Call the returned atomic write once,
 * within the same serialized mutation, after the plan is settled.
 *
 * The file is re-read rather than rebuilt from the parsed suite: rebuilding
 * would drop top-level keys this client does not model and rewrite the other
 * declarations into the parsed shape, while a removal must change exactly one
 * key. A file the loader rejected is refused here for the same reason creation
 * refuses it — the write would otherwise discard a declaration nothing could
 * read.
 */
export declare function prepareUserMcpServerRemoval(agentsRoot: string, name: string): Promise<() => Promise<void>>;
/** The user's hand-written MCP declaration file: `<agentsRoot>/mcp.json`. */
export declare function userMcpPath(agentsRoot: string): string;
