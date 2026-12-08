import type { DiscoveredSuite, SuiteComponents, SuiteDimension } from '../../../market-contracts/src/model/types.js';
import { type MarketplaceEntry } from './manifests.js';
import type { ScanChain, ScanContext, ScanFilter, ScanResolution, ScanResult } from './scan-pipeline.js';
export interface SuiteHint extends SuiteComponents {
    layout?: import('../../../market-contracts/src/model/layouts.js').ManifestKind;
    name?: string;
    version?: string;
    description?: string;
    /** Inline `lspServers` declared on the marketplace entry itself (Claude Code). */
    lspServers?: unknown;
}
/** Normalized resolution of one marketplace entry inside its checkout. */
export type EntryResolution = {
    kind: 'local';
    dir: string;
} | {
    kind: 'remote';
    url: string;
} | {
    kind: 'unclaimed';
    reason: string;
} | {
    kind: 'rejected';
    reason: string;
};
interface EntryContext {
    checkout: string;
    entry: MarketplaceEntry;
}
interface EntryChain {
    next(context: EntryContext): EntryResolution | Promise<EntryResolution>;
}
/** One handler in the marketplace-entry chain. */
export interface EntryHandler {
    name: string;
    handle(context: EntryContext, chain: EntryChain): EntryResolution | Promise<EntryResolution>;
}
/**
 * Canonical `https://host/owner/repo` form of a git URL, for equality
 * comparisons between a source's configured URL and an entry's remote.
 */
export declare function canonicalGitUrl(url: string): string;
/** The remote URL an entry points at, across every dialect's shape. */
export declare function entryRemoteUrl(entry: MarketplaceEntry): string | undefined;
/**
 * Resolve one marketplace entry's source against its checkout. Self-
 * references (an entry pointing back at this very source, as Claude Code
 * ships for single-repo marketplaces) resolve to the local checkout so the
 * repo's own manifest and surfaces are scanned directly.
 */
export declare function resolveMarketplaceEntry(checkout: string, entry: MarketplaceEntry, sourceUrl: string | undefined): Promise<EntryResolution>;
/** Read one checkout through marketplace manifests, dialect by dialect. */
/** Share the marketplace declaration rules between full discovery and installed-root reads. */
export declare function marketplaceEntryHint(entry: MarketplaceEntry): SuiteHint;
export declare class MarketplaceStrategy implements ScanFilter {
    readonly name = "marketplace";
    doScan(context: ScanContext, chain: ScanChain): Promise<ScanResolution>;
    private marketplaceRoots;
}
/** Read nested plugin roots. Undeclared skill roots form one checkout-level collection. */
export declare class RootedStrategy implements ScanFilter {
    readonly name = "rooted";
    doScan(context: ScanContext, chain: ScanChain): Promise<ScanResolution>;
}
/** Terminal fallback: manifest-less flat `<child>/SKILL.md` collections. */
export declare class FlatCollectionsStrategy implements ScanFilter {
    readonly name = "flat-collections";
    doScan(context: ScanContext): Promise<ScanResolution>;
}
/** The default chain, most specific first with a terminal fallback. */
export declare function defaultScanFilters(): readonly ScanFilter[];
/** Scan one checkout through the filter chain with full diagnostics. */
export declare function scanSource(checkoutDir: string, sourceId: string, dimension: SuiteDimension, sourceUrl?: string): Promise<ScanResult>;
/** Whether a directory carries skill files in the flat or bundled shape. */
export declare function hasSkillFiles(dir: string): Promise<boolean>;
/** Read one suite root into the normalized shape, or undefined when no manifest parses. */
export declare function readSuite(root: string, sourceId: string, dimension: SuiteDimension, hint: SuiteHint | undefined, notes?: string[]): Promise<DiscoveredSuite | undefined>;
export {};
