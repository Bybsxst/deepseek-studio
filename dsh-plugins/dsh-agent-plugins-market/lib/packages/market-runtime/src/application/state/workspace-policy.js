/** One persisted workspace policy and its atomic read-modify-write operation. */
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { withFileLock } from '@deepseek-ai/dsh-atomic-write';
import { readJsonFile, writeJsonDocument } from '../../../../market-catalog/src/index.js';
import { ALL_SURFACES_ON, resolveSurfaceToggles, SURFACE_TOGGLE_KEYS } from '../../../../market-contracts/src/contracts/surface-toggles.js';
export function allFiltersOn() {
    return { toggles: { ...ALL_SURFACES_ON }, offEntries: {} };
}
/** Preserve the existing workspace hash and file location. */
export function surfaceTogglesPath(dataRoot, workspace) {
    const key = createHash('sha256').update(workspace).digest('hex').slice(0, 24);
    return join(dataRoot, 'surface-toggles', key + '.json');
}
export function resolveOffEntries(value) {
    if (typeof value !== 'object' || value === null)
        return {};
    const record = value;
    const out = {};
    for (const face of SURFACE_TOGGLE_KEYS) {
        const raw = record[face];
        if (!Array.isArray(raw))
            continue;
        const ids = raw.filter((id) => typeof id === 'string' && id !== '');
        if (ids.length > 0)
            out[face] = ids;
    }
    return out;
}
/** v1 and v2 share field names. Invalid JSON and access failures still reject. */
export async function loadResourceFilters(dataRoot, workspace) {
    const value = await readJsonFile(surfaceTogglesPath(dataRoot, workspace));
    if (value === undefined)
        return allFiltersOn();
    const record = (typeof value === 'object' && value !== null ? value : {});
    return { toggles: resolveSurfaceToggles(record.toggles), offEntries: resolveOffEntries(record.entries) };
}
/**
 * Re-read under the published host file lock, persist once, then return the committed snapshot.
 * The mutation stays synchronous; no runtime refresh or caller callback runs under the file lock.
 */
export async function mutateResourceFilters(dataRoot, workspace, mutate) {
    const path = surfaceTogglesPath(dataRoot, workspace);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    return withFileLock(path, async () => {
        const next = mutate(await loadResourceFilters(dataRoot, workspace));
        await writeJsonDocument(path, { version: 2, workspace, toggles: next.toggles, entries: next.offEntries });
        return next;
    });
}
/** Replace both policy sections as one transaction. */
export async function saveResourceFilters(dataRoot, workspace, filters) {
    const captured = structuredClone(filters);
    await mutateResourceFilters(dataRoot, workspace, () => captured);
}
