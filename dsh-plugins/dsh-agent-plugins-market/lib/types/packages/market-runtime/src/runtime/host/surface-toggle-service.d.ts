/** Legacy surface API over the shared policy owner; no independent state or persistence. */
import type { SurfaceToggleKey, SurfaceToggles } from '../../../../market-contracts/src/contracts/surface-toggles.js';
import type { ResourceFilterService } from './resource-filter-service.js';
export declare class SurfaceToggleService {
    private readonly owner;
    constructor(owner: ResourceFilterService);
    reload(): Promise<void>;
    currentToggles(): SurfaceToggles;
    set(key: SurfaceToggleKey, enabled: boolean): Promise<SurfaceToggles>;
}
