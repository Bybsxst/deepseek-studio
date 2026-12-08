import { type SourceCheckout } from '../scanning/source-catalog.js';
import type { DiscoveredSuite, SuiteDimension } from '../../../market-contracts/src/model/types.js';
type Discovery = {
    suites: DiscoveredSuite[];
    notes: string[];
    expiresAt?: number;
};
export declare class SourceIndexStore {
    private readonly dataRoot;
    private readonly now;
    private readonly resident;
    private readonly bindings;
    private readonly pending;
    private readonly generations;
    private readonly invalidated;
    private readonly writes;
    private readonly changes;
    private readonly changing;
    private disposed;
    constructor(dataRoot: string, now: () => number);
    /** Reuse managed content indefinitely in-process; an explicit content mutation invalidates its generation. */
    read(entry: SourceCheckout, dimension: SuiteDimension, dimensionRoot: string, mutableTtlMs: number, force?: boolean, installedSuiteIds?: readonly string[]): Promise<Discovery>;
    /** The source mutation owner rebuilds after its file changes, before releasing readers. */
    refresh(entry: SourceCheckout, dimension: SuiteDimension, dimensionRoot: string, mutableTtlMs: number): Promise<Discovery>;
    private readIndex;
    /** Serialize source changes and hold readers until the owner publishes or fails. Nested acquisition shares ownership. */
    change<T>(sourceIds: readonly string[], dimension: SuiteDimension, dimensionRoot: string, action: () => Promise<T>): Promise<T>;
    /** Persist the invalidation before changing a checkout, including archives and non-Git legacy checkouts. */
    invalidate(sourceIds: readonly string[], dimension: SuiteDimension, dimensionRoot: string): Promise<void>;
    /** Stop new reads and join scans and their atomic writes before the storage owner tears down. */
    dispose(): Promise<void>;
    private key;
    private path;
    private load;
    private loadInstalled;
    /** Hash only recognized root routing files; unchanged installed reads never enumerate unrelated directories. */
    private routingSignature;
    private rememberBindings;
    /** Serialize writes for a key so an older scan cannot overwrite a later durable invalidation. */
    private write;
    private contained;
}
export {};
