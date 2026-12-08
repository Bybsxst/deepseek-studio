/**
 * The credential record one MCP server's OAuth grant lives under.
 *
 * `runtime/mcp-client/oauth.ts` writes those records; this module addresses
 * the same key so a grant can be dropped without waking the transport that
 * wrote it. The scope and the name fold must stay identical to that writer's,
 * or the delete silently misses the record.
 *
 * @module runtime/mcp-auth-record
 */
import { type CredentialKey } from './bridge/host-seams.js';
/** Credential-record scope for MCP OAuth state; per-server ids follow it. */
export declare const MCP_AUTH_RECORD_SCOPE = "mcp-auth";
/**
 * Fold a `serverName` into a credential-key id segment. Server names carry
 * `__` separators (e.g. `cloudflare__cloudflare-api`), and the key grammar
 * admits only `[a-z0-9-]`, so non-conforming characters collapse to `-` —
 * deterministic, so the same server always reads and writes one record.
 *
 * One pass over the characters: a name arrives from a third-party suite, and
 * the previous `[^a-z0-9-]+` replace with an anchored trim cost time quadratic
 * in the length of a separator-only name.
 */
export declare function mcpAuthRecordId(serverName: string): string;
/** The credential record key one MCP server's OAuth grant is stored under. */
export declare function mcpAuthRecordKey(serverName: string): CredentialKey;
/**
 * Drop one MCP server's OAuth grant record so the next mount re-runs the
 * browser authorization — the path for "I picked too narrow a scope".
 * @param store - the host credentials service, when one is mounted.
 * @throws when the credentials service is not mounted.
 */
export declare function deleteMcpAuthGrant(store: unknown, serverName: string): Promise<void>;
