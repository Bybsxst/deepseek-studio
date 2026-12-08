/** Ordered layout declarations shared by manifest and project discovery. */
export declare const PLUGIN_LAYOUTS: readonly [{
    readonly kind: "agent-plugin-v1";
    readonly manifest: "plugin.json";
    readonly marketplaces: readonly [];
}, {
    readonly kind: "universal";
    readonly manifest: ".plugin/plugin.json";
    readonly marketplaces: readonly [".plugin/marketplace.json"];
}, {
    readonly kind: "claude-code";
    readonly manifest: ".claude-plugin/plugin.json";
    readonly marketplaces: readonly [".claude-plugin/marketplace.json"];
}, {
    readonly kind: "cursor";
    readonly manifest: ".cursor-plugin/plugin.json";
    readonly marketplaces: readonly [".cursor-plugin/marketplace.json"];
}, {
    readonly kind: "kimi";
    readonly manifest: ".kimi-plugin/plugin.json";
    readonly marketplaces: readonly [".kimi-plugin/marketplace.json"];
}, {
    readonly kind: "codex";
    readonly manifest: ".codex-plugin/plugin.json";
    readonly marketplaces: readonly [".agents/plugins/marketplace.json", ".agents/plugins/api_marketplace.json"];
}, {
    readonly kind: "zcode";
    readonly manifest: ".zcode-plugin/plugin.json";
    readonly marketplaces: readonly [];
}, {
    readonly kind: "qoder";
    readonly manifest: ".qoder-plugin/plugin.json";
    readonly marketplaces: readonly [".qoder-plugin/marketplace.json"];
}, {
    readonly kind: "github-copilot";
    readonly manifest: ".github/plugin/plugin.json";
    readonly marketplaces: readonly [".github/plugin/marketplace.json"];
}];
export type ManifestKind = (typeof PLUGIN_LAYOUTS)[number]['kind'];
/** Kimi Code's primary spelling precedes its compatibility spelling within that dialect. */
export declare const MANIFEST_ALIASES: Partial<Record<ManifestKind, readonly string[]>>;
/**
 * This client's Agent Plugins extension namespace (§8): manifest data rides
 * `plugin.json` `extensions` under this key, and file-based extensions live
 * in the top-level directory named exactly this. The namespace contract
 * version is declared inside the manifest data.
 */
export declare const EXTENSION_NAMESPACE = "com.deepseek.harness";
/** Namespace contract versions this manager implements. */
export declare const NAMESPACE_SCHEMA_VERSIONS: ReadonlySet<string>;
/** Namespace directory locations, relative to the plugin root. */
export declare const NAMESPACE_DIR = "com.deepseek.harness";
export declare const NAMESPACE_HOOKS_FILE: string;
export declare const NAMESPACE_LSP_FILE: string;
/** Equivalent plugin-owned path variables; these never resolve as credentials. */
export declare const PLUGIN_ROOT_VARIABLES: ReadonlySet<string>;
export declare const PLUGIN_DATA_VARIABLES: ReadonlySet<string>;
/** Equivalent session project-directory variables; only a calling session supplies the directory. */
export declare const PROJECT_DIR_VARIABLES: ReadonlySet<string>;
/** Claude Code names the directory holding the skill's own file; no dialect alias exists. */
export declare const SKILL_DIR_VARIABLE = "CLAUDE_SKILL_DIR";
/**
 * The path names the Claude Code runtime exports to a spawned component. Only
 * the claude-code spellings: a suite script reads a generic or other-dialect
 * alias as a runtime marker, so exporting one would select another runtime's
 * branch. Skill-directory names stay out because no process receives them.
 */
export declare const CLAUDE_COMPONENT_ENVIRONMENT: Readonly<Record<'root' | 'data' | 'projectDir', string>>;
/** Explicit project document formats and portable surfaces; execution stays in the runtime adapters. */
export type ProjectMcpFormat = 'mcpServers' | 'zcode' | 'codex';
export type ProjectHookFormat = 'claude' | 'zcode';
export interface ProjectLayout {
    dirName: string;
    label: string;
    subdirs: readonly string[];
    mcpFiles?: readonly string[];
    /**
     * Project-root-relative hook documents, read in order. A `settings.json`
     * layer carries a `hooks` key; a standalone `hooks.json` may instead be the
     * bare event table, the same file shape a suite ships under `hooks/`.
     */
    hookFiles?: readonly string[];
    mcpFormat?: ProjectMcpFormat;
    hookFormat?: ProjectHookFormat;
}
export declare const PROJECT_LAYOUTS: readonly [{
    readonly dirName: ".claude";
    readonly label: "Claude Code";
    readonly subdirs: readonly ["skills", "agents", "commands"];
    readonly mcpFiles: readonly [".mcp.json"];
    readonly hookFiles: readonly [".claude/settings.json", ".claude/settings.local.json"];
}, {
    readonly dirName: ".agents";
    readonly label: "agents";
    readonly subdirs: readonly ["skills", "agents", "commands"];
    readonly mcpFiles: readonly [".agents/mcp.json"];
    readonly hookFiles: readonly [".agents/hooks/hooks.json", ".agents/hooks.json"];
}, {
    readonly dirName: ".codex";
    readonly label: "Codex";
    readonly subdirs: readonly ["skills"];
    readonly mcpFiles: readonly [".codex/config.toml"];
    readonly mcpFormat: "codex";
}, {
    readonly dirName: ".cursor";
    readonly label: "Cursor";
    readonly subdirs: readonly ["skills", "agents", "commands"];
    readonly mcpFiles: readonly [".cursor/mcp.json"];
}, {
    readonly dirName: ".kimi";
    readonly label: "Kimi";
    readonly subdirs: readonly ["skills"];
}, {
    readonly dirName: ".zcode";
    readonly label: "ZCode";
    readonly subdirs: readonly ["skills", "agents", "commands"];
    readonly mcpFiles: readonly ["zcode.json", ".zcode/config.json"];
    readonly mcpFormat: "zcode";
    readonly hookFiles: readonly ["zcode.json", ".zcode/config.json"];
    readonly hookFormat: "zcode";
}, {
    readonly dirName: ".qoder";
    readonly label: "Qoder CLI";
    readonly subdirs: readonly ["skills", "agents", "commands"];
    readonly mcpFiles: readonly [".qoder/settings.json", ".qoder/settings.local.json"];
    readonly hookFiles: readonly [".qoder/settings.json", ".qoder/settings.local.json"];
}, {
    readonly dirName: ".github";
    readonly label: "GitHub Copilot";
    readonly subdirs: readonly ["skills", "agents"];
}];
/** Marketplace catalogs follow manifest layout order; the shared root catalog is the fallback. */
export declare const MARKETPLACE_PATHS: readonly string[];
/**
 * Inline top-level manifest keys this manager reads for the portable v1
 * dialect. The specification's closed manifest schema carries none of them
 * (§5.2, §6.1), so under `agent-plugin-v1` they are reported as unknown
 * top-level fields and ignored; every other dialect keeps reading them.
 */
export declare const V1_IGNORED_MANIFEST_KEYS: readonly string[];
