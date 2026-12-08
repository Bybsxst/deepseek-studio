import { type ManifestKind } from '../../../market-contracts/src/model/layouts.js';
import type { SuiteManifest, SuiteComponents } from '../../../market-contracts/src/model/types.js';
export type { ManifestKind } from '../../../market-contracts/src/model/layouts.js';
/** One manifest candidate: its file path and the dialect it selects. */
export interface ManifestCandidate {
    kind: ManifestKind;
    path: string;
}
/**
 * Every manifest file a directory carries, in selection order: highest
 * precedence first, aliases of one dialect in their own listed order.
 */
export declare function detectManifests(dir: string): Promise<ManifestCandidate[]>;
/** The highest-precedence manifest file a directory carries, if any. */
export declare function detectManifest(dir: string): Promise<ManifestCandidate | undefined>;
/** Whether a directory carries any known suite manifest. */
export declare function hasSuiteManifest(dir: string): Promise<boolean>;
/** Fallback suite identity for manifest-less skill collections. */
export declare function syntheticManifestName(root: string): string;
export declare function componentDeclarations(record: object): SuiteComponents;
/**
 * Read a suite manifest by walking the layout priority list from the top.
 *
 * A candidate that cannot be parsed or validated fails closed *for itself*:
 * its diagnostics are recorded and the next candidate by priority is tried.
 * Diagnostics of a rejected candidate that a lower-priority manifest replaced
 * go to `fallbacks`, so the winner stays usable while the caller can still
 * report why the higher-priority declaration was ignored. The winner's own
 * diagnostics stay in `errors` and remain fatal.
 *
 * `notes` carries the winner's non-fatal diagnostics — §5.2 unknown
 * top-level fields, §8.1 extension data problems. Callers surface them
 * without failing the suite.
 */
export declare function readManifest(root: string, errors: string[], hint: ({
    name?: string;
    version?: string;
    description?: string;
} & SuiteComponents) | undefined, fallbacks?: string[], notes?: string[]): Promise<SuiteManifest | undefined>;
export interface MarketplaceEntry extends SuiteComponents {
    layout?: ManifestKind;
    strict?: boolean;
    name?: string;
    version?: string;
    description?: string;
    /** Claude Code: inline `lspServers` table declared on the entry itself. */
    lspServers?: unknown;
    /** Claude Code: a relative path string, `{ source: 'url', url }`, or the
     *  `{ source: 'github', repo: 'owner/name' }` shorthand.
     *  Codex: `{ source: 'local', path }` or `{ source: 'remote', url }`. */
    source: string | {
        source?: string;
        url?: string;
        path?: string;
        repo?: string;
    };
}
export interface Marketplace {
    pluginRoot?: string;
    name?: string;
    entries: MarketplaceEntry[];
}
export interface ReadMarketplaceResult extends Marketplace {
    /** The manifest file the entries were read from. */
    path: string;
}
/**
 * Read every marketplace manifest the checkout carries, in dialect
 * precedence order shared with suite manifests, then the shared root catalog.
 * The scan strategy selects the first catalog that produces suites; an empty
 * or invalid catalog allows the next candidate to be tried.
 */
export declare function readMarketplaces(checkoutDir: string, errors?: string[]): Promise<ReadMarketplaceResult[]>;
/**
 * Resolve a repo-level name for source-id derivation, in precedence order:
 * marketplace plugin entry name > marketplace name > root manifest name >
 * the checkout basename. The suite repo's own JSON is authoritative; the
 * basename is only the fallback.
 */
export declare function repoName(checkoutDir: string): Promise<string>;
