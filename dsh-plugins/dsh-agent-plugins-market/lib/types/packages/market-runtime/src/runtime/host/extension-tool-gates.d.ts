import type { Agent } from '@deepseek-ai/dsh-agent';
export interface ExtensionToolResource {
    resourceId: string;
    suiteId?: string;
}
export interface ExtensionMcpTool extends ExtensionToolResource {
    name: string;
    /** Exact object supplied to ToolRuntime.register, not an inferred public-name prefix. */
    definition: {
        readonly name: string;
    };
    /** Registration scope; undefined is global. Own-scope visibility is controlled by the mount owner. */
    scope: object | undefined;
}
export interface ExtensionLspProvider extends ExtensionToolResource {
    extensions: readonly string[];
}
export interface ExtensionToolOwnership {
    mcpTools(): readonly ExtensionMcpTool[];
    lspProviders(): readonly ExtensionLspProvider[];
    ownsLspTool(): boolean;
}
/**
 * Why a managed capability is denied right now, when the cause is transient.
 *
 * The codes are stable identifiers: a reader tells the two transient causes
 * apart without parsing the text.
 */
export type ExtensionToolDenialReason = 'extension-inventory-pending' | 'extension-selection-pending';
export interface ExtensionToolPolicy {
    ready(agent: Agent): boolean;
    allows(agent: Agent, resourceId: string, suiteId?: string): boolean;
    /**
     * Why managed capabilities are denied right now, when the cause is transient.
     *
     * A pending catalog read, a session that has not published its selection yet
     * and a withdrawn resource deny identically, so the model-facing reason names
     * the difference. Omitted keeps the withdrawal text.
     */
    denialReason?(agent: Agent): ExtensionToolDenialReason | undefined;
}
export interface ExtensionToolGates {
    /** Refresh presentation after acknowledged selection changes or provider reconciliation. */
    refresh(): void;
    /** Release only this agent's restrictions, guards and listener; shared servers remain untouched. */
    dispose(): void;
}
/**
 * Filter inherited extension tools and guard Native/PTC execution using the public rc.2 runtime.
 * Policy errors and unready sessions deny owned capabilities. Project MCP mounts in the agent's
 * own scope must also filter their wanted rows: host restrictions do not hide own-scope tools.
 */
export declare function attachExtensionToolGates(agent: Agent, ownership: ExtensionToolOwnership, policy: ExtensionToolPolicy): ExtensionToolGates;
