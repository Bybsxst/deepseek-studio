import type { DiscoveredSuite, SourceRef, SuiteDimension } from '../../../market-contracts/src/model/types.js';
import type { ScanResult } from './scan-pipeline.js';
/** One configured or unmanaged checkout selected for a dimension. */
export interface SourceCheckout {
    sourceId: string;
    checkout: string;
    sourceUrl?: string;
    source?: SourceRef;
}
/** Resolve the source-owned checkout once for both import jobs and catalog queries. */
export declare function configuredSourceCheckout(source: SourceRef, dimensionRoot: string): SourceCheckout;
/** A discovery reader can reuse a versioned source index instead of walking the checkout. */
export type SourceCheckoutReader = (checkout: SourceCheckout, dimension: SuiteDimension) => Promise<Pick<ScanResult, 'suites' | 'notes' | 'marketplacePath' | 'bindings'> & {
    expiresAt?: number;
}>;
export declare const scanSourceCheckout: SourceCheckoutReader;
/**
 * Discover suites plus per-source scan diagnostics for one dimension.
 * @param scanProjectLayouts - whether the project's own native Agent directories
 *   join the scan. Required on purpose: the switch has one owner (the host
 *   settings document), so a default here would be a second copy of it.
 */
export declare function discoverSourceListWithNotes(sources: SourceRef[], dimension: SuiteDimension, dimensionRoot: string, scanProjectLayouts: boolean, readCheckout?: SourceCheckoutReader): Promise<{
    suites: DiscoveredSuite[];
    scanNotes: Record<string, string[]>;
    expiresAt?: number;
}>;
