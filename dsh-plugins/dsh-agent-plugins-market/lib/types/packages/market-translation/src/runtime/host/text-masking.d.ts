/**
 * Mask the spans a machine engine corrupts, then restore them from its answer.
 *
 * Neither keyless endpoint leaves technical text alone: Google's HTML aligner
 * escapes a bare `<`, and Microsoft folds angle brackets into pseudo-tags. The
 * spans those engines damage — inline code, URLs, tag fragments and `${VAR}`
 * paths — are exactly what a catalog description is made of, and the fixed terms
 * are the ones an engine likes to paraphrase. Sending a bracketed token instead
 * keeps the payload plain, and the restore table puts the original text back.
 *
 * The same table is the integrity check. An answer is accepted only when every
 * placeholder it recorded comes back exactly once and nothing placeholder-shaped
 * was invented, so a truncated or rewritten answer is discarded rather than
 * rendered with a stray `⟦C1⟧` in it.
 * @module runtime/host/text-masking
 */
/** One masked payload: the text to send, and the restore table. */
export interface MaskedText {
    /** The text to hand to a translation engine. */
    text: string;
    /** Placeholder to original span, for {@link unmaskText}. */
    placeholders: ReadonlyMap<string, string>;
}
/**
 * Replace every span the engines damage with a numbered placeholder.
 * @param input - the upstream text, exactly as authored.
 * @returns the text to send, and the table that restores it.
 */
export declare function maskText(input: string): MaskedText;
/**
 * Put every masked span back, or reject the answer.
 *
 * An answer is rejected — `undefined`, so the caller discards the item instead
 * of caching it — when a placeholder is missing, arrives twice, or when the
 * engine invented one of its own. A short answer that dropped a placeholder
 * would otherwise restore a sentence with a hole in it, and an invented one
 * would render as literal brackets.
 * @param masked - the text the engine returned.
 * @param placeholders - the table {@link maskText} produced for that text.
 * @returns the restored text, or `undefined` when the answer cannot be trusted.
 */
export declare function unmaskText(masked: string, placeholders: ReadonlyMap<string, string>): string | undefined;
