/**
 * Build the resolver used at mount time. Standard DSH profiles provide
 * `ctx.credentials`; minimal profiles retain the historical process-env
 * fallback so MCP mounting remains backwards compatible.
 */
export function mcpCredentialResolver(ctx) {
    const host = ctx;
    const service = host.get?.('credentials');
    if (typeof service?.resolve === 'function') {
        return {
            resolve: ref => service.resolve(ref)
        };
    }
    return {
        async resolve(ref) {
            const value = process.env[ref];
            return value === undefined || value === '' ? undefined : { value, source: 'env' };
        }
    };
}
