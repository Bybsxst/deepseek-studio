/** Dot-directories and dependency trees that never hold suite content. */
export declare const DOT_DIRS: Set<string>;
/** Whether `path` is an existing directory (symlinks followed for the final component). */
export declare function isDirectory(path: string): Promise<boolean>;
/** Whether `path` is an existing regular file. */
export declare function isFile(path: string): Promise<boolean>;
/** Whether any entry (file, directory, symlink) exists at `path`. */
export declare function pathExists(path: string): Promise<boolean>;
/** Absolute paths of the non-hidden child directories of `dir`, in readdir order. */
export declare function listChildDirs(dir: string): Promise<string[]>;
