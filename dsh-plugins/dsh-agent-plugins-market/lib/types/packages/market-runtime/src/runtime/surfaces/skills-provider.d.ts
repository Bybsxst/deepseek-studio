import type { SkillCandidate, SkillDefinition, SkillLookupOptions, SkillProvider } from '@deepseek-ai/dsh-skill';
import type { CatalogPort as Catalog } from '../../catalog-port.js';
import type { Suite, SuiteSkill } from '../../../../market-contracts/src/model/types.js';
import { type ShellSeam } from './dynamic-context.js';
export declare const SUITE_PROJECT_SOURCE = "agent-plugin-project";
export declare const SUITE_USER_SOURCE = "agent-plugin-user";
/** Runtime inputs the provider cannot read off one suite. */
export interface SuiteSkillProviderOptions {
    /** Plugin storage root holding each suite's data directory. */
    dataRoot?: string;
    /** Resolves the live shell seam; absent keeps dynamic-context placeholders literal. */
    shell?: () => ShellSeam | undefined;
    /** Validated session-selected clones; supplied readers replace global discovery rather than augmenting it. */
    suites?: (cwd?: string) => Promise<Suite[]>;
    /** Explicit live session grant for an ordinary disabled entry; validation and both selection guards still apply. */
    overrideDisabled?: (suite: Suite, skill: SuiteSkill) => boolean;
    /** Whether a user or project suite may contribute skills; checked live on list and get. */
    suiteAllowed?: (suite: Suite) => boolean;
    /** Per-entry policy, applied before name deduplication and checked live on get; absent allows all. */
    entryAllowed?: (suite: Suite, skill: SuiteSkill) => boolean;
}
export declare class SuiteSkillProvider implements SkillProvider {
    private readonly manager;
    private readonly options;
    readonly name = "agent-plugin";
    constructor(manager: Catalog, options?: SuiteSkillProviderOptions);
    list(options: SkillLookupOptions): Promise<SkillCandidate[]>;
    /** With policy callbacks, only owned candidates from list are loadable; denied or ownerless candidates return undefined. */
    get(candidate: SkillCandidate, options: SkillLookupOptions): Promise<SkillDefinition | undefined>;
    private candidateFor;
    private hasPolicy;
    private entryAllowed;
    private locatorAllowed;
    private canOverrideDisabled;
    private locate;
}
/**
 * A skill provider that answers nothing while the workspace's skills switch is
 * off.
 *
 * The wrapper is generic over the provider it guards, so both contributors to
 * the skills surface — installed suites and the user's own panel entries —
 * answer the one switch. Only the two data-carrying methods observe it and the
 * wrapped provider keeps its own name, so the provider seat survives a toggle
 * without re-registering.
 */
export declare class ToggledSkillProvider implements SkillProvider {
    private readonly inner;
    private readonly allows;
    constructor(inner: SkillProvider, allows: () => boolean);
    get name(): string;
    list(options: Parameters<SkillProvider['list']>[0]): ReturnType<SkillProvider['list']>;
    get(...args: Parameters<SkillProvider['get']>): ReturnType<SkillProvider['get']>;
}
/**
 * A skill provider that drops the entries this workspace filtered off, while
 * the surface switch itself keeps flowing through {@link ToggledSkillProvider}.
 *
 * The filter answers by the resource-window entry id (`skills:${name}`), which
 * is the candidate name the harness would surface, so window and provider
 * agree on what one row names. Both list and get check the live filter, so a
 * cached candidate cannot bypass a later denial.
 */
export declare class EntryFilteredSkillProvider implements SkillProvider {
    private readonly inner;
    private readonly allowsEntry;
    constructor(inner: SkillProvider, allowsEntry: (entryId: string) => boolean);
    get name(): string;
    list(options: Parameters<SkillProvider['list']>[0]): ReturnType<SkillProvider['list']>;
    get(...args: Parameters<SkillProvider['get']>): ReturnType<SkillProvider['get']>;
}
