import type { McpSuiteOverrides } from './mcp-overrides.js';
import type { McpConnectionObservation, McpDemandedMount, McpStatusCode, McpStatusPayload } from '../../../../market-contracts/src/contracts/mcp-status.js';
import type { Localization, McpToolSnapshot } from '../../../../market-contracts/src/ports/ports.js';
import type { Suite } from '../../../../market-contracts/src/model/types.js';
export type { McpStatusEntry, McpStatusPayload, McpStatusKind, McpStatusState } from '../../../../market-contracts/src/contracts/mcp-status.js';
export type { McpToolSnapshot };
export interface McpDiagnostic {
    suiteId: string;
    serverKey: string;
    reason: string;
    code?: McpStatusCode;
    causes?: string[];
    /** How long the mount attempt took, in milliseconds, when the registry timed it. */
    mountMs?: number;
    credentialRefs?: string[];
}
/**
 * Whether one effective configuration supplies its own Authorization header.
 *
 * Such a server authenticates with that header: the browser authorization a
 * re-authorize would restart is not the path it uses, so the action is not
 * offered for it.
 */
export declare function declaresAuthHeader(config: Record<string, unknown> | undefined): boolean;
/**
 * Build status rows from discovered plugin MCP definitions and observed tool names.
 *
 * Each tool's description is translated on the way out; a service name and a
 * tool's own `name` are call identifiers and are never translated. The
 * callback is optional: a caller that omits it gets the upstream text, which is
 * what the contract's absent translated field means.
 * @param suites - the discovered suites whose MCP declarations form the inventory.
 * @param diagnostics - the latest mount diagnostics, keyed by suite and server.
 * @param observed - the live host tool registry snapshot.
 * @param overrides - persisted per-server overrides, keyed by qualified suite id.
 * @param localization - the locale this whole inventory renders in and the
 * resolver bound to it, when the deployment translates at all. Resolved once by
 * the caller: a server and each of its tools is localized from this one value,
 * never from a fresh read of the host preference.
 * @param demanded - the suite/server pairs a live session's selection keeps
 * mounted. The mount pass merged them in as `enabled: true`, so a stored
 * `enabled: false` beside live tools has two possible causes: this demand, or
 * a teardown that failed. Only the caller knows the demand, so it travels
 * here; an omitted list means nothing is demanded and every such row keeps
 * reading as an orphan.
 * @returns the status payload with every translatable field carrying its translation.
 */
export declare function buildMcpStatus(suites: Suite[], diagnostics: McpDiagnostic[], observed: readonly McpToolSnapshot[], overrides?: Map<string, McpSuiteOverrides>, localization?: Localization, demanded?: readonly McpDemandedMount[], connections?: readonly McpConnectionObservation[]): McpStatusPayload;
