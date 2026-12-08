/** Validate local suite declarations without applying global enablement or mutating source files. */
import type { Suite } from '../../../market-contracts/src/model/types.js';
import type { ExtensionSuiteCandidate } from './extension-suite-selection.js';
/**
 * Callers supply installed/local suites from catalog snapshots with validated skill, MCP, LSP and hook declarations.
 * Markdown is revalidated from explicit resource lists; absent lists never trigger discovery.
 * Returns detached declarations with valid disabled entries retained. Missing files and invalid markdown are omitted;
 * other I/O failures reject the read rather than publishing a partial replacement.
 */
export declare function readExtensionSuiteDeclarations(suites: readonly Suite[]): Promise<ExtensionSuiteCandidate[]>;
