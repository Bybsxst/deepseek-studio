import type { OutputStyleService } from '../../market-runtime/src/index.js';
import type { SuiteRouteSessionResolver } from './routes.js';
/** What the output-style routes need from the composition root. */
export interface OutputStyleRouteDeps {
    /** The live selection owner. */
    service: OutputStyleService;
    /** The live-session lookup, shared with the market routes. */
    session?: SuiteRouteSessionResolver;
}
/**
 * Mount the output-style routes; returns the disposer releasing them all.
 * @param hostCtx - the host context carrying the web server.
 * @param deps - the selection owner and the session lookup.
 * @returns the disposer releasing every route.
 */
export declare function mountOutputStyleRoutes(hostCtx: unknown, deps: OutputStyleRouteDeps): () => void;
