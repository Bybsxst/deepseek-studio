/**
 * LSP status aggregation: declared language servers of enabled+installed
 * suites and the user's direct configuration, merged with the mount
 * registry's latest diagnostics into rows for the status surface.
 *
 * The DSH `ctx.lsp` seam exposes no provider snapshot and no process probe,
 * so a row's state is a declaration-and-diagnostic judgment: a suite whose
 * mount succeeded yields `mounted` (the seam guarantees registration), a
 * stored diagnostic yields its own state, and a declaration with neither
 * mounts nor diagnostics means the capability packages could not be loaded
 * (`host-missing`).
 * Direct user-configured rows follow the same model under the sentinel suite
 * id `direct` (mirroring mcp-status's `plugin`/`direct` split).
 */
import type { LspStatusPayload } from '../../../../market-contracts/src/contracts/lsp-status.js';
import type { Localization } from '../../../../market-contracts/src/ports/ports.js';
import type { LspServerSpec, Suite } from '../../../../market-contracts/src/model/types.js';
/** Sentinel suite id for user-configured (non-suite) LSP servers. */
export declare const DIRECT_LSP_SUITE_ID = "direct";
/**
 * The subset of LspMountRegistry the aggregator consumes (structural, for
 * tests). It is the shared port: the registry publishes call observations
 * through the same surface the status rows read, so the two cannot drift.
 */
export type { LspMountStatusSource } from '../../../../market-contracts/src/ports/ports.js';
import type { LspMountStatusSource } from '../../../../market-contracts/src/ports/ports.js';
/** The direct servers table the aggregator merges in (structural, for tests). */
export interface LspDirectServersSource {
    servers: Record<string, LspServerSpec>;
    errors: string[];
}
/**
 * Build the status payload from declarations, direct configuration, and mount diagnostics.
 *
 * A row carries only its server key, and a name is never translated: the
 * declaration has no description, so the LSP surface yields no translation unit
 * and the localization read answers with no fields. The parameter is optional,
 * and a caller that omits it renders the same upstream key.
 * @param suites - the discovered suites whose LSP declarations form the inventory.
 * @param registry - the mount registry's diagnostics and live-mount flag.
 * @param direct - the user's own configured servers.
 * @param localization - the locale this whole inventory renders in and the
 * resolver bound to it, when the deployment translates at all. Resolved once by
 * the caller: every declared server is localized from this one value, never from
 * a fresh read of the host preference.
 * @returns the status payload.
 */
export declare function buildLspStatus(suites: readonly Suite[], registry: LspMountStatusSource, direct?: LspDirectServersSource, localization?: Localization): LspStatusPayload;
