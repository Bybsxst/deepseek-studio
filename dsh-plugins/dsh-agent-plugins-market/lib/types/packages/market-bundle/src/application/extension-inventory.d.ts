import type { CatalogPort as Catalog } from '../../../market-runtime/src/index.js';
import type { PanelResourceStore } from '../../../market-runtime/src/index.js';
import { type ExtensionResource } from '../../../market-contracts/src/contracts/extension-presets.js';
import type { UserPanelEntryWire, UserPanelKind } from '../../../market-contracts/src/contracts/market.js';
import type { OutputStylesPayload } from '../../../market-contracts/src/contracts/output-styles.js';
import type { InstructionsPayload } from '../../../market-contracts/src/contracts/instructions.js';
import { type Suite } from '../../../market-contracts/src/model/types.js';
import type { McpSuiteOverrides } from '../../../market-mcp/src/index.js';
import type { ExtensionSuiteCandidate } from '../../../market-runtime/src/index.js';
export interface ExtensionInventoryPorts {
    catalog: Pick<Catalog, 'overview' | 'mcpStatus' | 'lspStatus'>;
    panels: Record<UserPanelKind, Pick<PanelResourceStore, 'list'>>;
    /** The output styles the preset can carry as one choice. */
    outputStyles?: () => Promise<OutputStylesPayload>;
    /** The instruction chain, so a preset can list the prompt files it covers. */
    instructions?: () => Promise<InstructionsPayload>;
}
/** Shared options every mode honours. */
interface ExtensionInventoryBaseOptions {
    sessionId?: string;
    mcpSessionControl?: boolean;
    /** Legacy mode: installed/local suites without validated declarations. */
    projectSuites?: readonly Suite[];
    /**
     * Suites whose hook declarations this read publishes. The session inventory
     * lists project hooks, installed user-dimension suites and the @user-hooks
     * suite here; it stays separate from {@link projectSuites} so project owner
     * addressing keeps its meaning. Absent, the hook source is projectSuites.
     */
    hookSuites?: readonly Suite[];
}
/** Candidate mode: the override data must be explicit, because a missing value would read as "enabled". */
export interface ExtensionInventoryCandidateOptions extends ExtensionInventoryBaseOptions {
    /** Validated declarations from the parse owner; `validSurfaces` is the availability evidence. */
    candidates: readonly ExtensionSuiteCandidate[];
    /** Per-suite MCP overrides, keyed by resource id. Required: absence is never "on". */
    mcpOverrides: ReadonlyMap<string, McpSuiteOverrides>;
    /** LSP server ids the user disabled, in the identity the LSP rows use. Required for the same reason. */
    lspDisabledIds: ReadonlySet<string>;
}
/** Legacy mode: no candidates, so no validated-surface or override data exists. */
export interface ExtensionInventoryLegacyOptions extends ExtensionInventoryBaseOptions {
    candidates?: undefined;
    mcpOverrides?: undefined;
    lspDisabledIds?: undefined;
}
export type ExtensionInventoryOptions = ExtensionInventoryCandidateOptions | ExtensionInventoryLegacyOptions;
/** Suite panel ids are JSON tuples, not display names or flattened command identifiers. */
export declare function suiteResourceOwner(entry: UserPanelEntryWire): string | undefined;
export declare function readExtensionInventory(ports: ExtensionInventoryPorts, options?: ExtensionInventoryOptions): Promise<ExtensionResource[]>;
export { extensionResourceEnabled } from '../../../market-runtime/src/index.js';
