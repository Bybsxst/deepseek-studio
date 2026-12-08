/**
 * Collect units for one entity, skipping empty or undefined text.
 *
 * Descriptions only: a name is an identifier the user types and matches against
 * upstream documentation, and translating one made it harder to recognize than
 * the original. The text is carried verbatim — the emptiness check trims, but
 * the unit does not, so the cache key stays tied to what upstream authored.
 * @param surface - the surface the entity belongs to.
 * @param id - the entity's stable identity inside that surface.
 * @param fields - the entity's upstream name and description.
 * @returns the units to translate.
 */
export function collectUnits(surface, id, fields) {
    return isTranslatable(fields.description) ? [{ surface, id, text: fields.description }] : [];
}
/** Whether a field holds text worth sending to a translation backend. */
function isTranslatable(text) {
    return typeof text === 'string' && text.trim() !== '';
}
