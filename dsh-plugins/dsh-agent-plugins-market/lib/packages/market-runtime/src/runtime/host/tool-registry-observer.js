/** Reading the model-facing MCP tools the host registry currently exposes. */
import { optionalService } from '../core/context.js';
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
export function inspectToolRegistry(tools) {
    const service = tools;
    if (service === undefined || typeof service !== 'object' || service === null)
        return [];
    if (typeof service.schemas !== 'function')
        return [];
    try {
        const output = [];
        for (const schema of service.schemas()) {
            if (!schema.name.startsWith('mcp__'))
                continue;
            const description = typeof schema.description === 'string' ? schema.description : undefined;
            output.push({
                name: schema.name,
                ...(description === undefined ? {} : { description }),
                ...(schema.parameters === undefined ? {} : { parameters: schema.parameters })
            });
        }
        return output;
    }
    catch {
        return [];
    }
}
/** Read the tools service off the plugin context, when the host mounts one. */
export function toolsServiceOf(ctx) {
    return optionalService(ctx, 'tools');
}
