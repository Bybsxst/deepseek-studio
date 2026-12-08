import type { LspServerSpec } from '../../../../market-contracts/src/model/types.js';
/** The direct LSP server configuration file path. */
export declare function lspServersPath(agentsRoot: string): string;
/** Load the user-configured LSP servers; unreadable or invalid files yield an empty table. */
export declare function loadLspServers(agentsRoot: string): Promise<{
    servers: Record<string, LspServerSpec>;
    errors: string[];
}>;
/** Validate and persist the user-configured LSP servers; returns normalized specs. */
export declare function saveLspServers(agentsRoot: string, raw: unknown): Promise<{
    servers: Record<string, LspServerSpec>;
}>;
