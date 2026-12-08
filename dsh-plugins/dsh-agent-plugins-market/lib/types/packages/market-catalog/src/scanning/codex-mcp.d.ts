/** Codex TOML MCP tables normalize into the existing transport and credential contracts. */
import type { McpServer } from '../../../market-contracts/src/model/types.js';
/** Unknown or malformed server options reject that server; other servers stay independently usable. */
export declare function normalizeCodexMcp(raw: Record<string, unknown>, errors: string[]): Record<string, McpServer>;
