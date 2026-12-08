/** Browser-safe resource-window wire records and route constants. */
import { type SurfaceToggleKey } from './surface-toggles.js';
/** Fixed resource-window HTTP routes. */
export declare const RESOURCE_ROUTES: {
    readonly inventory: "/api/agent-plugins/resource-window";
    readonly setEntry: "/api/agent-plugins/resource-window/entry";
    readonly reset: "/api/agent-plugins/resource-window/reset";
    readonly applyFavorite: "/api/agent-plugins/resource-window/favorites/apply";
    readonly saveFavorite: "/api/agent-plugins/resource-window/favorites/save";
    readonly deleteFavorite: "/api/agent-plugins/resource-window/favorites/delete";
};
/**
 * The window's six tabs, each the facet of one switchable surface. Market rows
 * are installed suites; the other five list the entries that surface mounts.
 */
export type ResourceFace = SurfaceToggleKey;
/** The tab order the window shows, matching the prototype. */
export declare const RESOURCE_FACE_ORDER: readonly ResourceFace[];
/** One inventory row: one already-installed resource this workspace mounts. */
export interface ResourceEntryWire {
    /** Stable id: `${face}:${entryKey}` — unique across tabs. */
    id: string;
    face: ResourceFace;
    /** Display name: suite name, skill/command/agent name, or server name. */
    name: string;
    /** Version when the source declares one; absent otherwise. */
    version?: string;
    /** One provenance word: the owning source, suite, or "direct". */
    source: string;
    /** Description for the card view's body line. */
    description?: string;
    /** Surface counts for the market tab's footer row; absent elsewhere. */
    counts?: Array<{
        label: string;
        count: number;
    }>;
    /** Whether this workspace mounts the entry right now. */
    enabled: boolean;
    /**
     * Whether the user-level (global) state itself has the entry off: the
     * settings page's own disable, not this workspace's filter. A globally off
     * entry reads disabled here and its switch locks — this surface can filter
     * further, never re-enable what the user level turned off.
     */
    globalDisabled?: boolean;
}
/** The workspace's installed inventory with per-entry filter state. */
export interface ResourceWindowPayload {
    workspace: string;
    entries: ResourceEntryWire[];
    favorites: ResourceFavoriteWire[];
}
/** One cross-project favorite: a complete snapshot of every switch. */
export interface ResourceFavoriteWire {
    id: string;
    name: string;
    createdAt: string;
    /** The six surface switches at save time. */
    surfaces: Record<SurfaceToggleKey, boolean>;
    /** Entry ids turned off at save time, across all faces. */
    offEntries: string[];
}
/** The favorite payload the save route accepts and stores verbatim. */
export interface ResourceFavoriteInput {
    name: string;
    surfaces: Record<SurfaceToggleKey, boolean>;
    offEntries: string[];
}
/** Read one untrusted favorite input; unknown faces and non-strings drop out. */
export declare function resolveFavoriteInput(value: unknown): ResourceFavoriteInput | undefined;
