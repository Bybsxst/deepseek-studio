/** Read-only project resources reuse the full user-facing detail and document readers. */
import type { CatalogPort as Catalog } from '../../../market-runtime/src/index.js';
import { createPanelResources } from '../../../market-runtime/src/index.js';
import type { McpToolSnapshot } from '../../../market-contracts/src/ports/ports.js';
import type { McpMountDiagnostic } from '../../../market-contracts/src/contracts/mcp.js';
import type { Suite } from '../../../market-contracts/src/model/types.js';
import type { UserPanelKind } from '../../../market-contracts/src/contracts/market.js';
/** What one session's workspace can read: the project suites plus the full user-facing detail readers. */
export type ProjectExtensionReader = ReturnType<typeof createProjectExtensionResources>;
export declare function createProjectExtensionResources(catalog: Catalog, users: Parameters<typeof createPanelResources>[1], cwd: string): {
    panels: Record<UserPanelKind, import("../../../market-runtime/src/index.js").PanelResourceStore>;
    suites: () => Promise<Suite[]>;
    suiteDetail(sourceId: string, suiteId: string): Promise<import("../../../market-contracts/src/contracts/market.js").SuiteDetail>;
    /**
     * One document of this workspace's suite, on any of the three surfaces.
     *
     * The lookup stays in Catalog — one reader for skills, commands and agents — and
     * the project cwd only selects which snapshot answers. Re-scanning here would
     * duplicate the catalog's own identity handling.
     */
    suiteDocument(sourceId: string, suiteId: string, kind: UserPanelKind, name: string): Promise<import("../../../market-contracts/src/contracts/market.js").SuiteDocumentText>;
    /** The same document's translation, answered from this workspace's snapshot. */
    suiteDocumentTranslation(sourceId: string, suiteId: string, kind: UserPanelKind, name: string, retry?: boolean): Promise<import("@dsh-market/contracts/contracts/translation").DocumentTranslation>;
    mcpStatus(diagnostics?: McpMountDiagnostic[], observed?: readonly McpToolSnapshot[]): Promise<import("@dsh-market/contracts/contracts/mcp-status").McpStatusPayload>;
    lspStatus(): Promise<import("@dsh-market/contracts/contracts/lsp-status").LspStatusPayload>;
};
