import type { IncomingMessage, ServerResponse } from 'node:http';
import type { MarketService } from '../../market-contracts/src/ports/queries.js';
import type { PanelResourceStore } from '../../market-runtime/src/index.js';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { ProjectExtensionReader } from './application/extension-project.js';
export interface WebServerService {
    register(route: {
        kind: 'exact' | 'prefix';
        path: string;
        handler: (request: IncomingMessage, response: ServerResponse) => void | Promise<void>;
    }): () => void;
}
/** The live-session lookup a read route uses to answer for one session's workspace. */
export interface SuiteRouteSessionResolver {
    /** The live agent for one session id; undefined when no such live session exists. */
    agent(sessionId: string): Agent | undefined;
    /**
     * That agent's project reader. The transport cannot build one itself: it holds
     * the panel stores but not the panel sources or the full catalog they are read
     * over. Omitted means session-scoped reads stay unavailable, never global.
     */
    project?(agent: Agent): ProjectExtensionReader;
}
/** Mount every route; returns the disposer releasing them all. */
export declare function mountSuiteRoutes(hostCtx: unknown, manager: MarketService, panels?: {
    skills: PanelResourceStore;
    commands: PanelResourceStore;
    agents: PanelResourceStore;
}, surfaceToggles?: {
    currentToggles(): import('../../market-contracts/src/contracts/surface-toggles.js').SurfaceToggles;
    set(key: import('../../market-contracts/src/contracts/surface-toggles.js').SurfaceToggleKey, enabled: boolean): Promise<unknown>;
}, session?: SuiteRouteSessionResolver): () => void;
