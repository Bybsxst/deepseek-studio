import type { LspServerSpec, Suite } from '../../../../market-contracts/src/model/types.js';
/** Validate one language-server declaration before it is stored. */
export declare function validateServerLsp(key: string, config: unknown): LspServerSpec;
/** Public configuration excludes the parser's derived identity. */
export declare function lspConfig(spec: LspServerSpec): Record<string, unknown>;
export declare function loadLspOverrides(root: string): Promise<Record<string, LspServerSpec>>;
export declare function saveLspOverride(root: string, id: string, config: LspServerSpec): Promise<void>;
export declare function applyLspOverrides(root: string, suites: Suite[]): Promise<Suite[]>;
