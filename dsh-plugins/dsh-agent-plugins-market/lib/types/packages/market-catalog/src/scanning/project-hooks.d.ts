import type { ProjectHooks } from '../../../market-contracts/src/model/types.js';
import type { ProjectHookFormat } from '../../../market-contracts/src/model/layouts.js';
/**
 * Present one read document as the settings shape the shared validator reads:
 * a standalone hook file may carry the bare event table instead of a `hooks`
 * key. A recognized top-level event name is the marker — a document with no
 * event name at the top stays verbatim, so an ordinary settings file missing
 * `hooks` is still not accepted as a bare event table. Exported because the
 * user Agent layout root reads the same standalone file shapes.
 */
export declare function standaloneHookDocument(settings: Record<string, unknown>, format?: ProjectHookFormat): Record<string, unknown>;
/** Merge settings layers additively, deduplicating identical event/matcher/command triples. */
export declare function discoverProjectHooks(projectRoot: string, files: readonly string[], errors: string[], format?: ProjectHookFormat): Promise<ProjectHooks | undefined>;
/**
 * Pure validation shared by native settings and plugin file/inline
 * declarations. `projectRoot` is absent for hooks declared in the user Agent
 * layout root, which belong to no project.
 */
export declare function normalizeHookDocuments(projectRoot: string | undefined, documents: Array<{
    file: string;
    settings: Record<string, unknown>;
}>, errors: string[], format?: ProjectHookFormat): ProjectHooks | undefined;
