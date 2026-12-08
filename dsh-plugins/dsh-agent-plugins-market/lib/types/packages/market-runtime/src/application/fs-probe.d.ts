/**
 * Whether a path is confirmed absent rather than unreadable.
 *
 * An error code alone cannot separate a removed entry from an unreadable
 * source, because a platform can report `ENOENT` for a child of a file. The
 * path ancestors answer the question instead: when the nearest existing
 * ancestor is a directory, the entry is genuinely gone, and when it is not a
 * directory, the source cannot be read and the caller must fail closed.
 * @param path - the path to classify.
 * @returns `true` only when the path is confirmed absent.
 */
export declare function isAbsentPath(path: string): Promise<boolean>;
