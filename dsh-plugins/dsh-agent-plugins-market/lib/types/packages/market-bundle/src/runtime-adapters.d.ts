/**
 * The composition root's mount adapters for the runtime coordinator.
 *
 * The runtime package drives MCP and LSP through structural ports; this module
 * is the one place that knows which registries implement them, so the concrete
 * transport packages stay out of the runtime's import graph. Construction here
 * mirrors what the coordinator used to do itself: the same constructor
 * arguments, and the plugin data root still set by the coordinator.
 *
 * @module runtime-adapters
 */
import type { Context } from '@deepseek-ai/cordis';
import type { McpMountFactory, RuntimeMounts, SharedMcpMountPort } from '../../market-runtime/src/index.js';
/**
 * Build the shared-service MCP adapter over one context.
 *
 * The mount registry stays the sole owner of its transport state: this wrapper
 * only adds the mount proof, which needs the registry's own server-name
 * derivation, and forwards every other call unchanged.
 * @param ctx - the context the registry mounts through.
 * @param dataRoot - the plugin data root the registry stores overrides under.
 * @returns the MCP adapter the coordinator drives.
 */
export declare function createSharedMcpMount(ctx: Context, dataRoot: string): SharedMcpMountPort;
/**
 * Create one MCP mount for an agent-scoped contributor.
 *
 * The contributor mounts into contexts it does not own, so it takes the factory
 * and calls it per context; the adapter is the same object the coordinator
 * drives, which keeps one registry implementation behind both seams.
 * @param ctx - the context the mount registers into.
 * @param dataRoot - the plugin data root the mount stores overrides under.
 * @returns the MCP mount for that context.
 */
export declare const createMcpMount: McpMountFactory;
/**
 * Build both mount adapters one reconciler drives.
 * @param ctx - the context the registries mount through.
 * @param dataRoot - the plugin data root the MCP registry stores overrides under.
 * @returns the MCP and LSP adapters for that reconciler.
 */
export declare function createRuntimeMounts(ctx: Context, dataRoot: string): RuntimeMounts;
