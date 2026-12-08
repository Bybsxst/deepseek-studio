import type { ProjectHooks, SuiteManifest, LspSuiteConfig, SuiteStyleFile } from '../../../market-contracts/src/model/types.js';
export declare function discoverSuiteLsp(root: string, manifest: SuiteManifest, errors: string[]): Promise<LspSuiteConfig | undefined>;
/** File configs and Kimi's inline array converge on the established command-hook bridge shape. */
export declare function discoverSuiteHooks(root: string, manifest: SuiteManifest, errors: string[]): Promise<ProjectHooks | undefined>;
export declare function discoverSystemPrompt(root: string, manifest: SuiteManifest, errors: string[]): Promise<string | undefined>;
/**
 * Read the Markdown output styles a suite ships.
 *
 * The declaration follows the same shapes the other markdown components take: a
 * directory, a file, a list of either, or a name-keyed table with `source` or
 * `content`. Without a declaration the conventional `output-styles/` directory is
 * read, which is what a Claude Code plugin ships by default.
 * @param root - the suite root.
 * @param manifest - the suite manifest, for its component declaration.
 * @param errors - the rejection list the caller reports.
 * @returns the styles, in name order; empty when the suite ships none.
 */
export declare function discoverSuiteStyles(root: string, manifest: SuiteManifest, errors: string[]): Promise<SuiteStyleFile[]>;
