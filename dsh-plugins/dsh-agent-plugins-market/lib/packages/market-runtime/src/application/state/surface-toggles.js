import { loadResourceFilters, mutateResourceFilters } from './workspace-policy.js';
export { surfaceTogglesPath } from './workspace-policy.js';
export async function loadSurfaceToggles(dataRoot, workspace) {
    return (await loadResourceFilters(dataRoot, workspace)).toggles;
}
/** Replace surface choices while preserving the latest committed entry choices. */
export async function saveSurfaceToggles(dataRoot, workspace, toggles) {
    const captured = structuredClone(toggles);
    await mutateResourceFilters(dataRoot, workspace, current => ({ ...current, toggles: captured }));
}
