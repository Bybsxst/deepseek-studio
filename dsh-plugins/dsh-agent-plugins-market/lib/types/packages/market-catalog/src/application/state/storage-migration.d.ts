export interface StorageMigrationResult {
    /** Conflicting or symbolic-link entries retained at their original paths. */
    conflicts: string[];
}
/** Move only successfully copied entries; never traverse links or overwrite a destination. */
export declare function mergeStorageTree(from: string, to: string, result: StorageMigrationResult): Promise<void>;
/**
 * Migrate former root overrides, data-root panels, and hand-authored
 * resources into their canonical homes: plugin state under the user/data
 * roots, and user content under the shared Agent layout root. Unknown files in
 * override directories remain untouched. Conflicts remain at the old path and
 * are returned to block activation; reruns are safe.
 */
export declare function migratePluginStorage(config?: {
    userRoot?: string;
    dataRoot?: string;
}): Promise<StorageMigrationResult>;
