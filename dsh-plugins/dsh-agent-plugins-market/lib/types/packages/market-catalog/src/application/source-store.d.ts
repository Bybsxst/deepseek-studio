import type { SourceOverview, UnmanagedSource } from '../../../market-contracts/src/contracts/market.js';
import { type SourceRef } from '../../../market-contracts/src/model/types.js';
import type { CatalogContext } from './catalog-context.js';
import type { CatalogPorts, SourceInput, SourcePatch } from '../../../market-contracts/src/ports/ports.js';
import type { CatalogSnapshot } from './snapshot-cache.js';
/** Checkout status of one source, as the market overview reports it. */
export interface SourceCheckoutStatus {
    cloned: boolean;
    lockCommit?: string;
    error?: string;
}
export declare class SourceStore {
    private readonly context;
    private readonly ports;
    private readonly headCache;
    /** The source mutation currently in flight, if any. */
    private currentSourceState;
    constructor(context: CatalogContext, ports: CatalogPorts);
    /**
     * Add a source and acquire it immediately (clone, download, or in-place).
     *
     * Git sources with an already-present checkout whose `origin` matches the
     * input URL are adopted in place — the manual-clone repair path — so no
     * second clone is made and no `-2` suffixed id is invented. Adopted
     * checkouts are never deleted on source removal.
     *
     * One acquisition exists once: a second add for the same URL, branch, and
     * kind is refused instead of cloned again under another id. Every accepted
     * add writes a new row, so a duplicate would leave two rows in the source
     * strip and two checkouts on disk that no reader can tell apart.
     */
    add(input: SourceInput): Promise<SourceRef>;
    /**
     * Refuse one acquisition the state already holds.
     *
     * The identity is what a source does, not the id it was registered under: a
     * URL-derived id and a manifest-derived id can name the same repository, so
     * the id cannot decide this. The branch is part of it — one repository at two
     * branches is two sources, which is why the branch field exists.
     * @param identity - the URL, branch, and kind an add or an update asks for.
     * @param kind - the kind the caller resolved for that request.
     * @param exceptId - the source editing its own record, which may not collide with itself.
     */
    private rejectDuplicate;
    /** Register one unmanaged `.sources/` checkout as a source without touching its files. */
    adopt(id: string): Promise<SourceRef>;
    /** Unmanaged `.sources/` checkouts: present on disk, absent from state. */
    unmanaged(): Promise<UnmanagedSource[]>;
    /** Update source configuration and invalidate the corresponding content identity. */
    update(sourceId: string, patch: SourcePatch): Promise<SourceRef>;
    /** Forget a source, optionally deleting only a plugin-owned checkout. */
    remove(sourceId: string, deleteCheckout?: boolean): Promise<void>;
    /** Refresh and re-index requested sources before releasing readers; unrelated sources remain reusable. */
    refresh(sourceId?: string): Promise<void>;
    private publishSource;
    private refreshCheckout;
    /**
     * The download route one acquisition pass applies to its sources.
     *
     * Reading it resolves the host locale preference, which the host answers by
     * projecting every active profile entry's live configuration. A pass over
     * several sources reads it once and reuses the value, so a refresh's cost
     * follows its work instead of its source count.
     */
    private downloadRoute;
    /**
     * Checkout status of one source for the market overview. A mutation owning
     * the source right now short-circuits the probe: a Git read raced against
     * that mutation's checkout would report a half-swapped directory.
     */
    describeCheckout(source: SourceRef): Promise<SourceCheckoutStatus>;
    /** Per-source rows of the market overview for one user-dimension snapshot. */
    overviewRows(snapshot: CatalogSnapshot): Promise<SourceOverview[]>;
    /**
     * Acquire one source's content by kind: clone (git), download+extract
     * (archive), or an in-place existence check (local). Returns a lock value
     * when the acquisition yields one (archive SHA-256, tarball fallback
     * digest); git HEAD is read separately by the callers.
     */
    acquire(source: SourceRef): Promise<string | undefined>;
    /** The filesystem location of one source. */
    checkoutPath(source: SourceRef): string;
    /** The last HEAD this store observed for one source, when it cached one. */
    knownHead(sourceId: string): string | undefined;
    /**
     * First candidate id whose `.sources/` checkout already exists and whose
     * `origin` remote matches the input URL (canonical-form equality) — the
     * signature of a manual clone of the very same repository. Registered ids
     * and checkouts of differently-origined directories never adopt.
     */
    private findAdoptableCheckout;
    /**
     * First candidate id not claimed by a registered source; for git candidates
     * the checkout directory must also be free, so a stale or foreign directory
     * under `.sources/` is never cloned over (it would fail `git clone` with a
     * confusing "destination exists" error). `ownedCheckout` marks the directory
     * the in-flight mutation already controls, keeping a rename onto it legal.
     * Local sources skip the disk check: they read their own path in place and
     * never occupy `.sources/`.
     */
    private pickSourceId;
    /** Record the acquisition this store currently owns. */
    beginSourceState(sourceId: string, cloned: boolean): void;
    /** Release the in-flight record once the acquisition settled. */
    endSourceState(): void;
}
/** Read a checkout's HEAD when it is a Git repository. */
export declare function tryHead(dir: string): Promise<string | undefined>;
/**
 * The codeload tarball URL of a GitHub repository, or undefined for any
 * other host. `https://github.com/<owner>/<repo>` maps to
 * `https://codeload.github.com/<owner>/<repo>/tar.gz/refs/heads/<branch>`
 * (or `/tar.gz/HEAD` for the default branch) — the git-protocol fallback
 * when a clone cannot get through but plain HTTPS file download can.
 */
export declare function codeloadTarballUrl(url: string, branch: string | undefined): string | undefined;
