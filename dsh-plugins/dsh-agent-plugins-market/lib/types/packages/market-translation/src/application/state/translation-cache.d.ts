import type { TranslationProviderId } from '../../../../market-contracts/src/contracts/translation.js';
import type { TranslationUnit } from '../translation/unit.js';
/** One cached translation, stored under its own key. */
export interface TranslationRecord {
    /** The translated text exactly as the provider returned it. */
    text: string;
    /** The provider that produced this text, for operator inspection. */
    provider: TranslationProviderId;
    /** Epoch milliseconds of the successful call, for operator inspection. */
    at: number;
}
/**
 * The cache file inside the plugin data root.
 * @param dataRoot - the plugin's own storage root, never the project directory.
 * @returns the absolute path of the translation cache.
 */
export declare function translationCachePath(dataRoot: string): string;
/**
 * One cache key: target locale, the unit's identity and text, and the provider
 * chain's identity.
 *
 * Every part is joined with a NUL so no id containing the separator can alias
 * another unit's entry, and the digest keeps the key bounded regardless of how
 * long an upstream description is. The provider identity is part of the key on
 * purpose: a deployment that changes engines must not serve the old engine's
 * text as if the new one had produced it.
 * @param unit - the field being translated.
 * @param locale - the target locale id.
 * @param providerIdentity - stable identity of the provider chain in use.
 * @returns a stable key for the persisted entry.
 */
export declare function translationKey(unit: TranslationUnit, locale: string, providerIdentity: string): string;
/**
 * Read the live cache. A missing, unreadable, or malformed file yields an empty
 * cache: the panel always renders, it just has nothing translated yet.
 * @param dataRoot - the plugin's own storage root.
 * @returns the cached translations keyed by {@link translationKey}.
 */
export declare function loadTranslationCache(dataRoot: string): Promise<Record<string, TranslationRecord>>;
/**
 * Delete the whole cache file.
 *
 * A missing file is the desired end state, not a failure, so the removal is
 * tolerant. The caller re-reads through {@link loadTranslationCache} to confirm.
 * @param dataRoot - the plugin's own storage root.
 */
export declare function clearTranslationCache(dataRoot: string): Promise<void>;
/**
 * Replace the whole cache document.
 *
 * Writes go through the shared atomic writer, so a crash mid-write leaves the
 * previous cache readable rather than a truncated file.
 * @param dataRoot - the plugin's own storage root.
 * @param entries - the complete entry set to persist.
 */
export declare function saveTranslationCache(dataRoot: string, entries: Record<string, TranslationRecord>): Promise<void>;
