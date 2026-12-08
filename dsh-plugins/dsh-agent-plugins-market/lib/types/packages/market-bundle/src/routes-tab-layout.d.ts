import { type TabLayoutWire } from '../../market-contracts/src/contracts/tab-layout.js';
/** What the tab-layout routes need from the composition root. */
export interface TabLayoutRouteService {
    /** The live layout. */
    currentLayout(): TabLayoutWire;
    /** Replace the stow list and resolve with the committed layout. */
    setHidden(hidden: unknown): Promise<TabLayoutWire>;
    /** Replace the row order and resolve with the committed layout. */
    setOrder(order: unknown): Promise<TabLayoutWire>;
}
/**
 * Mount the tab-layout routes; returns the disposer releasing them.
 * @param hostCtx - the host context carrying the web server.
 * @param service - the live tab-layout owner.
 * @returns the disposer releasing both routes.
 */
export declare function mountTabLayoutRoutes(hostCtx: unknown, service: TabLayoutRouteService): () => void;
