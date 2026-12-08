/** Resolve MCP `${NAME}` placeholders through the optional DSH credentials seam. */
import type { Context } from '@deepseek-ai/cordis';
import type { McpCredentialResolver } from '../../application/mcp/mcp-config.js';
/**
 * Build the resolver used at mount time. Standard DSH profiles provide
 * `ctx.credentials`; minimal profiles retain the historical process-env
 * fallback so MCP mounting remains backwards compatible.
 */
export declare function mcpCredentialResolver(ctx: Context): McpCredentialResolver;
