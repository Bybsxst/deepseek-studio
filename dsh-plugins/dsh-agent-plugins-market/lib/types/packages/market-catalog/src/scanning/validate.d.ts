import type { McpSuiteConfig } from '../../../market-contracts/src/model/types.js';
/** One vendored Agent Plugins release: the canonical manifest and MCP schema ids. */
export interface SpecVersion {
    version: string;
    pluginSchemaId: string;
    mcpSchemaId: string;
}
/** The canonical plugin manifest schema identifier of the baseline release. */
export declare const PLUGIN_SCHEMA_ID: string;
/** The canonical MCP configuration schema identifier of the baseline release. */
export declare const MCP_SCHEMA_ID: string;
/** The spec version a recognized `$schema` id selects, or undefined when unrecognized. */
export declare function recognizedSpecVersion(schemaId: unknown): SpecVersion | undefined;
/** Whether a `$schema` value selects a locally supported ruleset. */
export declare function isRecognizedSchema(value: unknown): boolean;
/**
 * One structured schema violation. Structured instead of pre-formatted so
 * callers can classify by location and keyword before rendering text.
 */
export interface SchemaError {
    keyword: string;
    instancePath: string;
    message: string;
    params?: Record<string, unknown>;
}
/** Validate one JSON document against a vendored schema; structured errors. */
export declare function validateAgainstSchema(schemaId: string, document: unknown): Promise<SchemaError[]>;
/** Render structured errors as one diagnostic string per error for surfacing. */
export declare function formatSchemaErrors(errors: SchemaError[]): string[];
/**
 * Spec §4 containment: a plugin-relative path must begin with `./` and, after
 * resolution against the plugin root, stay inside the filesystem-resolved
 * plugin root. Symlinks resolving outside the root are rejected.
 * @returns `undefined` when contained, or the rejection reason.
 */
export declare function pathContainmentError(pluginRoot: string, value: string): Promise<string | undefined>;
/**
 * Classification of one plugin manifest against the vendored schema:
 * `fatal` violations reject the manifest (§5.2), `ignored` violations are
 * reported and loading continues (unknown top-level fields per §5.2, the
 * whole `extensions` subtree per §8.1).
 */
export interface ManifestVerdict {
    fatal: SchemaError[];
    ignored: SchemaError[];
}
/** Validate a plugin manifest against its declared spec version's schema and split the verdict. */
export declare function validatePluginManifest(raw: unknown): Promise<ManifestVerdict>;
export interface McpValidateOptions {
    /** Project-owned config may name external executables and working directories. */
    pathMode?: 'plugin' | 'project';
    /** Strict portable mode (`mcp.json`): `$schema` required and schema-validated.
     *  Lenient mode (`.mcp.json`, native client file): no `$schema` requirement,
     *  unknown transports skipped per server, known transports still validated. */
    strict?: boolean;
    /**
     * Whether the data is a distributable package: the closed field set, bare
     * command names and plugin-relative paths apply. User-owned files are local
     * data, so those package rules stay off while every shape and required field
     * the client does know is still validated. Defaults to `strict`.
     */
    packageRules?: boolean;
    /** The spec version the suite's `plugin.json` declared; mismatched `mcp.json`
     *  versions disable MCP for the plugin (§7.2.2 rule 2, §10.1). */
    manifestVersion?: string;
}
/**
 * §7.2.1 remote URL rules: absolute http/https, no user information, no
 * fragment, HTTPS everywhere except loopback hosts.
 */
export declare function remoteUrlError(value: string): string | undefined;
/**
 * §7.2.1 header rules: valid field names, and a duplicate name under
 * different casing makes the entry invalid.
 */
export declare function headersError(headers: Record<string, string>): string | undefined;
/**
 * Parse and validate an `mcp.json` document.
 *
 * Strict mode applies the two-level failure boundary of §7.2.2: a file-level
 * violation (bad `$schema`, version mismatch with the manifest, non-object
 * `mcpServers`) disables MCP for the whole plugin, while a per-server
 * violation skips only that server. Lenient mode keeps the native-client
 * behavior: no `$schema` requirement, unknown transports skipped per server.
 *
 * @returns the validated config plus per-problem strings; `config` stays
 *   defined whenever at least the file shell was valid, even when some
 *   servers were skipped.
 */
export declare function validateMcpJson(pluginRoot: string, raw: unknown, options?: McpValidateOptions): Promise<{
    config?: McpSuiteConfig;
    errors: string[];
}>;
/** Resolve an expanded plugin-relative cwd to an absolute path. */
export declare function resolveCwd(value: string, pluginRoot: string, pluginData: string): string;
