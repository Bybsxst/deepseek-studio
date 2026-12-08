import { type AgentRoleEntry } from './agent-roles.js';
import type { CatalogPort as Catalog } from '../catalog-port.js';
import type { Suite } from '../../../market-contracts/src/model/types.js';
export interface ProjectAgentRoleOptions {
    /** Validated selected clones; absence preserves ordinary project discovery. */
    suites?: () => Promise<Suite[]>;
    /** Current parent-scoped grant, checked after parsing each document. */
    selected?: (entry: AgentRoleEntry) => boolean;
}
export declare function projectAgentRoles(catalog: Catalog, parent: unknown, options?: ProjectAgentRoleOptions): Promise<AgentRoleEntry[]>;
