import type { AiDiagnoseService } from './application/ai-diagnose.js';
import type { AiPresetService } from './application/ai-preset.js';
import { type RouteLogger } from './route-errors.js';
/** What the AI routes need from the composition root. */
export interface AiDraftRouteDeps {
    /** The preset suggester; the manager's own rows are the world it chooses from. */
    presets: AiPresetService;
    /** The failure explainer, which reads the facts the panel already shows. */
    diagnose: AiDiagnoseService;
    /** A live agent lookup, so the assist session joins the workspace the reader is working in. */
    session?: {
        agent(id: string): {
            session: {
                header: {
                    cwd?: string;
                };
            };
        } | undefined;
    };
    /**
     * The catalogue, read only when a request asks which suites to install.
     *
     * The alternative was a browser posting a thousand ids: that crosses the host's request body
     * limit, and it made the page the owner of a world the server already has.
     */
    catalogue: {
        overview(): Promise<{
            suites: Array<{
                sourceId: string;
                suiteId: string;
                name: string;
                enabled?: boolean;
            }>;
        }>;
    };
    logger: RouteLogger;
}
/**
 * Mount the draft route.
 * @param ctx - the context whose web server carries the route.
 * @param deps - the service and logger.
 * @returns the disposer that unmounts the route.
 */
export declare function mountAiDraftRoutes(ctx: {
    get(name: string): unknown;
}, deps: AiDraftRouteDeps): () => void;
