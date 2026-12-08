/** Native project effects are owned by the receiving agent's scoped host context. */
import type { Context } from '@deepseek-ai/cordis';
import type { CatalogPort as Catalog } from '../../catalog-port.js';
import type { HostTranslate } from '../host/host-locale.js';
import type { McpMountFactory } from '../../adapter-contracts.js';
import type { Suite } from '../../../../market-contracts/src/model/types.js';
/** Mount under existing and newly created agents; the caller owns refresh and teardown. */
export declare function mountProjectCommands(ctx: Context, catalog: Catalog, t: HostTranslate, dataRoot?: string, allows?: () => boolean): {
    refresh(): Promise<void>;
    dispose(): Promise<void>;
};
/** MCP uses a separate injected child so network startup cannot delay local commands. */
export declare function mountProjectMcp(ctx: Context, catalog: Catalog, dataRoot: string, mcpMounts: McpMountFactory, allows?: () => boolean): {
    refresh(): Promise<void>;
    dispose(): Promise<void>;
};
/** Wait for both bridge dependencies before attempting a scoped hook mount. */
export declare function mountProjectHooks(ctx: Context, catalog: Catalog): {
    refresh(): Promise<void>;
    dispose(): Promise<void>;
};
/** Runtime paths one instruction pass can resolve; a variable without one stays verbatim. */
export interface SuiteInstructionPaths {
    /** Plugin storage root holding each suite's `${PLUGIN_DATA}` directory. */
    dataRoot?: string;
    /** Directory of the session the instructions are injected into. */
    projectDir?: string;
}
export declare function suiteInstructions(suites: readonly Suite[], paths?: SuiteInstructionPaths): Promise<{
    text: string;
    errors: Array<{
        suiteId: string;
        reason: string;
    }>;
}>;
