import type { McpSuiteConfig } from '../../../market-contracts/src/model/types.js';
import type { ProjectMcpFormat } from '../../../market-contracts/src/model/layouts.js';
/** Later files override earlier keys; a malformed layer invalidates the whole layout's table. */
export declare function discoverProjectMcp(projectRoot: string, files: readonly string[], errors: string[], format?: ProjectMcpFormat): Promise<McpSuiteConfig | undefined>;
/** Missing is undefined; malformed/unreadable is null and carries a diagnostic. */
export declare function readProjectDocument(projectRoot: string, file: string, errors: string[], format?: 'JSON' | 'TOML'): Promise<Record<string, unknown> | undefined | null>;
