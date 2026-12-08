import type { McpServerSse, McpServerStreamableHttp, McpServerStdio } from '../../../../market-contracts/src/model/types.js';
type McpServerHttp = McpServerStreamableHttp | McpServerSse;
export { MAX_TIMEOUT_MS } from '../../../../market-contracts/src/contracts/mcp-overrides.js';
export type { McpServerOverride, McpSuiteOverrides, McpTimeoutPatch } from '../../../../market-contracts/src/contracts/mcp-overrides.js';
import { type McpServerOverride, type McpSuiteOverrides, type McpTimeoutPatch } from '../../../../market-contracts/src/contracts/mcp-overrides.js';
/** The overrides directory under the plugin data root. */
export declare function overridesDir(dataRoot: string): string;
/** One suite's override file path. */
export declare function suiteOverridePath(dataRoot: string, suiteId: string): string;
/** Load one suite's persisted overrides; unreadable files yield none. */
export declare function loadSuiteOverrides(dataRoot: string, suiteId: string): Promise<McpSuiteOverrides>;
/** Persist one suite's overrides through the harness atomic write. */
export declare function saveSuiteOverrides(dataRoot: string, suiteId: string, overrides: McpSuiteOverrides): Promise<void>;
/** Keep only recognized fields with correct shapes; drop everything else. */
export declare function sanitizeOverrides(raw: unknown): McpSuiteOverrides;
/** Validate a client-supplied patch for one server into an override value. */
export declare function sanitizeOverridePatch(patch: unknown): McpServerOverride | undefined;
/**
 * Validate one policy save as it arrives over the wire. An absent field leaves
 * its stored value alone, `null` clears one back to inheritance, and a positive
 * whole number of milliseconds within the timer range sets it; anything else
 * rejects the save with a readable reason.
 */
export declare function parseTimeoutPatch(raw: unknown): McpTimeoutPatch;
/** The client policy a service-config save may carry alongside the definition. */
export interface McpPolicyPatch {
    toolCallTimeoutMs?: number | null;
    startupTimeoutMs?: number | null;
    /** The user's deny list; null clears it, an absent field keeps it. */
    disabledTools?: string[] | null;
    /** The user's OAuth opt-in; null clears it, an absent field keeps it. */
    auth?: {
        enabled: boolean;
        scope?: string;
    } | null;
}
/**
 * Validate a client-supplied policy patch. An absent field keeps its stored
 * value, `null` clears it back to the suite's declaration or the default, and
 * any other shape is rejected with the reason it failed.
 */
export declare function parseMcpPolicyPatch(raw: unknown): McpPolicyPatch;
/**
 * Merge one client patch into the override already on disk.
 *
 * The UI redacts secret-shaped values before rendering them, so a patch built
 * from that redacted view must not be written verbatim — that would silently
 * drop keys the user did not intend to change. Existing stored values are
 * therefore preserved and only the fields the patch actually carries replace
 * them.
 */
export declare function mergeOverridePatch(existing: McpServerOverride, patch: McpServerOverride): McpServerOverride;
/**
 * Apply one server's overrides onto its source shape. Field replacement is
 * whole-map (headers/env/args), never per-key merge, so removing a key in the
 * UI actually removes it at mount time. Values pass through the ordinary
 * mount-time placeholder pipeline afterwards, so override authors may
 * reference secrets as `${NAME}` or `${NAME:-fallback}` (resolved through the
 * Host credentials service or launch environment in memory) instead of
 * persisting them here.
 */
export declare function applyOverride(server: McpServerStdio | McpServerHttp, override: McpServerOverride | undefined): McpServerStdio | McpServerHttp;
/**
 * One server with its client policy fields removed: the shape the portable
 * `mcp.json` schema accepts. The service editor renders and saves this shape,
 * so a timeout never reaches a document that has no seat for it.
 */
export declare function withoutPolicyFields<T extends McpServerStdio | McpServerHttp>(server: T): T;
