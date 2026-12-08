/**
 * One project-dimension reader per workspace, shared by every session in it.
 *
 * A reader owns three panel stores, and each store owns the row cache that
 * collapses repeated scans of the same documents. Keying the reader by session
 * gave every session its own copy of that cache, so two sessions opened in one
 * workspace scanned the same files twice and shared nothing. The workspace is
 * the only input that varies, so the workspace is what keys the map.
 *
 * The map holds one entry per workspace that a live agent names. Creating is
 * lazy because a reader is only built when something reads a panel, so a session
 * that never opens one costs nothing.
 * @module application/project-readers
 */
/**
 * Build a per-workspace reader cache.
 * @param create - builds one workspace's reader; called at most once per
 *   workspace while that workspace stays live.
 * @returns the cache.
 */
export function createProjectReaderCache(create) {
    const readers = new Map();
    return {
        reader(workspace) {
            const existing = readers.get(workspace);
            if (existing === undefined) {
                const created = create(workspace);
                readers.set(workspace, created);
                return created;
            }
            // Re-insert so iteration order is least-recently-used, which is what makes
            // the first key the right one to drop when a workspace closes.
            readers.delete(workspace);
            readers.set(workspace, existing);
            return existing;
        },
        release(workspace, stillUsed) {
            if (!stillUsed)
                readers.delete(workspace);
        },
        clear() {
            readers.clear();
        },
        get size() {
            return readers.size;
        }
    };
}
