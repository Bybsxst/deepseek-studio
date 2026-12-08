/** Reading the model-facing MCP tools the host registry currently exposes. */
import type { Context } from '@deepseek-ai/cordis';
/** One MCP tool observed from the DSH tool registry. */
export interface McpToolSnapshot {
    name: string;
    description?: string;
    /** The input schema the server advertised, when the host exposes it. */
    parameters?: unknown;
}
/**
 * The MCP tools the host currently publishes to the model.
 *
 * Read through the tools service's own listing API rather than its internal
 * layer structure. `schemas()` deep-clones each tool's parameter schema, so a
 * failure inside it degrades to an empty observation instead of taking the
 * status surface down.
 * @param tools - the host tools service, when it is mounted.
 * @returns one entry per `mcp__`-namespaced tool.
 */
export declare function inspectToolRegistry(tools: unknown): McpToolSnapshot[];
/** Read the tools service off the plugin context, when the host mounts one. */
export declare function toolsServiceOf(ctx: Context): unknown;
