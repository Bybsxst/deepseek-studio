import { scopeOf } from '@deepseek-ai/dsh-scope';
const registrations = new WeakMap();
/** Publish identity before tools/change can expose a new definition; remove it after unregistering. */
export function registerOwnedBridgeTool(ctx, serverName, definition, register) {
    let entries = registrations.get(ctx.root);
    if (entries === undefined)
        registrations.set(ctx.root, (entries = new Set()));
    const entry = { definition, serverName, scope: scopeOf(ctx) };
    entries.add(entry);
    try {
        const unregister = register();
        return () => {
            unregister();
            entries.delete(entry);
        };
    }
    catch (error) {
        entries.delete(entry);
        throw error;
    }
}
/** Exact definitions owned by bridge instances in this registration scope, independent of presentation mode. */
export function bridgeToolRegistrations(ctx) {
    const scope = scopeOf(ctx);
    return [...(registrations.get(ctx.root) ?? [])].filter(entry => entry.scope === scope);
}
