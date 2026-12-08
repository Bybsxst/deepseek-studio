/**
 * Normalization and validation for inline `lspServers` declarations (Claude
 * Code marketplace entries and plugin manifests).
 *
 * A declaration is a named table of server specs: `command` (required),
 * `args`, and an `extensionToLanguage` map (required, non-empty). Unknown
 * keys are tolerated and listed in the returned diagnostics; known Claude
 * Code-only extensions (`startupTimeout`) are ignored silently. Parsing is
 * fail-closed per suite: a broken server spec degrades to a diagnostic, never
 * a thrown discovery.
 */
import type { LspServerSpec } from '../../../market-contracts/src/model/types.js';
/** Parse one inline `lspServers` table into normalized specs plus diagnostics. */
export declare function parseLspServers(raw: unknown, errors: string[]): Record<string, LspServerSpec>;
