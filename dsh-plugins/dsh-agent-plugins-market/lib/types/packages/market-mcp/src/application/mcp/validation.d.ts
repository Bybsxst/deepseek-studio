/** One rejected value, with the field it belongs to when the schema knows it. */
export interface McpFieldError {
    /** Dotted path inside the server object; empty for a problem with the document itself. */
    field: string;
    message: string;
}
/**
 * A rejected MCP configuration. The message keeps the flat form the API has
 * always returned, and `fields` carries the same reasons keyed by field so the
 * editor can put each one beside its input.
 */
export declare class McpConfigError extends Error {
    readonly fields: McpFieldError[];
    constructor(fields: McpFieldError[]);
}
export { restoreRedactedConfig } from '../../../../market-contracts/src/redaction.js';
/**
 * Validate one service definition before it is stored.
 *
 * A service the user declared themselves is local data rather than a
 * distributable package: keys this client does not know are kept as written
 * instead of being rejected by the closed-set package schema, and the
 * package-only rules (bare command names, plugin-relative paths) stay off.
 */
export declare function validateServerMcp(root: string, key: string, config: unknown, options?: {
    userOwned?: boolean;
}): Promise<import("@dsh-market/contracts").McpServer>;
