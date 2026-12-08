import type { ResourceFace } from '../../market-contracts/src/contracts/resource-window.js';
import { type ResourceInventoryDeps } from './application/resource-inventory.js';
/** What the window routes need from the composition root. */
export interface ResourceRouteDeps extends ResourceInventoryDeps {
    /** Flip one entry; the service persists and reconciles. */
    setEntry(face: ResourceFace, entryId: string, enabled: boolean): Promise<unknown>;
    /** Apply one favorite's complete snapshot (six switches plus entry filters). */
    applyFavorite(id: string): Promise<void>;
    /** Save the current workspace state as one named favorite; returns its id. */
    saveFavorite(name: string): Promise<string>;
    /** Drop one favorite by id. */
    deleteFavorite(id: string): Promise<void>;
    /** Reset this workspace to the installed default: no entry filters, every surface switch on. */
    resetWorkspace(): Promise<void>;
}
/** Mount the resource-window routes; returns the disposer releasing them all. */
export declare function mountResourceRoutes(hostCtx: unknown, deps: ResourceRouteDeps): () => void;
