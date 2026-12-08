import { type ResourceFavoriteInput, type ResourceFavoriteWire } from '../../../../market-contracts/src/contracts/resource-window.js';
/** The favorites file lives at the data root, beside the surface-toggles directory. */
export declare function resourceFavoritesPath(dataRoot: string): string;
/** Load the global favorite list; absent or malformed means none. */
export declare function loadResourceFavorites(dataRoot: string): Promise<ResourceFavoriteWire[]>;
/** Append one favorite and return the stored row. */
export declare function saveResourceFavorite(dataRoot: string, input: ResourceFavoriteInput): Promise<ResourceFavoriteWire>;
/** Drop one favorite by id; a missing id is a no-op. */
export declare function deleteResourceFavorite(dataRoot: string, id: string): Promise<void>;
