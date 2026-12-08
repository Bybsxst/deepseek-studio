import type { LspSuiteConfig, McpSuiteConfig, SuiteManifest, SuiteSkill, SuiteSurfaceCounts } from '../../../market-contracts/src/model/types.js';
/**
 * Discover SKILL.md files under the suite's skills directory, up to 3 levels
 * deep. A path that carries `SKILL.md` is one skill directory — a manifest may
 * list those individually — and only that document is read from it. Portable
 * v1 suites (§7.1) instead discover exactly one level of `skills/`
 * subdirectories each carrying a `SKILL.md` — the spec forbids recursive
 * deeper search and root-level or flat skill files are outside the portable
 * discovery shape.
 */
export declare function discoverSkills(root: string, errors: string[], declared?: unknown, portable?: boolean): Promise<SuiteSkill[]>;
/**
 * Read the suite's MCP config: `mcp.json` or `.mcp.json`, else the winning
 * manifest's inline `mcpServers`. Portable v1 suites read only `mcp.json` at
 * the plugin root (§7.2.1: no alternative core path, no inline declarations).
 */
export declare function discoverMcp(root: string, errors: string[], manifest?: SuiteManifest, portable?: boolean): Promise<McpSuiteConfig | undefined>;
/** Count surfaces for a suite; mcp counts only validated servers, lsp counts inline servers plus directory entries. */
export declare function countSurfaces(root: string, skills: SuiteSkill[], mcp: McpSuiteConfig | undefined, lsp?: LspSuiteConfig): Promise<SuiteSurfaceCounts>;
export interface LspEntry {
    name: string;
    path: string;
}
/** LSP definitions: `.claude-plugin/lsp/*.json` plus reverse-domain `lsp/` dirs. */
export declare function discoverLspEntries(root: string): Promise<LspEntry[]>;
/** File names under a suite's commands/ or agents/ directory. */
export declare function listMdFiles(dir: string): Promise<string[]>;
