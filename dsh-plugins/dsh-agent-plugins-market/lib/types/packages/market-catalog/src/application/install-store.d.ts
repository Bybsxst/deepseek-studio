import { type SourceRef, type SuiteSurfaceKey } from '../../../market-contracts/src/model/types.js';
import { type CatalogContext } from './catalog-context.js';
import { type SourceStore } from './source-store.js';
export declare class InstallStore {
    private readonly context;
    private readonly sources;
    constructor(context: CatalogContext, sources: SourceStore);
    /** Install a suite from a source and enable it. The client confirms the
     * injected surfaces (skills / MCP / hooks / commands) in a pre-install
     * dialog before this runs; disabling afterwards is always available. */
    install(sourceId: string, suiteId: string): Promise<void>;
    /** Uninstall a suite while retaining the source checkout. */
    uninstall(sourceId: string, suiteId: string): Promise<void>;
    /** Enable or disable an installed suite. */
    setEnabled(sourceId: string, suiteId: string, enabled: boolean): Promise<void>;
    /** Enable or disable one runtime surface of an installed suite. */
    setSurface(sourceId: string, suiteId: string, surface: SuiteSurfaceKey, enabled: boolean): Promise<void>;
    /** Append seeded sources missing from user state and persist them. */
    mergeSources(sources: SourceRef[]): Promise<void>;
    private setInstalled;
}
