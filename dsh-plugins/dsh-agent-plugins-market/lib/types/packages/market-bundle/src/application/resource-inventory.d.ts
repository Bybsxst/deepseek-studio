/**
 * The project resource window's installed inventory.
 *
 * One aggregation over the data planes that already exist — the market
 * overview (installed suites), the three user panels (skills, commands,
 * agents), the MCP status surface, and the LSP status surface — assembled
 * here into the row shape the window renders. No second scan pipeline runs:
 * every row cites the source of truth that already feeds the settings panels,
 * and the per-entry enable flags come from the workspace filter state.
 *
 * @module application/resource-inventory
 */
import type { Catalog } from './catalog.js';
import type { PanelResourceStore } from '../../../market-runtime/src/index.js';
import type { ResourceFavoriteWire, ResourceWindowPayload } from '../../../market-contracts/src/contracts/resource-window.js';
import type { ResourceFilters } from '../../../market-runtime/src/index.js';
/** Structural catalog surface the inventory reads. */
interface InventoryCatalog {
    overview(): Promise<import('../../../market-contracts/src/contracts/market.js').OverviewPayload>;
    mcpStatus(): Promise<import('../../../market-contracts/src/contracts/mcp-status.js').McpStatusPayload>;
    lspStatus(): Promise<import('../../../market-contracts/src/contracts/lsp-status.js').LspStatusPayload>;
}
/** Structural filter state the inventory reads (implemented by the runtime service). */
export interface InventoryFilterSource {
    currentFilters(): ResourceFilters;
    favorites(): Promise<ResourceFavoriteWire[]>;
}
/** The stores and services one inventory read needs. */
export interface ResourceInventoryDeps {
    catalog: InventoryCatalog | Catalog;
    panels: {
        skills: PanelResourceStore;
        commands: PanelResourceStore;
        agents: PanelResourceStore;
    };
    filters: InventoryFilterSource;
    /** The workspace label the header chip shows; defaults to the process cwd. */
    workspace?: string;
}
/** Build one window payload from the live stores. */
export declare function buildResourceWindow(deps: ResourceInventoryDeps): Promise<ResourceWindowPayload>;
export {};
