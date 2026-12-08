import type { SuiteDetail, UserPanelKind } from '../../../market-contracts/src/contracts/market.js';
import { type InstalledEntry, type Suite } from '../../../market-contracts/src/model/types.js';
import type { McpMountDiagnostic as McpDiagnostic } from '../../../market-contracts/src/contracts/mcp.js';
/** Build the detail response for one normalized suite. */
export declare function buildSuiteDetail(suite: Suite, installed: InstalledEntry | undefined, diagnostics: readonly McpDiagnostic[], mcpOverrides?: Record<string, Record<string, unknown>>): Promise<SuiteDetail>;
/**
 * Read one of a suite's document surfaces — a skill, a command, or an agent —
 * by the identity the market detail page addresses it with.
 *
 * This is the only body the market ever serves. The detail payload carries a
 * document's name and description so its row can render, and the text arrives
 * here when a reader opens that row, whole and uncut.
 *
 * The suite's own scanned resource list is the only source of a path: the
 * caller names a document, never a path, and a name the scan did not produce is
 * a miss rather than a lookup. Commands and agents read the same resource the
 * scan that built the detail payload found, so a document read here is the
 * document that payload named — re-read rather than taken from the request.
 * @param suite - the normalized suite the document belongs to.
 * @param kind - which of the three document surfaces the name belongs to.
 * @param name - the document's name inside that surface.
 * @returns the document's text exactly as authored.
 */
export declare function readSuiteDocument(suite: Suite, kind: UserPanelKind, name: string): Promise<string>;
