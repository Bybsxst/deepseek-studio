/**
 * The seams a catalog runs on when nothing is wired. The MCP backend writer
 * rejects rather than silently accepting a choice nothing can persist.
 */
export const defaultCatalogPorts = {
    mcpToolSnapshot: () => [],
    credentialsStore: undefined,
    mcpRemount: () => { },
    mcpRemountAll: () => { },
    mcpServerOwner: () => undefined,
    mcpDemandedMounts: () => [],
    mcpConnections: () => [],
    lspStatusSource: { diagnosticsSnapshot: () => new Map(), hasLiveMounts: () => false },
    lspRestart: () => { },
    mcpBackend: async () => 'builtin',
    localePreference: () => 'zh',
    menuRowIdentities: async () => [],
    translationProviders: [],
    translationProviderIdentity: () => 'none',
    downloadRegion: async () => 'auto'
};
/** Fill in every seam the composition root left unwired. */
export function resolveCatalogPorts(overrides = {}) {
    return { ...defaultCatalogPorts, ...overrides };
}
