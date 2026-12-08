/**
 * The one system-prompt section that says which MCP servers are not serving
 * their tools right now.
 *
 * The section is registered once, globally: MCP mounts belong to the process,
 * not to a workspace, so every agent reads the same health. Its text is empty
 * while everything is healthy, which keeps a working session's prompt free of
 * health noise.
 *
 * The text is fixed English, like the harness's own MCP sections and tool
 * descriptions: it is a contract read beside them, not an interface string. The
 * one-line notices a session receives are the user-facing copy and are
 * localized.
 *
 * @module runtime/host/mcp-health-section
 */
import type { Context } from '@deepseek-ai/cordis';
import type { McpHealthProblem } from '../../../../market-contracts/src/contracts/mcp-health.js';
/** The section name; unique across the assembled prompt. */
export declare const MCP_HEALTH_SECTION_NAME = "market:mcp-health";
/** The slice of the host system-prompt service this module uses. */
export interface PromptHost {
    section(section: {
        name: string;
        order: number;
        interpolate?: boolean;
        text: () => string;
    }): () => void;
    getSectionOrder(name: 'MCP_SERVERS'): number;
}
/**
 * Render the whole section text.
 * @param problems - every server that cannot serve its tools; already sorted by name.
 * @param now - epoch ms the render happens at.
 * @returns the section body, or an empty string while every server is healthy.
 */
export declare function mcpHealthSectionText(problems: readonly McpHealthProblem[], now: number): string;
/**
 * Mount the health section on the host system-prompt service.
 *
 * @param ctx - context whose `systemPrompt` service the section registers on.
 * @param problems - reads the current unavailable servers; called at every assembly.
 * @param now - clock, injected so a render is reproducible.
 * @returns the disposer releasing the registration.
 */
export declare function mountMcpHealthSection(ctx: Context, problems: () => readonly McpHealthProblem[], now?: () => number): () => void;
