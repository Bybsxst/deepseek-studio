/**
 * The wire and domain vocabulary of the translation layer.
 *
 * A translation unit names one translatable field of one entity — a suite
 * description, an MCP tool description — and the translated field set carries
 * the results back to every surface that renders them. Kept free of imports so
 * both the server layers and the client bundle can depend on it.
 *
 * Descriptions and document prose are translated. A name is an identifier the user types,
 * greps, and matches against upstream documentation, and machine translation
 * turned them into text that was harder to recognize than the original — so
 * the layer never touches one.
 */
/**
 * Merge two optional field sets; the later one wins per field.
 *
 * A field left undefined in `next` leaves the `base` value in place, so a
 * caller can layer a partial result over an earlier one without erasing it.
 * @param base - the field set to start from.
 * @param next - the field set layered on top.
 * @returns a new field set holding the merged values.
 */
export function mergeTranslationFields(base, next) {
    const merged = { ...base };
    if (next.translatedDescription !== undefined)
        merged.translatedDescription = next.translatedDescription;
    return merged;
}
