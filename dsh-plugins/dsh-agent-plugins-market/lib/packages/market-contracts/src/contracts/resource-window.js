/** Browser-safe resource-window wire records and route constants. */
import { MARKET_API_PREFIX } from './market.js';
import { SURFACE_TOGGLE_KEYS } from './surface-toggles.js';
/** Fixed resource-window HTTP routes. */
export const RESOURCE_ROUTES = {
    inventory: `${MARKET_API_PREFIX}resource-window`,
    setEntry: `${MARKET_API_PREFIX}resource-window/entry`,
    reset: `${MARKET_API_PREFIX}resource-window/reset`,
    applyFavorite: `${MARKET_API_PREFIX}resource-window/favorites/apply`,
    saveFavorite: `${MARKET_API_PREFIX}resource-window/favorites/save`,
    deleteFavorite: `${MARKET_API_PREFIX}resource-window/favorites/delete`
};
/** The tab order the window shows, matching the prototype. */
export const RESOURCE_FACE_ORDER = SURFACE_TOGGLE_KEYS;
/** Read one untrusted favorite input; unknown faces and non-strings drop out. */
export function resolveFavoriteInput(value) {
    if (typeof value !== 'object' || value === null)
        return undefined;
    const record = value;
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    if (name === '')
        return undefined;
    const rawSurfaces = (typeof record.surfaces === 'object' && record.surfaces !== null ? record.surfaces : {});
    const surfaces = {};
    for (const key of SURFACE_TOGGLE_KEYS)
        surfaces[key] = rawSurfaces[key] === false ? false : true;
    const offEntries = Array.isArray(record.offEntries) ? record.offEntries.filter((entry) => typeof entry === 'string' && entry !== '') : [];
    return { name, surfaces, offEntries };
}
