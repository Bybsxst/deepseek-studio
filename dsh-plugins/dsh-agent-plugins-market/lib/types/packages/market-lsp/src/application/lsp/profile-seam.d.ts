/** Every package the plugin provisions for LSP, in declaration order. */
export declare const LSP_PACKAGE_SPECIFIERS: readonly ["@deepseek-ai/dsh-lsp", "@deepseek-ai/dsh-lsp-stdio", "@deepseek-ai/dsh-tool-lsp"];
/** Whether the launcher watches the profile patch file after boot. */
export type PatchReload = 'live' | 'startup';
/** One `insert` row that claims a seam the plugin owns. */
export interface LegacySeamRow {
    /** The row's `id`, or an empty string when the user wrote none. */
    id: string;
    /** The package name the row inserts. */
    name: string;
}
/** A profile carrying a legacy LSP layer that must be removed. */
export interface LegacyLspSeam {
    /** Profile name, i.e. its directory basename. */
    profile: string;
    /** Absolute profile directory. */
    dir: string;
    /** Absolute path of the profile's patch file. */
    patchPath: string;
    /** The conflicting `insert` rows, in file order. */
    rows: LegacySeamRow[];
    /** `dsh.profile.bundles` entries naming one of {@link LSP_PACKAGE_SPECIFIERS}. */
    bundles: string[];
    /** Declared dependency names drawn from {@link LSP_PACKAGE_SPECIFIERS}. */
    dependencies: string[];
    /** Whether the host hot-reloads the patch file, i.e. whether a restart is needed. */
    patchReload: PatchReload;
}
/** Outcome of removing one profile's legacy LSP layer. */
export interface SeamMigrationResult {
    profile: string;
    patchPath: string;
    /** Where the pre-edit content was kept. */
    backupPath: string;
    /** The rows that were removed. */
    removed: LegacySeamRow[];
    /** True when the host must restart before the removal takes effect. */
    restartRequired: boolean;
}
/**
 * Find every profile that still registers a legacy LSP seam.
 *
 * Best effort by design: profile files are the user's, so a directory that
 * cannot be read or a patch file that does not parse is skipped rather than
 * failing the status surface that calls this.
 * @param home - the Harness home; defaults to `$DSH_HOME` or `~/.dsh`.
 * @returns each matching profile, ordered by profile name.
 */
export declare function findLegacyLspSeams(home?: string): Promise<LegacyLspSeam[]>;
/**
 * Remove one profile's legacy LSP rows.
 *
 * The file is re-read here rather than trusting the caller's snapshot, so a
 * migration always edits the current on-disk content. The rewrite is verified
 * before it lands and the pre-edit content is written beside it first, so a
 * failure leaves the profile exactly as it was.
 * @param seam - a profile previously returned by {@link findLegacyLspSeams}.
 * @param now - timestamp used in the backup filename; injectable for tests.
 * @returns what was removed and where the backup went.
 * @throws Error when the profile no longer carries a removable row, or the rewrite does not verify.
 */
export declare function migrateLegacyLspSeam(seam: LegacyLspSeam, now?: Date): Promise<SeamMigrationResult>;
/** One-line remediation shared by the mount diagnostic and the status payload. */
export declare function describeLegacySeam(seam: LegacyLspSeam): string;
