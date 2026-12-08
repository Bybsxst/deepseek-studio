/** Version of the persisted selection document this release reads and writes. */
export declare const OUTPUT_STYLE_VERSION = 1;
/** One workspace's selection as this store keeps it. */
export interface OutputStyleState {
    /** The selected style's id. */
    styleId: string;
}
/** The default selection: the style that injects nothing. */
export declare function defaultOutputStyleState(): OutputStyleState;
/**
 * Where one workspace's selection is stored.
 *
 * The workspace string is hashed rather than escaped: a workspace path is
 * arbitrary text, and the hash keeps the file name short and the directory
 * listing free of path fragments. The 24-hex prefix is the same budget the tab
 * layout and the surface-toggle policy use beside it.
 * @param dataRoot - the plugin data root.
 * @param workspace - the workspace the selection belongs to.
 * @returns the selection document's absolute path.
 */
export declare function outputStylePath(dataRoot: string, workspace: string): string;
/**
 * Read one workspace's selection.
 *
 * An unusable document reads as the default selection, which injects nothing:
 * that is the safe direction for a prompt contribution nobody can see.
 * @param dataRoot - the plugin data root.
 * @param workspace - the workspace the selection belongs to.
 * @returns the resolved selection.
 */
export declare function loadOutputStyle(dataRoot: string, workspace: string): Promise<OutputStyleState>;
/**
 * Re-read under the published host file lock, persist once, and return the
 * committed selection.
 *
 * Re-reading inside the lock is what makes two concurrent writers serialize:
 * the second sees the first's bytes, applies its own change, and writes the
 * result. The mutation stays synchronous, so no caller callback runs under the
 * lock.
 * @param dataRoot - the plugin data root.
 * @param workspace - the workspace the selection belongs to.
 * @param mutate - the change to apply to the document just read.
 * @returns the committed selection.
 */
export declare function mutateOutputStyle(dataRoot: string, workspace: string, mutate: (current: OutputStyleState) => OutputStyleState): Promise<OutputStyleState>;
/**
 * Select one style as this workspace's own.
 *
 * The capture is kept only when the new selection is that suite's own style:
 * a capture belonging to another suite would otherwise travel with an unrelated
 * selection and be reported as staleness that is not real.
 * @param dataRoot - the plugin data root.
 * @param workspace - the workspace the selection belongs to.
 * @param styleId - the style to select.
 * @returns the committed selection.
 */
export declare function saveOutputStyleSelection(dataRoot: string, workspace: string, styleId: string): Promise<OutputStyleState>;
