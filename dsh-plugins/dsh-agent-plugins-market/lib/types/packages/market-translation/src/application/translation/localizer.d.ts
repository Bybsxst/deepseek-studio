/**
 * Localize translatable fields without ever blocking the read path.
 *
 * The market reads an upstream catalog whose prose is English. A zh deployment
 * wants Chinese, so every unit with no cached translation is queued for the
 * provider chain and the caller keeps rendering the original until the
 * translation lands.
 *
 * Three properties matter more than throughput:
 *
 * - **The read never waits.** {@link TranslationLocalizer.localize} is
 *   synchronous and answers from the in-memory cache. A miss returns the
 *   original text plus a pending flag; the work happens off the read path.
 * - **A failure is invisible.** An unavailable, throttled, or broken provider
 *   degrades to the original text. Nothing here throws into the caller.
 * - **Each text is paid for once.** The cache survives restarts, and the queue
 *   is indexed by the source text: the cache key names the entity, but two
 *   entities carrying one text share one provider call and each keeps its own
 *   entry. A text that keeps failing backs off instead of retrying in a loop.
 * @module application/translation/localizer
 */
import type { TranslationUnit } from './unit.js';
import { type TranslationProvider } from './chain.js';
/** The localization answer for one field. */
export interface LocalizedText {
    /** The text to render now: the translation when cached, else the original. */
    text: string;
    /** True when a translation is queued or in flight and the text may improve. */
    pending: boolean;
}
export interface LocalizerOptions {
    /** The plugin's own storage root; the cache file lives directly inside it. */
    dataRoot: string;
    /** The ordered provider chain; empty means translation is a no-op. */
    providers: readonly TranslationProvider[];
    /**
     * Stable identity of the current chain, folded into every cache key.
     *
     * Read per call, never cached: a deployment that switches providers must
     * miss the cache it filled under the old one rather than serve the old
     * engine's output as if it were the new engine's.
     */
    providerIdentity: () => string;
    /**
     * Whether translation is switched on, read per call rather than captured.
     *
     * The settings switch can flip long after construction, so a chain built once
     * must still stop and start with it. Absent means always on, which keeps the
     * localizer usable on its own in a test.
     */
    enabled?: (() => boolean) | undefined;
    /** Clock seam; tests drive backoff and TTL through it. */
    now?: (() => number) | undefined;
}
/** Texts per provider call. Bounds both payload size and the blast radius of one failure. */
export declare const MAX_BATCH_SIZE = 20;
/**
 * Source characters per provider call.
 *
 * The model hop sizes one call's output from the source that call carries (see
 * `runtime/host/llm-translator.ts`), so this is the input half of the same
 * number: 6,400 source characters is what one call's response is sized for, and
 * {@link MAX_DOCUMENT_CHUNK_CHARS} bounds each text inside it first. A
 * count-only cap let a batch of document chunks ask for several times the output
 * the call is allowed to produce, and a generation cut off at that ceiling fails
 * the whole batch *and* retires the model hop for the rest of the session
 * (`chain.ts` trips a provider on any failure).
 *
 * The expansion this covers is measured over this repository's own bilingual
 * documents — 0.461 of the English character count at the median, 0.617 at the
 * worst, over 90 pairs. What that costs in *tokens* is an estimate rather than a
 * measurement, because nothing in this tree tokenizes; the arithmetic lives with
 * the translator's own constant.
 *
 * The binding constraint is the model hop's own output budget, not a vendor
 * request limit. The two public endpoints this chain calls are the consumer
 * endpoints the vendors' own translation widgets call, not the Cloud APIs whose
 * documented per-request limits are quoted for these products, so no
 * request-size number is claimed here. Moving a hop onto an officially
 * documented API would have to re-derive this constant against that API's own
 * limit.
 *
 * Description traffic reaches this budget only for a long field: a description
 * longer than one chunk travels in chunks like a document body, and everything
 * shorter batches by count.
 */
export declare const MAX_BATCH_CHARS = 6400;
/**
 * English output can expand Chinese source; reserve a smaller raw-source batch
 * for the model adapter's estimated 1.5 tokens per source character. Separators
 * and masking can expand the payload further, so this is not a truncation guarantee.
 */
export declare const MAX_EN_BATCH_CHARS = 2400;
/**
 * How long an enqueue waits for company before its batch starts.
 *
 * Callers enqueue as they discover text: the panel learns one description per
 * file it reads, so a synchronous pump sent one text per provider call. A
 * short deferral lets a burst land in one batch, and a lone unit waits at most
 * this long — invisible beside a provider round trip. A batch that is already
 * full never waits: {@link TranslationLocalizer.schedulePump} cancels the
 * window and starts it immediately, so a burst's throughput is unchanged and
 * only its grouping is.
 */
export declare const BATCH_COALESCE_MS = 25;
/**
 * Whether prose contains text to translate into the resolved interface language.
 * Chinese targets retain the Latin-versus-Han heuristic; English targets accept
 * any Han text, including Chinese embedded in predominantly English prose.
 * @param text - upstream prose; blank and absent values never queue work.
 * @param target - resolved target language, defaulting to Chinese for existing callers.
 */
export declare function needsTranslation(text: string | undefined, target?: string): text is string;
/**
 * Owns the translation cache, the text-indexed queue, and the retry policy.
 *
 * One instance per plugin activation; {@link load} must run before the first
 * {@link localize} so cached translations are available synchronously.
 */
export declare class TranslationLocalizer {
    private readonly dataRoot;
    private readonly providers;
    private readonly providerIdentity;
    private readonly now;
    private entries;
    /**
     * Translations indexed by source text rather than by entity.
     *
     * The cache key names the entity, which is what makes the file the record of
     * what was translated for whom — and it is also what made one text two
     * provider calls when two entities carried it. This index is the other half:
     * a text already answered for one entity answers for every other, and the
     * answer is written under the second entity's own key so its durable record
     * is complete as well.
     *
     * Derived state, never loaded from disk: entries are keyed by entity and
     * carry no text, so the index warms as reads hit those entries and as batches
     * land. Every entity read in one session is therefore served from the first
     * read of its text, and the next session serves each entity from its own
     * entry.
     */
    private readonly byText;
    private readonly documentRetries;
    /** The text each queued or running job owns, so a second entity carrying it waits for that answer. */
    private readonly owners;
    private readonly pending;
    /** Keys already running, so a second request for one key does not queue twice. */
    private readonly inflight;
    /**
     * Per-text attempt count and the earliest retry time.
     *
     * Keyed by text rather than by entity key: a text the provider cannot answer
     * fails the same way wherever it is rendered, so one attempt budget belongs
     * to it. Keyed per entity, a broken chain would burn that budget once per
     * field — the spend this index exists to bound.
     */
    private readonly retry;
    private active;
    /** Invalidated work cannot mutate a later queue or cache. */
    private generation;
    private readonly controllers;
    private lastEnabled;
    /** Serializes cache writes and deletion, including a write already in flight. */
    private persistence;
    /** The armed coalescing window, or undefined when no pump is scheduled. */
    private pumpTimer;
    private dirty;
    private flushTimer;
    private disposed;
    /** Consulted per call: the settings switch may flip long after construction. */
    private readonly enabled;
    constructor(options: LocalizerOptions);
    /**
     * Read the persisted cache once. A missing or unreadable file is not an
     * error: the market simply starts with nothing translated.
     */
    load(): Promise<void>;
    /**
     * Drop every cached translation, in memory and on disk.
     *
     * The caller re-reads afterwards: the panel translates lazily, so the next
     * read is what repopulates the cache.
     *
     * A provider the chain retired after an earlier failure goes with it. Clearing
     * is an explicit "translate this again", and without this half a single
     * cut-off generation — or one endpoint that was down for a minute — leaves
     * the model hop out of the chain for the rest of the process: every later
     * batch skips it, every read reports nothing pending, and no control on screen
     * can bring it back. The cost bound the chain exists for is one attempt per
     * user request, not one for the process's lifetime.
     * Invalidates queued and running work. Calls made after the reset starts may
     * enqueue new work; their writes follow the deletion.
     * @returns fulfillment after prior cache writes and the deletion finish.
     */
    clear(): Promise<void>;
    /**
     * Forget why translation failed, keeping every translation already made.
     *
     * This is the settings switch's own "try again", and it is not the same as
     * {@link clear}: clearing re-pays for the whole cache, while switching back on
     * only asks for the failures to be forgotten. Both halves of a failure record
     * go together — the per-text attempt budget, or a text that spent its four
     * attempts never queues again, and the chain's process-wide breaker, or a
     * retired provider is skipped for the rest of the process. Resetting one
     * without the other is why switching off and on used to recover nothing that
     * clearing the cache did not.
     */
    resetFailures(): void;
    /**
     * Apply a live settings change. Off cancels unfinished work without deleting
     * cached answers; on resets failures and waits for the next read to enqueue.
     * Call from the settings subscription so cancellation needs no panel read.
     */
    onEnabledChanged(): void;
    private syncEnabled;
    private cancelWork;
    /** Number of texts waiting for a provider call; drives the client's re-read. */
    get pendingCount(): number;
    /**
     * Resolve one field for the active locale.
     *
     * Never awaits and never throws. A cached translation wins; otherwise the
     * original text is returned and the unit is queued when the chain has an
     * available provider and the text actually needs translating.
     *
     * The preference is resolved to the language the interface actually renders
     * before anything else reads it, and that target — not the preference tag —
     * is what the cache key and the provider call carry. So `ja` and `zh-Hant`
     * read the Chinese dictionary and are served the Chinese entry a `zh` reader
     * already paid for, and an English interface answers the same way here as it
     * does at every surface's own gate.
     * @param unit - the surface, entity id, role, and upstream text.
     * @param locale - the host interface preference the panel renders under.
     * @returns the text to render now and whether it may still improve.
     */
    localize(unit: TranslationUnit, locale: string): LocalizedText;
    /**
     * Identity of one source text under a target and a provider chain.
     *
     * The target and the chain are part of it for the reason the cache key
     * carries them: a Chinese answer must never serve an English request, and one
     * engine's output must never be handed over as another's. The role is absent
     * on purpose — a description and a document chunk with the same text are one
     * text to translate, and the translation of a string does not depend on which
     * field it fills.
     * @param target - the resolved target language tag.
     * @param identity - the provider chain's identity for this call.
     * @param text - the source text exactly as authored.
     * @returns the index key shared by every entity carrying this text.
     */
    private textIdentity;
    private identityFor;
    /** Retry this document's failed texts without discarding completed translations. */
    retryDocument(surface: TranslationUnit['surface'], id: string): void;
    /** Publish and persist a paragraph only after every bounded part has an answer. */
    localizeParagraph(unit: TranslationUnit, parts: readonly string[] | undefined, locale: string): LocalizedText & {
        failed?: boolean;
    };
    /** Write one shared answer under one entity's key and mark the cache for a flush. */
    private record;
    /**
     * Queue one job unless its text is already queued, running, or backing off.
     *
     * The return value is what the caller reports as pending, so a text that is
     * waiting out a backoff — or that has exhausted its attempts — answers
     * "nothing more is coming" and the panel stops re-reading. Reporting pending
     * for work that will never start would poll the overview forever. An entity
     * whose text is in flight for another entity reports pending without queueing
     * a call of its own: one call answers both, and the alias is served the
     * moment it lands.
     * @param job - the unit to translate and the key it will be cached under.
     * @returns whether this text now has work queued or running.
     */
    private enqueue;
    /**
     * Arrange the next pump: now for a full batch, else after the coalescing
     * window so the units a burst is still adding ride the same provider call.
     */
    private schedulePump;
    /** Only work with the same target can fill a provider batch. */
    private hasFullBatch;
    /** Start as many queued batches as the concurrency cap allows. */
    private pump;
    /**
     * Run one batch. A batch-level failure backs off every member; a single empty
     * result backs off only that text, so one bad text cannot stall nineteen good
     * ones. Every failure path is silent for the caller: the panel keeps the
     * original text either way.
     */
    private run;
    /** Record one failed attempt and push the text's next try further out. */
    private fail;
    /**
     * Batch successful translations into one write instead of one per text.
     *
     * A translation that lands after {@link dispose} has no timer to ride and no
     * later read to pick it up, so it is written immediately: otherwise the call
     * is paid for and the result is dropped on unload.
     */
    private scheduleFlush;
    /** Persist the cache when it changed. A failed write keeps the in-memory copy. */
    flush(): Promise<void>;
    /**
     * Wait until the queue drains or the deadline passes.
     *
     * Warm-up uses this so a scan can hand off and a test can assert the result
     * without polling; production never blocks a request on it.
     * @param deadlineMs - maximum wait; omitted waits for the queue alone.
     * @returns whether the queue drained before the deadline.
     */
    settle(deadlineMs?: number): Promise<boolean>;
    /**
     * Cancel timers and drop queued work; in-flight calls finish and are
     * persisted by {@link flush}.
     *
     * A disposed instance cannot deliver its queue — {@link enqueue} refuses new
     * work and the pump refuses to start — so leaving it populated would strand
     * its units behind a {@link pendingCount} that never falls, and a
     * {@link settle} waiting on them would run out its deadline instead of
     * returning. Dropping them costs nothing durable: translation is lazy, the
     * cache is the only state that has to survive, and the next activation's
     * first read queues whatever is still missing.
     *
     * The timers are cancelled synchronously and the returned promise is the
     * cache write this disposal starts: {@link flush} writes the entries a
     * completed call recorded, which is a file under the plugin data root, so an
     * owner that disposes this instance must await the result before removing
     * that root or reporting its own teardown complete. Every owner on the way
     * out awaits it — `TranslationService.dispose`, the catalog, the plugin fiber.
     *
     * @returns fulfillment once the pending cache write landed.
     */
    dispose(): Promise<void>;
}
