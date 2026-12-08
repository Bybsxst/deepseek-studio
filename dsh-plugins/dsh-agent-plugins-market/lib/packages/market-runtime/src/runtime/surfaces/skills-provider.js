/**
 * Skill provider feeding installed suites into `ctx.skills`.
 *
 * One provider serves both dimensions. Ranks sit between the shipped
 * filesystem roots so each dimension's own skills still win:
 * project suites (250) lose to the project's `.dsh/skills` (100) and
 * `.agents/skills` (200) but beat custom (300); user suites (450) lose to
 * the user's own `~/.dsh/skills` (400) and beat `~/.agents/skills` (500).
 *
 * Bodies are rewritten on load: the path variables Claude Code authors write
 * into skill prose (`${CLAUDE_PLUGIN_ROOT}`, `${CLAUDE_PLUGIN_DATA}`,
 * `${CLAUDE_PROJECT_DIR}`, `${CLAUDE_SKILL_DIR}`) are substituted, `` !`cmd` ``
 * dynamic-context placeholders run, and the resource base points at the skill
 * directory, so CC-authored skills work verbatim under the harness.
 */
import { readFile } from 'node:fs/promises';
import { parseSkillFrontmatter, stripFrontmatter } from '../../../../market-catalog/src/index.js';
import { parseFrontmatterRecord } from '../../application/panels/user-store.js';
import { expandPluginPaths, pluginRootOf } from '../../../../market-catalog/src/index.js';
import { suiteDataDir } from '../../../../market-catalog/src/index.js';
import { injectDynamicContext } from './dynamic-context.js';
export const SUITE_PROJECT_SOURCE = 'agent-plugin-project';
export const SUITE_USER_SOURCE = 'agent-plugin-user';
const PROJECT_RANK = 250;
const USER_RANK = 450;
export class SuiteSkillProvider {
    manager;
    options;
    name = 'agent-plugin';
    constructor(manager, options = {}) {
        this.manager = manager;
        this.options = options;
    }
    async list(options) {
        const located = await this.locate(options.cwd);
        located.sort((a, b) => a.rank - b.rank || a.suite.id.localeCompare(b.suite.id) || a.skill.name.localeCompare(b.skill.name));
        // Dedupe by skill name across dimensions: the sort above puts project
        // suites (250) ahead of user suites (450), so a project's own skill
        // always wins over an installed suite shipping a skill of the same name.
        const seen = new Set();
        const unique = [];
        for (const entry of located) {
            if (!this.entryAllowed(entry.suite, entry.skill) || seen.has(entry.skill.name))
                continue;
            seen.add(entry.skill.name);
            unique.push(entry);
        }
        return unique.map(entry => this.candidateFor(entry));
    }
    /** With policy callbacks, only owned candidates from list are loadable; denied or ownerless candidates return undefined. */
    async get(candidate, options) {
        const locator = candidate.locator;
        if (!this.locatorAllowed(locator))
            return undefined;
        let text;
        try {
            text = locator.content ?? (await readFile(locator.file, 'utf8'));
        }
        catch {
            return undefined;
        }
        try {
            if (parseFrontmatterRecord(text).disabled === true && (!locator.owner || !this.canOverrideDisabled(locator.owner.suite, locator.owner.skill)))
                return undefined;
        }
        catch {
            return undefined;
        }
        const parsed = parseSkillFrontmatter(text, candidate.name);
        if (typeof parsed === 'string')
            return undefined;
        const authored = [stripFrontmatter(text), ...(locator.skillInstructions === undefined ? [] : [locator.skillInstructions])].join('\n\n');
        const withPaths = expandPluginPaths(authored, {
            ...(locator.suiteRoot === undefined ? {} : { root: locator.suiteRoot }),
            ...(locator.data === undefined ? {} : { data: locator.data }),
            skillDir: locator.directory,
            ...(options.cwd === undefined ? {} : { projectDir: options.cwd })
        });
        if (!this.locatorAllowed(locator))
            return undefined;
        const shell = this.options.shell?.();
        const content = shell === undefined
            ? withPaths
            : await injectDynamicContext(withPaths, {
                shell,
                ...(options.cwd === undefined ? {} : { workdir: options.cwd }),
                ...(options.signal === undefined ? {} : { signal: options.signal })
            });
        if (!this.locatorAllowed(locator))
            return undefined;
        const override = locator.owner && this.canOverrideDisabled(locator.owner.suite, locator.owner.skill);
        return {
            name: parsed.name,
            description: candidate.description,
            ...(parsed.whenToUse === undefined ? {} : { whenToUse: parsed.whenToUse }),
            invocation: override && !parsed.invocation.modelInvocable && !parsed.invocation.userInvocable ? { modelInvocable: true, userInvocable: true } : parsed.invocation,
            source: candidate.source,
            provider: this.name,
            resourceBase: { kind: 'directory', path: locator.directory },
            path: locator.file,
            content
        };
    }
    candidateFor(entry) {
        return {
            name: entry.skill.name,
            // The author's description verbatim — the harness renders it into the
            // model's skill catalog, where a suite-name prefix is our packaging.
            description: entry.skill.description,
            ...(entry.skill.whenToUse === undefined ? {} : { whenToUse: entry.skill.whenToUse }),
            invocation: entry.skill.invocation,
            source: entry.source,
            provider: this.name,
            rank: entry.rank,
            locator: {
                ...(this.hasPolicy() ? { owner: { suite: entry.suite, skill: entry.skill } } : {}),
                ...(entry.content === undefined ? {} : { content: entry.content }),
                ...(entry.suite.manifest.skillInstructions === undefined ? {} : { skillInstructions: entry.suite.manifest.skillInstructions }),
                file: entry.skill.file,
                directory: entry.skill.directory,
                ...(pluginRootOf(entry.suite) === undefined
                    ? {}
                    : {
                        suiteRoot: entry.suite.root,
                        ...(this.options.dataRoot === undefined ? {} : { data: suiteDataDir(this.options.dataRoot, entry.suite.sourceId, entry.suite.id) })
                    })
            },
            path: entry.skill.file,
            resourceBase: { kind: 'directory', path: entry.skill.directory }
        };
    }
    hasPolicy() {
        return this.options.suiteAllowed !== undefined || this.options.entryAllowed !== undefined || this.options.suites !== undefined || this.options.overrideDisabled !== undefined;
    }
    entryAllowed(suite, skill) {
        return this.options.suiteAllowed?.(suite) !== false && this.options.entryAllowed?.(suite, skill) !== false;
    }
    locatorAllowed(locator) {
        if (!this.hasPolicy())
            return true;
        const owner = locator.owner;
        return owner !== undefined && owner.skill.file === locator.file && this.entryAllowed(owner.suite, owner.skill);
    }
    canOverrideDisabled(suite, skill) {
        return this.options.overrideDisabled?.(suite, skill) === true && this.options.suiteAllowed?.(suite) === true && this.options.entryAllowed?.(suite, skill) === true;
    }
    async locate(cwd) {
        const suites = this.options.suites
            ? await this.options.suites(cwd)
            : [...(await this.manager.enabledUserSuites()), ...(cwd === undefined ? [] : (await this.manager.readProjectCatalog(cwd)).enabledSuites)];
        const located = [];
        for (const suite of suites) {
            if (this.options.suiteAllowed?.(suite) === false)
                continue;
            for (const skill of suite.activeSurfaces.skills === false ? [] : suite.skills) {
                if (!this.entryAllowed(suite, skill))
                    continue;
                let parsed;
                try {
                    const text = await readFile(skill.file, 'utf8');
                    if (parseFrontmatterRecord(text).disabled === true && !this.canOverrideDisabled(suite, skill))
                        continue;
                    parsed = parseSkillFrontmatter(text, skill.name);
                }
                catch {
                    continue;
                }
                if (typeof parsed === 'string' || !this.entryAllowed(suite, skill))
                    continue;
                const invocation = this.canOverrideDisabled(suite, skill) && !parsed.invocation.modelInvocable && !parsed.invocation.userInvocable
                    ? { modelInvocable: true, userInvocable: true }
                    : parsed.invocation;
                located.push({
                    rank: suite.dimension === 'project' ? PROJECT_RANK : USER_RANK,
                    source: suite.dimension === 'project' ? SUITE_PROJECT_SOURCE : SUITE_USER_SOURCE,
                    suite,
                    skill: { ...skill, ...parsed, invocation }
                });
            }
        }
        return located;
    }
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
export class ToggledSkillProvider {
    inner;
    allows;
    constructor(inner, allows) {
        this.inner = inner;
        this.allows = allows;
    }
    get name() {
        return this.inner.name;
    }
    list(options) {
        return this.allows() ? this.inner.list(options) : Promise.resolve([]);
    }
    get(...args) {
        return this.allows() ? this.inner.get(...args) : Promise.resolve(undefined);
    }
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
export class EntryFilteredSkillProvider {
    inner;
    allowsEntry;
    constructor(inner, allowsEntry) {
        this.inner = inner;
        this.allowsEntry = allowsEntry;
    }
    get name() {
        return this.inner.name;
    }
    async list(options) {
        const result = await this.inner.list(options);
        // The observation shape keeps its completeness flag: filtering only trims
        // which candidates are on offer, never whether discovery was authoritative.
        if (!('candidates' in result))
            return result.filter(candidate => this.allowsEntry(`skills:${candidate.name}`));
        return { ...result, candidates: result.candidates.filter(candidate => this.allowsEntry(`skills:${candidate.name}`)) };
    }
    get(...args) {
        return this.allowsEntry(`skills:${args[0].name}`) ? this.inner.get(...args) : Promise.resolve(undefined);
    }
}
