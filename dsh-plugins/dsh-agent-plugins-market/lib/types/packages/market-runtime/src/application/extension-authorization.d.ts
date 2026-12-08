import type { ExtensionResource, ExtensionSelection } from '../../../market-contracts/src/contracts/extension-presets.js';
/** What a selection is, beyond the ids it names. */
export interface ExtensionAuthorizationOptions {
    /**
     * The selection is a capture of the global switch set rather than a preset's own list.
     *
     * A capture means "whatever the global switches say right now", so a row the catalog
     * has switched off is not granted by it. Deciding here, at read time, is what makes a
     * global disable take effect in a session whose selection was captured before it: the
     * stored id is pruned by the next catalog read, and until then it grants nothing.
     */
    capture?: boolean;
}
/**
 * A resource must remain available and its suite must also be selected.
 *
 * A configuration parent (a `configuration` row, or any id in
 * CONFIGURATION_PARENT_IDS) publishes no card anywhere, so a preset never
 * carries its id: the grant is derived instead. When the row in question is
 * the parent itself, any selected child grants it; when the row's parent is a
 * configuration parent, the parent's availability and selection halves are
 * skipped and the child's own id alone decides.
 * @param resource - the row being granted.
 * @param selection - the session's selection.
 * @param resources - the inventory the row came from.
 * @param options - what the selection is, beyond its ids.
 * @returns whether the selection grants the row.
 */
export declare function extensionResourceEnabled(resource: ExtensionResource, selection: ExtensionSelection, resources: readonly ExtensionResource[], options?: ExtensionAuthorizationOptions): boolean;
