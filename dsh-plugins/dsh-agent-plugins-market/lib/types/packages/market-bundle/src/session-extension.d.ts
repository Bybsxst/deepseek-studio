import type { Context } from '@deepseek-ai/cordis';
import type { ExtensionHookRunInput, ExtensionHooksOverview } from '../../market-contracts/src/contracts/extension-presets.js';
import type { OutputStylesPayload } from '../../market-contracts/src/contracts/output-styles.js';
import type { InstructionsPayload } from '../../market-contracts/src/contracts/instructions.js';
import type { Suite } from '../../market-contracts/src/model/types.js';
import { ScopedExtensionContributors, projectAgentRoles, type InventoryRetryPolicy, type ExtensionSuiteCandidate, type RuntimeReconciler, type HostTranslate, type createUserPanelStores, type createPanelResources } from '../../market-runtime/src/index.js';
import type { Catalog } from './application/catalog.js';
import type { SuiteRouteSessionResolver } from './routes.js';
interface SessionExtensionOptions {
    ctx: Context;
    dataRoot: string;
    agentsRoot: string;
    runtime: RuntimeReconciler;
    hostLocale: {
        t: HostTranslate;
    };
    /** Resolved schedule for re-reading a session whose inventory read did not land. */
    inventoryRetry?: InventoryRetryPolicy;
}
/**
 * The prompt layer the preset manager lists.
 *
 * A preset can carry an output style and can only read the instruction chain, so the
 * inventory needs both reads. They arrive through a getter because the composition root
 * builds these services after this module: nothing calls it before a session asks.
 */
export interface PromptLayerPorts {
    /** The styles one workspace can choose from, and which one is chosen. */
    outputStyles(workspace: string): Promise<OutputStylesPayload>;
    /** Make one style the workspace's choice. */
    selectStyle(workspace: string, styleId: string): Promise<unknown>;
    /** The instruction chain the host would inject for one workspace. */
    instructions(workspace: string): Promise<InstructionsPayload>;
}
interface SessionExtensionSources {
    catalog: Catalog;
    panels: ReturnType<typeof createUserPanelStores>;
    resources: ReturnType<typeof createPanelResources>;
    readUserDeclarations: () => Promise<ExtensionSuiteCandidate[]>;
    promptLayer?: () => PromptLayerPorts | undefined;
}
interface SessionExtensions {
    mount(sources: SessionExtensionSources): void;
    invalidate(invalidateDefaultSkills: () => void): void;
    refresh(): Promise<void> | undefined;
    commandRegistrations(): ReturnType<ScopedExtensionContributors['registrations']>;
    roles: (parent?: unknown) => Promise<{
        entries: Awaited<ReturnType<typeof projectAgentRoles>>;
        complete: boolean;
    }>;
    session(): SuiteRouteSessionResolver | undefined;
}
/** The catalog reads the settings Hooks page needs. */
type HooksOverviewCatalog = Pick<Catalog, 'enabledUserSuites' | 'installedOverview' | 'mcpStatus' | 'lspStatus'>;
export declare function readHooksOverview(catalog: HooksOverviewCatalog): Promise<ExtensionHooksOverview>;
/** One dry run's resolved declaration: the command the catalog published, or the stable code that names why none resolved. */
export type HookDeclarationResolution = {
    command: string;
    timeoutSec?: number;
    suite: Suite;
} | {
    error: string;
};
/**
 * Resolve one dry run's declaration from the same rows the Hooks overview
 * publishes.
 *
 * The caller passes the suites to search, so a session's project hooks join
 * user and installed rows without changing how identity is built. The command
 * comes from the scanned declaration; the request carries identity only.
 * @param catalog - the catalog status reads the overview uses.
 * @param suites - the suites whose hook rows the lookup may match.
 * @param input - the declaration address from the client.
 * @returns the resolved command with its suite, or a stable error code.
 */
export declare function resolveHookDeclaration(catalog: HooksOverviewCatalog, suites: readonly Suite[], input: ExtensionHookRunInput): Promise<HookDeclarationResolution>;
/**
 * Create the stable readers before catalog initialization. Mount only after its sources are loaded.
 * Call mount once. Host injection owns start and disposal; construction registers nothing.
 */
export declare function createSessionExtensions({ ctx, dataRoot, runtime, hostLocale, inventoryRetry }: SessionExtensionOptions): SessionExtensions;
export {};
