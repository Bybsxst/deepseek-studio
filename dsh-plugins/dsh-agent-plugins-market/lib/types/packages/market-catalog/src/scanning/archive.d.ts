import { archiveFormatOf, type ArchiveFormat } from '../../../market-contracts/src/model/types.js';
/** Hard cap on archive download size (mirrors Claude Code's archive limit). */
export declare const ARCHIVE_MAX_BYTES: number;
/** Hard cap on the total decompressed bytes one archive may write. */
export declare const ARCHIVE_MAX_EXTRACTED_BYTES: number;
/** Hard cap on the number of files one archive may write. */
export declare const ARCHIVE_MAX_ENTRIES = 20000;
/** Hard cap on the decompressed size of a single archive entry. */
export declare const ARCHIVE_MAX_ENTRY_BYTES: number;
export declare const DEFAULT_ARCHIVE_TIMEOUT_MS = 180000;
/** Options for one archive acquisition. */
export interface ArchiveOptions {
    /** Required SHA-256 hex digest of the payload; mismatch rejects the install. */
    sha256?: string;
    /** Download timeout; defaults to 180s. */
    timeoutMs?: number;
    /** Allow plain `http://` (intranet mirrors); defaults to HTTPS-only. */
    allowHttp?: boolean;
    /**
     * Explicit format for URLs whose extension does not reveal the payload
     * (e.g. a codeload tarball ending in a branch path). Overrides
     * {@link archiveFormatOf}; the caller owns the correctness of the hint.
     */
    format?: ArchiveFormat;
}
/** Result of one successful archive install. */
export interface ArchiveInstallResult {
    /** SHA-256 hex digest of the downloaded payload (usable as a lock value). */
    sha256: string;
}
/** Archive vocabulary (format kinds and URL classification) shared with the model layer. */
export { archiveFormatOf, type ArchiveFormat };
/** Download the payload to a temp file, enforcing the size cap and digest. */
export declare function downloadArchive(url: string, tempFile: string, options?: ArchiveOptions): Promise<string>;
/**
 * Acquire one archive source into `dest`: download, verify, extract into a
 * sibling temp directory, normalize a single top-level wrapper directory,
 * then swap into `dest`. Returns the payload digest.
 */
export declare function archiveInstall(url: string, dest: string, options?: ArchiveOptions): Promise<ArchiveInstallResult>;
