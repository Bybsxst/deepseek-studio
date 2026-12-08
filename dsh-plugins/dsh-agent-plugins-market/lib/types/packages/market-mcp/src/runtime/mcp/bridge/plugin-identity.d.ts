/**
 * This plugin's own identity as advertised to the servers it talks to: the MCP
 * client implementation name and version, and the RFC 7591 `software_id` /
 * `software_version` carried in OAuth dynamic-registration metadata.
 *
 * The version is read from the installed manifest through Node's package
 * self-reference, so a release bumps exactly one number — `package.json`. A
 * copy that can no longer resolve its own manifest (a bundle that inlined this
 * module) reports {@link UNKNOWN_VERSION} rather than failing the connection.
 *
 * @module runtime/mcp-client/plugin-identity
 */
/** Name npm and the harness know this plugin by. */
export declare const PLUGIN_NAME = "dsh-agent-plugins-market";
/** This plugin's release version. */
export declare const PLUGIN_VERSION: string;
