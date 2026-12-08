import { type RouteLogger } from './route-errors.js';
/** What the route needs from the composition root. */
export interface UserHooksRouteDeps {
    /** The Agent layout root the hook document lives under. */
    agentsRoot: string;
    logger: RouteLogger;
}
/** Mount the user-hooks routes. */
export declare function mountUserHooksRoutes(ctx: {
    get(name: string): unknown;
}, deps: UserHooksRouteDeps): () => void;
