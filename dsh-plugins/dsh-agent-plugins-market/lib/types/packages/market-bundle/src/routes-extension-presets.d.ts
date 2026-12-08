import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ExtensionRouteService } from '../../market-runtime/src/index.js';
export type { ExtensionRouteService } from '../../market-runtime/src/index.js';
interface WebHost {
    webServer: {
        register(route: {
            kind: 'exact';
            path: string;
            handler(request: IncomingMessage, response: ServerResponse): Promise<void>;
        }): () => void;
    };
}
/** Mount only after session initialization has an enforcement gate. */
export declare function mountExtensionPresetRoutes(host: WebHost, service: ExtensionRouteService): () => void;
