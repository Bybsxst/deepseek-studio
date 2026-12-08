import type { SuiteMarkdownResource } from '../../../market-contracts/src/model/types.js';
export declare function isRecord(value: unknown): value is Record<string, unknown>;
/** `Array.isArray` narrows to `any[]`; declarations are untrusted, so the elements stay `unknown`. */
export declare function isUnknownArray(value: unknown): value is unknown[];
/** True only for an array whose every element is a string. */
export declare function isStringArray(value: unknown): value is string[];
/** Reject both lexical and symlink escapes. Optional defaults may be absent without a diagnostic. */
export declare function componentPath(root: string, value: string, errors: string[], required?: boolean): Promise<string | undefined>;
/** Commands and agents may declare one file, several files, or recursive directories. */
export declare function discoverMarkdownResources(root: string, component: 'commands' | 'agents', declaration: unknown, manifestPath: string, errors: string[], extensions?: readonly string[]): Promise<SuiteMarkdownResource[]>;
export interface ComponentDocument {
    path?: string;
    value: Record<string, unknown>;
}
/** A malformed declared file invalidates that configuration surface instead of falling back. */
export declare function componentDocuments(root: string, declaration: unknown, errors: string[], allowDirectory?: boolean): Promise<ComponentDocument[] | undefined>;
export declare function firstComponentFile(root: string, candidates: readonly string[]): Promise<string | undefined>;
/** Legacy/native suites without catalog resource lists keep their conventional directory behavior. */
export declare function defaultMarkdownResources(root: string, component: 'agents' | 'commands'): Promise<SuiteMarkdownResource[]>;
export declare function resourceText(resource: SuiteMarkdownResource): Promise<string>;
/** Registration name of a command resource; one rule governs suite, project-native, and user-panel commands. */
export declare function resourceCommandName(name: string): string;
