import type { UserPanelEntryWire, UserPanelKind } from '../../../market-contracts/src/contracts/market.js';
import type { DocumentTranslation } from '../../../market-contracts/src/contracts/translation.js';
/**
 * The user-panel store surface the panel resources drive (structural).
 *
 * The store always reads whole documents, and only the single-entry read hands
 * one back over the wire; the raw text stays inside this module so the list
 * view never serializes it.
 */
interface UserPanelEntries {
    list(strict?: boolean): Promise<PanelEntryRecord[]>;
    create(name: string, text: string): Promise<UserPanelEntryWire>;
    update(name: string, text: string): Promise<void>;
    remove(name: string): Promise<void>;
}
import { ROW_CACHE_MAX_AGE_MS } from '../../../market-contracts/src/contracts/refresh-cadence.js';
import type { CatalogPort as Catalog } from '../catalog-port.js';
/** One panel entry with its document, as this module keeps it in memory. */
interface PanelEntryRecord extends UserPanelEntryWire {
    rawText: string;
}
/** The routes consume this structural surface, also implemented by user-only stores in tests. */
/** One panel read: the entries, and how many description fields it left in flight. */
export interface PanelRead {
    entries: UserPanelEntryWire[];
    /** Fields this read queued that have not landed yet; 0 means the text is settled. */
    translationPending: number;
}
export interface PanelResourceStore {
    /**
     * Entries plus the translation work this read queued. A reader that wants the
     * translated text polls this until the count reaches zero; one that only
     * needs the rows calls {@link PanelResourceStore.list}.
     *
     * The rows carry no document text: it was the bulk of the response, and only
     * the one entry a reader opens needs it — {@link PanelResourceStore.get}.
     * @param strict - propagate I/O failures instead of skipping the entry.
     * @param force - re-derive every row instead of answering from the row cache;
     * the panel's Refresh button is what a user presses when they want the
     * working tree as it stands now.
     */
    read(strict?: boolean, force?: boolean): Promise<PanelRead>;
    /** Strict runtime reads propagate I/O failures so catalogs cannot publish partial replacements. */
    list(strict?: boolean): Promise<UserPanelEntryWire[]>;
    /**
     * One entry with the file's current document, for the surface that reads or
     * rewrites it. Every field the document itself supplies comes from one read of
     * it, so the answer is one revision of the entry rather than a fresh document
     * beside cached metadata.
     */
    get(id: string): Promise<UserPanelEntryWire | undefined>;
    /**
     * One entry's document translated for the panel's locale, chunk by chunk.
     *
     * The entry is re-read here rather than accepted from the caller: the route
     * above it only names an entry, so a page cannot hand this layer arbitrary
     * text to spend the operator's translation quota on. The body is split and
     * the chunks this read could not answer for are queued; the caller polls
     * until `pending` reaches zero.
     */
    translateDocument(id: string, retry?: boolean): Promise<DocumentTranslation>;
    create(name: string, text: string): Promise<UserPanelEntryWire>;
    update(id: string, text: string): Promise<void>;
    remove(id: string): Promise<void>;
}
/**
 * Id of one suite-owned document, whichever surface addresses it. The leading
 * `[` is what distinguishes a plugin entry from a user-authored one;
 * `update`/`remove` use {@link isPluginResourceId} to tell them apart, and the
 * market detail page keys its document translations by the same value so one
 * file stays one cache entry across both surfaces.
 */
export declare function pluginResourceId(sourceId: string, suiteId: string, kind: UserPanelKind, name: string): string;
/** Whether a panel entry id addresses a file inside an installed suite. */
export declare function isPluginResourceId(id: string): boolean;
/**
 * How long one set of scanned rows may be reused.
 *
 * The memo exists to collapse the reads one interaction produces — the re-read
 * after a mutation, the detail open, the next panel's read — and to absorb the
 * client's translation poll. It must not outlive that: the scan reads file
 * contents, so an out-of-band edit stays invisible to a reused row for as long
 * as the bound allows. Ageing the rows on the snapshot object alone would
 * inherit the user snapshot's 30 s TTL — the keep-warm refresh replaces that
 * object only every 0.8 of it — leaving a hand edit invisible for tens of
 * seconds.
 *
 * The number is derived in the contracts package from the two client cadences
 * that read these rows, because stating it here as a literal is what let it
 * drift below the poll that scans it. See
 * {@link ../../../market-contracts/src/contracts/refresh-cadence.ts} for the two
 * edges it has to sit between and why each one is visible to a user.
 */
export { ROW_CACHE_MAX_AGE_MS };
/**
 * Build the three panel stores over one catalog.
 *
 * Translation reaches the panels as a callback rather than a direct
 * collaborator: the catalog owns the localizer, and a panel only needs the
 * resolved field set for one entry. Each panel binds its own kind, which is
 * also the translation surface its entries belong to.
 */
export declare function createPanelResources(catalog: Catalog, users: Record<UserPanelKind, UserPanelEntries>, projectCwd?: string): Record<UserPanelKind, PanelResourceStore>;
