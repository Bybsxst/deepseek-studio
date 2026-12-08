import type { DocumentTranslation } from '../../../../market-contracts/src/contracts/translation.js';
/** Legacy description chunk bound. Document paragraphs use a separate sentence budget. */
export declare const MAX_DOCUMENT_CHUNK_CHARS = 800;
/** Conservative document payload bound, below the smallest target batch allowance. */
export declare const MAX_PARAGRAPH_REQUEST_CHARS = 1600;
/** No character fallback: a sentence that exceeds the bound keeps its paragraph authored. */
export declare function paragraphParts(text: string): string[] | undefined;
/**
 * Transform prose in a single GFM/math tree. All non-text inline nodes and block
 * structures stay local; providers see paragraph text with ordered boundaries.
 * A malformed boundary sequence leaves that paragraph authored, never rewrites
 * link destinations, code, or the surrounding list/reference structure.
 */
export declare function translateMarkdownDocument(source: string, localize: (text: string, parts: readonly string[] | undefined) => {
    text: string;
    pending: boolean;
    failed?: boolean;
}): DocumentTranslation;
/** One piece of a document: the text to send, and whether it is worth sending at all. */
export interface DocumentChunk {
    /** The slice exactly as authored, so a body nothing was translated for reassembles unchanged. */
    text: string;
    /** False for verbatim regions — fenced code — which no provider should ever see. */
    translatable: boolean;
    /**
     * The authored text between this chunk and the next, byte for byte: the line
     * ending that closed it, the blank lines that followed, and — on the last
     * chunk — whatever trails the body.
     *
     * It is never sent to a provider, which is what keeps a model from eating the
     * blank line between two blocks. Reassembly is
     * `chunks.map(chunk => chunk.text + chunk.separator).join('')`.
     */
    separator: string;
}
/**
 * Split a document body into translation units, in document order.
 *
 * The returned chunks partition the body: each chunk's text followed by its own
 * {@link DocumentChunk.separator}, concatenated in order, is the input byte for
 * byte. Every prose chunk fits {@link MAX_DOCUMENT_CHUNK_CHARS}; code chunks are
 * as long as the fence they hold, however long that is, because they are never
 * sent anywhere.
 *
 * The fence rule reads a fence indented up to three spaces as a fence, which is
 * exactly a fence inside a list item, and passes it through verbatim like any
 * other. A four-space indented code block is read as prose — the Markdown rule
 * for it is contextual, and the indentation it shares with a list item's
 * continuation text made every non-contextual test for it wrong on real
 * documents — so its text does reach a provider.
 * @param text - the document body, frontmatter already removed by the caller.
 * @returns the chunks, in document order; none for a body with no text at all.
 */
export declare function chunkDocument(text: string): DocumentChunk[];
