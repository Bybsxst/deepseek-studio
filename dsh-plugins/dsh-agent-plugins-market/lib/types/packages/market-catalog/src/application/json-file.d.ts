/**
 * Read one JSON document. Resolves `undefined` when the file is absent or its
 * text is empty; a `parse` that wants an absent file to read as a default
 * handles `undefined` itself.
 */
export declare function readJsonFile(path: string): Promise<unknown>;
/**
 * Write one JSON document atomically: two-space indent, trailing newline, and
 * the private-file modes the plugin's state files carry (0o600 file, 0o700
 * directory).
 */
export declare function writeJsonDocument(path: string, document: unknown): Promise<void>;
