import type { Context } from '@deepseek-ai/cordis';
export interface BridgeToolRegistration {
    definition: {
        readonly name: string;
    };
    serverName: string;
    scope: object | undefined;
}
/** Publish identity before tools/change can expose a new definition; remove it after unregistering. */
export declare function registerOwnedBridgeTool(ctx: Context, serverName: string, definition: {
    readonly name: string;
}, register: () => () => void): () => void;
/** Exact definitions owned by bridge instances in this registration scope, independent of presentation mode. */
export declare function bridgeToolRegistrations(ctx: Context): BridgeToolRegistration[];
