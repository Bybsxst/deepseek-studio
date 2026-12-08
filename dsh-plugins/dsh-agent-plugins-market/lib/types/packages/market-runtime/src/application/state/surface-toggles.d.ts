/** Legacy surface view over the canonical workspace policy document. */
import type { SurfaceToggles } from '../../../../market-contracts/src/contracts/surface-toggles.js';
export { surfaceTogglesPath } from './workspace-policy.js';
export declare function loadSurfaceToggles(dataRoot: string, workspace: string): Promise<SurfaceToggles>;
/** Replace surface choices while preserving the latest committed entry choices. */
export declare function saveSurfaceToggles(dataRoot: string, workspace: string, toggles: SurfaceToggles): Promise<void>;
