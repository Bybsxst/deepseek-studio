/**
 * The market's self-built MCP client bridge plugin: connects to one external
 * MCP server and registers its tools on the harness ToolRuntime under
 * server-qualified public names (`mcp__<serverName>__<rawName>`). One plugin
 * instance per server; the mount registry loads instances through
 * `ctx.plugin` exactly like the host's own client, so reconcile, retry,
 * rollback, and HMR semantics are unchanged.
 *
 * Namespace plugin (named exports, no default export). Lifecycle is
 * effect-scoped: disposal disconnects from the server, unregisters all tools,
 * and releases the `serverName` namespace reservation. HMR hot-swaps by
 * disposing the old instance and creating a new one; identical `serverName`
 * reproduces identical public tool names.
 *
 * This replaces the runtime dependency on the host's `dsh-mcp-client`
 * package: stdio, Streamable HTTP (with OAuth 2.1), and legacy SSE all run
 * inside this plugin from the market's own `@modelcontextprotocol/sdk`
 * dependency.
 *
 * @module runtime/mcp-client/bridge
 */
import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../../../application/mcp/mcp-bridge-config.js';
/** Cordis plugin name used by loader diagnostics. */
export declare const name = "market-mcp-client";
/** Services required by this plugin. */
export declare const inject: string[];
/**
 * Connect one MCP server and publish its initial tool generation before
 * activation. Remains explicitly `async`: Cordis treats a prototype-bearing
 * ordinary function as a constructor, whose returned Promise is not startup
 * work.
 * @param ctx - plugin context carrying the tool registry.
 * @param config - resolved transport and server namespace configuration.
 * @returns startup readiness after connection and initial tool discovery settle.
 */
export declare function apply(ctx: Context, config: Config): Promise<void>;
