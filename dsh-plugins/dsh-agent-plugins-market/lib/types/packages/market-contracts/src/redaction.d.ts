/** Stands in for a filesystem path in a message the browser may read. */
export declare const REDACTED_PATH = "<path>";
export declare function redactMcpConfig(value: unknown): unknown;
export declare function redactMcpOverrides(value: Record<string, Record<string, unknown>>): Record<string, Record<string, unknown>>;
/** Whether one map key is treated as secret-shaped. */
export declare function isSensitiveKey(key: string): boolean;
/** Redact credential-bearing query values from an endpoint URL. */
export declare function redactUrl(raw: string): string;
/**
 * Redact every URL embedded in an error message before the message reaches a
 * log line or a diagnostic: connection failures echo the server's endpoint,
 * and endpoints carry credential-bearing queries.
 */
export declare function redactErrorMessage(raw: string): string;
/**
 * Locate every filesystem path in a diagnostic sentence.
 *
 * A path is absolute: a leading `/` at a boundary, or a drive letter followed by
 * a separator. The scan rejects a `/` that follows a scheme colon or another
 * slash, so `https://host/path` and a relative `a/b` are not paths, and a bare
 * `/` with no segment is not one either. Scanning beats a regular expression
 * here for the same reason [`hasPlaceholder`] scans: the answer must stay
 * linear on a message that arrives from an endpoint or a log line.
 * @param text - one diagnostic sentence.
 * @returns the path substrings, in order, each clipped to its delimiters.
 */
export declare function findFilePaths(text: string): string[];
/**
 * Whether a diagnostic sentence names a filesystem location.
 * @param text - one diagnostic sentence.
 * @returns true when at least one absolute path appears in it.
 */
export declare function containsFilePath(text: string): boolean;
/**
 * Replace every filesystem path in a sentence with {@link REDACTED_PATH}.
 *
 * Used where the sentence must still read as a sentence: a message that keeps
 * its meaning without naming a directory the reader does not own.
 * @param text - one diagnostic sentence.
 * @returns the sentence with each path replaced.
 */
export declare function redactFilePaths(text: string): string;
/** Restore only unchanged redacted leaves, rejecting invented masked values. */
export declare function restoreRedactedConfig(input: unknown, original: unknown, redacted?: unknown): unknown;
