/**
 * Panel identity is preserved so identically named cards from different suites remain addressable.
 */
export interface AgentRoleEntry {
    name: string;
    path: string;
    description: string;
    disabled: boolean;
    /** Server-owned grant from the current parent's selected-role reader, never accepted from tool input. Revalidated before spawn. */
    selectionEnabled?: boolean;
    title?: string;
    rawText?: string;
    /** Suite checkout root the card's `${PLUGIN_ROOT}` variables resolve to; absent for project-native files. */
    suiteRoot?: string;
    /** The suite's `${PLUGIN_DATA}` directory; absent for project-native files. */
    suiteData?: string;
}
/**
 * The executable part of one card. `tools` / `disallowedTools` stay in the file
 * and are preserved by the editors, but they are not applied.
 */
export interface AgentRolePolicy {
    content: string;
    model?: string;
    provider?: string;
    reasoningEffort?: string;
    title?: string;
    description?: string;
    disabled: boolean;
}
/** Strict YAML parsing prevents malformed routing metadata from silently inheriting wider privileges. */
export declare function parseAgentRole(text: string): AgentRolePolicy;
