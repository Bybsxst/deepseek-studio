/** Browser-safe market wire records and route constants shared by host and client. */
/** Prefix for all Agent Plugins Market HTTP routes. */
export const MARKET_API_PREFIX = '/api/agent-plugins/';
/** Fixed Agent Plugins Market HTTP routes. */
export const MARKET_ROUTES = {
    overview: `${MARKET_API_PREFIX}overview`,
    surfaceToggles: `${MARKET_API_PREFIX}surface-toggles`,
    setSurfaceToggle: `${MARKET_API_PREFIX}surface-toggles/set`,
    mcpStatus: `${MARKET_API_PREFIX}mcp-status`,
    addMcpServer: `${MARKET_API_PREFIX}mcp-servers/add`,
    removeMcpServer: `${MARKET_API_PREFIX}mcp-servers/remove`,
    lspStatus: `${MARKET_API_PREFIX}lsp-status`,
    lspServers: `${MARKET_API_PREFIX}lsp-servers`,
    addLspServer: `${MARKET_API_PREFIX}lsp-servers/add`,
    migrateLspSeam: `${MARKET_API_PREFIX}lsp-servers/migrate-seam`,
    /**
     * Rebuild every live language-server mount (POST). The seam exposes no death
     * signal, so this is the only way to replace a provider that died in place.
     */
    lspRestart: `${MARKET_API_PREFIX}lsp-restart`,
    serverConfig: `${MARKET_API_PREFIX}server-config`,
    saveServerConfig: `${MARKET_API_PREFIX}server-config/save`,
    config: `${MARKET_API_PREFIX}config`,
    modelCatalog: `${MARKET_API_PREFIX}model-catalog`,
    suite: `${MARKET_API_PREFIX}suite`,
    /**
     * One suite document's authored text (GET). The query names the suite, the
     * surface, and the document — `{ sourceId, suiteId, kind, name }` — and the
     * body is read server-side when a reader opens the row, so the detail payload
     * never carries a document's bytes.
     */
    suiteDocument: `${MARKET_API_PREFIX}suite/document`,
    /**
     * One suite document's translation (POST). The body names the suite and the
     * document — `{ sourceId, suiteId, kind, name }` — and never carries text, so
     * this is the market detail page's counterpart of
     * {@link userPanelTranslationRoute}: the file is re-read server-side.
     */
    suiteDocumentTranslation: `${MARKET_API_PREFIX}suite/document/translation`,
    addSource: `${MARKET_API_PREFIX}sources/add`,
    updateSource: `${MARKET_API_PREFIX}sources/update`,
    adoptSource: `${MARKET_API_PREFIX}sources/adopt`,
    removeSource: `${MARKET_API_PREFIX}sources/remove`,
    refreshSource: `${MARKET_API_PREFIX}sources/refresh`,
    install: `${MARKET_API_PREFIX}install`,
    uninstall: `${MARKET_API_PREFIX}uninstall`,
    setEnabled: `${MARKET_API_PREFIX}set-enabled`,
    setSurface: `${MARKET_API_PREFIX}set-surface`,
    mcpOverrides: `${MARKET_API_PREFIX}mcp-overrides`,
    setMcpOverride: `${MARKET_API_PREFIX}set-mcp-override`,
    setMcpServerEnabled: `${MARKET_API_PREFIX}set-mcp-server-enabled`,
    setMcpServerTool: `${MARKET_API_PREFIX}set-mcp-server-tool`,
    mcpRetry: `${MARKET_API_PREFIX}mcp-retry`,
    mcpReauthorize: `${MARKET_API_PREFIX}mcp-reauthorize`,
    mcpBackend: `${MARKET_API_PREFIX}mcp-backend`,
    userPanel: `${MARKET_API_PREFIX}user-panel`,
    menuRowFaces: `${MARKET_API_PREFIX}menu-row-faces`,
    clearTranslations: `${MARKET_API_PREFIX}translations/clear`,
    /**
     * This workspace's stowed tab layout (GET), and the write that replaces it
     * (POST). The document is per workspace, so no path or body carries one.
     */
    tabLayout: `${MARKET_API_PREFIX}tab-layout`,
    setTabLayout: `${MARKET_API_PREFIX}tab-layout/set`,
    /** Reorder the row without touching the stow list. The body carries `order`. */
    setTabOrder: `${MARKET_API_PREFIX}tab-layout/order`
};
/** Build one user-panel list route URL (`GET`, no mutation). */
export function userPanelRoute(kind) {
    return `${MARKET_ROUTES.userPanel}/${kind}`;
}
/**
 * Build the document-translation route URL for one panel's entries (POST).
 *
 * It sits under the entry segment because it translates one entry's document,
 * and it is a POST because it queues provider work — the entry it names is the
 * only input, and the server re-reads that entry rather than trusting text
 * from the page.
 */
export function userPanelTranslationRoute(kind) {
    return `${userPanelRoute(kind)}/entry/translation`;
}
/** Build one user-panel mutation route URL (all POSTs). */
export function userPanelMutationRoute(kind, mutation, name) {
    const base = `${userPanelRoute(kind)}/${mutation}`;
    return name === undefined ? base : `${base}?name=${encodeURIComponent(name)}`;
}
/** Build a suite-detail URL without duplicating route or query encoding logic. */
export function suiteRoute(sourceId, suiteId) {
    return `${MARKET_ROUTES.suite}?sourceId=${encodeURIComponent(sourceId)}&suiteId=${encodeURIComponent(suiteId)}`;
}
/** Build a suite-document URL without duplicating route or query encoding logic. */
export function documentRoute(sourceId, suiteId, kind, name) {
    return `${MARKET_ROUTES.suiteDocument}?sourceId=${encodeURIComponent(sourceId)}&suiteId=${encodeURIComponent(suiteId)}&kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(name)}`;
}
