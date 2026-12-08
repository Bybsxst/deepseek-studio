/**
 * LSP use cases: the status surface, the user's direct server table, the
 * per-server enable switch, and the service-configuration editor for one
 * language-server declaration.
 *
 * Direct servers live in the shared Agent layout root (`~/.agents/lsp.json`)
 * and are merged with the suites' inline declarations at mount time; a
 * suite's own declaration stays source-owned and is never rewritten. The
 * per-server enable switch stays plugin state under the data root.
 */
import type { LspLegacySeamMigration, LspStatusPayload } from '../../../market-contracts/src/contracts/lsp-status.js';
import type { ServerConfigPayload } from '../../../market-contracts/src/contracts/market.js';
import type { CatalogContext } from '../../../market-catalog/src/index.js';
import type { CatalogPorts, LocalizeFields, LspServerTable } from '../../../market-contracts/src/ports/ports.js';
export declare class LspService {
    private readonly context;
    private readonly ports;
    private readonly localizeFields;
    constructor(context: CatalogContext, ports: CatalogPorts, localizeFields: LocalizeFields);
    /** The LSP status surface: declared servers merged with mount diagnostics. */
    status(installedOnly?: boolean): Promise<LspStatusPayload>;
    /** The profile layer behind a reported seam conflict, when one can be found. */
    private legacySeam;
    /**
     * Remove one profile's legacy LSP layer, then re-reconcile.
     *
     * The removal edits a file the user owns, so the profile is matched against
     * what was actually found on disk instead of trusting the request.
     */
    migrateLegacySeam(profile: string): Promise<LspLegacySeamMigration>;
    /** The user's direct LSP server table (normalized specs). */
    servers(): Promise<LspServerTable>;
    /** Create one direct LSP declaration without replacing other user servers. */
    addServer(name: string, config: unknown): Promise<void>;
    /** Validate and persist the user's direct LSP server table. */
    setServers(raw: unknown): Promise<LspServerTable>;
    /** Enable or disable one declared language server by row id. */
    setEnabled(id: string, enabled: boolean): Promise<void>;
    /**
     * Rebuild one language-server mount, or every live one when no id is given:
     * the manual recovery path.
     *
     * The seam exposes no provider snapshot and no process probe, so a server
     * that died or wedged underneath its mount keeps matching its own config and
     * its row keeps reading `mounted`. Flagging every live mount and re-running
     * the pass is the one path that re-verifies them, and a failed remount lands
     * as a fresh mount diagnostic. The wait is bounded, so a slow remount reports
     * its outcome to the status surface instead of holding the request open.
     */
    restart(id?: string): Promise<void>;
    /** Read one LSP declaration without credential literals, or an unsaved creation template. */
    serverConfig(id: string, create?: boolean): Promise<ServerConfigPayload>;
    /** Validate a complete replacement before writing; plugin checkouts remain untouched. */
    saveServerConfig(id: string, config: unknown): Promise<void>;
    /**
     * Resolve one editable declaration: its key, owning suite, root, and the
     * public document the editor renders. A suite's replacement override is
     * applied first, so an edited declaration renders what will be mounted.
     */
    private resolve;
}
