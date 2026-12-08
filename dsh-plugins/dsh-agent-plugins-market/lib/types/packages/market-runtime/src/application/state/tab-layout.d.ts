import { type TabLayoutWire } from '../../../../market-contracts/src/contracts/tab-layout.js';
/** One workspace's stowed tabs as this store keeps them. */
export type TabLayout = TabLayoutWire;
/**
 * Where one workspace's tab layout is stored.
 *
 * The workspace string is hashed rather than escaped: a workspace path is
 * arbitrary text, and the hash keeps the file name short and the directory
 * listing free of path fragments. The 24-hex prefix is the same budget the
 * surface-toggle policy uses beside it.
 * @param dataRoot - the plugin data root.
 * @param workspace - the workspace the layout belongs to.
 * @returns the layout document's absolute path.
 */
export declare function tabLayoutPath(dataRoot: string, workspace: string): string;
/**
 * Read one workspace's layout.
 *
 * A workspace with no document, or one that cannot be parsed, gets
 * {@link defaultTabLayout}: the same starting row a fresh workspace gets, which
 * keeps three rarely used surfaces out of the way. That is not a silent loss of
 * a person's choice, because a choice is written on the first edit and an
 * unparsable document carries none. The clamp that keeps one tab visible lives
 * in `resolveHiddenTabs`, so a hand-written file cannot empty the row either.
 * @param dataRoot - the plugin data root.
 * @param workspace - the workspace the layout belongs to.
 * @returns the resolved layout.
 */
export declare function loadTabLayout(dataRoot: string, workspace: string): Promise<TabLayout>;
/**
 * Re-read under the published host file lock, persist once, and return the
 * committed layout.
 *
 * Re-reading inside the lock is what makes two concurrent writers serialize:
 * the second sees the first's bytes, applies its own change, and writes the
 * result. The mutation stays synchronous, so no caller callback runs under the
 * lock.
 * @param dataRoot - the plugin data root.
 * @param workspace - the workspace the layout belongs to.
 * @param mutate - the change to apply to the document just read.
 * @returns the committed layout.
 */
export declare function mutateTabLayout(dataRoot: string, workspace: string, mutate: (current: TabLayout) => TabLayout): Promise<TabLayout>;
/**
 * Replace one workspace's stow list as one write.
 * @param dataRoot - the plugin data root.
 * @param workspace - the workspace the layout belongs to.
 * @param hidden - the requested stow list; it is resolved before it is stored.
 * @returns the committed layout.
 */
export declare function saveTabLayout(dataRoot: string, workspace: string, hidden: readonly string[]): Promise<TabLayout>;
/**
 * Replace one workspace's row order as one write, keeping its stow list.
 * @param dataRoot - the plugin data root.
 * @param workspace - the workspace the layout belongs to.
 * @param order - the requested order; it is completed and clamped before it is stored.
 * @returns the committed layout.
 */
export declare function saveTabOrder(dataRoot: string, workspace: string, order: readonly string[]): Promise<TabLayout>;
