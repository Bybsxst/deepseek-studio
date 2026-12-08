import type { Suite } from '../../../market-contracts/src/model/types.js';
/** The absolute paths one expansion can supply; an absent entry leaves its variable verbatim. */
export interface PluginPathContext {
    /** Suite checkout root: `${PLUGIN_ROOT}` and its dialect aliases. */
    root?: string;
    /** Per-suite data directory: `${PLUGIN_DATA}` and its aliases. */
    data?: string;
    /** Directory holding the skill file: `${CLAUDE_SKILL_DIR}`. */
    skillDir?: string;
    /** Calling session's project directory: `${CLAUDE_PROJECT_DIR}` and its aliases. */
    projectDir?: string;
}
/** The suite root `${PLUGIN_ROOT}` and its dialect aliases resolve to. */
export declare function pluginRootOf(suite: Pick<Suite, 'manifest' | 'root'>): string | undefined;
/** Replace every path variable the context can resolve; other text stays exactly as written. */
export declare function expandPluginPaths(text: string, context: PluginPathContext): string;
/**
 * The process environment one expanded command can read.
 *
 * A suite that writes `process.env.CLAUDE_PLUGIN_ROOT` needs the value the
 * placeholder expansion writes into a command. Only the claude-code names
 * appear: a generic or other-dialect alias is a runtime marker inside suite
 * scripts, so exporting one would make a suite take another runtime's branch.
 * A path the context does not hold contributes no entry, exactly as its
 * placeholder stays verbatim.
 */
export declare function pluginPathEnvironment(context: PluginPathContext): Record<string, string>;
