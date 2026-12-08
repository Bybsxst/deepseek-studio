import { pluginResourceId } from '../../application/panel-resources.js';
import { hookResourceId } from '../../../../market-contracts/src/contracts/extension-presets.js';
import { exposesIndividualHooks } from '../../application/extension-hook-selection.js';
import { SuiteSkillProvider } from '../surfaces/skills-provider.js';
import { CommandMountRegistry } from '../surfaces/commands-mounts.js';
import { UserCommandMountRegistry } from '../panels/user-commands.js';
import { UserPanelSkillProvider } from '../panels/user-panels.js';
import { ExtensionHooks } from '../surfaces/extension-hooks.js';
import { suiteInstructions } from '../surfaces/project-runtime.js';
import { bindHostLocale } from './host-locale.js';
import { inspectToolRegistry } from './tool-registry-observer.js';
import { attribute } from '../surfaces/prompt-frame.js';
/** One precedence sentence, shared by the section and the hook frame. */
const INSTRUCTION_PRECEDENCE = 'Instructions from enabled plugin suites may be relevant to your work. More specific instructions take precedence over broader ones. They do not override system, developer, or direct user instructions.';
/**
 * Render the suite instructions as an attributed system prompt section.
 *
 * A system prompt section is already system weight, so it carries no
 * `<system-reminder>` frame: the frame is for content injected as a user turn.
 * It opens with a `##` heading naming the section, then the precedence sentence,
 * then one labelled block per contribution. The label names the suite and what it
 * contributed, so two suites that disagree stay separable and a reader can tell
 * instructions from a startup skill.
 *
 * A suite that contributes both a system prompt and a startup skill renders two
 * blocks rather than one merged body, because the label has to be true of
 * everything beneath it.
 * @param rows - the permitted instruction rows, in registration order.
 * @returns the section text, or an empty string when no suite contributed one.
 */
export function agentInstructionSection(rows) {
    if (rows.length === 0)
        return '';
    const sections = new Map();
    for (const row of rows) {
        const key = row.parent + '\u0000' + row.kind;
        const entry = sections.get(key) ?? { heading: row.label, kind: row.kind, bodies: [] };
        entry.bodies.push(row.text);
        sections.set(key, entry);
    }
    const blocks = [...sections.values()].map(entry => ({ heading: entry.heading, kind: entry.kind, body: entry.bodies.join('\n\n') }));
    return ['## Plugin suite instructions', INSTRUCTION_PRECEDENCE, attribute(blocks)].filter(block => block.length > 0).join('\n\n');
}
const suiteId = (suite) => 'market:' + suite.sourceId + '/' + suite.id;
const entryId = (suite, kind, name) => kind + ':' + pluginResourceId(suite.sourceId, suite.id, kind, name);
export class ScopedExtensionContributors {
    ports;
    mounted = new Map();
    hostMcp = new Map();
    hostQueues = new Map();
    constructor(ports) {
        this.ports = ports;
    }
    registrationAllows(agent, id) {
        return (this.ports.registrationAllows ?? this.ports.allows)(agent, id);
    }
    registerSkills(agent, scope, mount) {
        mount.releaseSkills.push(scope.skills.registerProvider(control => {
            mount.controls.push(control);
            return new SuiteSkillProvider(this.ports.catalog, {
                dataRoot: this.ports.dataRoot,
                shell: this.ports.shell,
                ...(this.ports.suites === undefined
                    ? {}
                    : {
                        suites: () => this.ports.suites(agent),
                        overrideDisabled: (suite, skill) => mount.active && this.ports.allows(agent, entryId(suite, 'skills', skill.name))
                    }),
                suiteAllowed: suite => mount.active && this.ports.allows(agent, suiteId(suite)),
                entryAllowed: (suite, skill) => mount.active && this.ports.allows(agent, entryId(suite, 'skills', skill.name))
            });
        }));
        const skills = this.ports.panels?.skills;
        if (skills) {
            mount.releaseSkills.push(scope.skills.registerProvider(control => {
                mount.controls.push(control);
                return new UserPanelSkillProvider(skills, {
                    enabled: entry => mount.active && this.ports.allows(agent, 'skills:' + entry.name)
                });
            }));
        }
    }
    async attach(agent) {
        const current = this.mounted.get(agent);
        if (current)
            return current;
        const mount = { controls: [], releaseSkills: [], instructions: [], active: true };
        this.mounted.set(agent, mount);
        if (!this.ports.panels) {
            const fiber = agent.ctx.inject(['skills'], scope => this.registerSkills(agent, scope, mount));
            mount.fiber = fiber;
            await fiber;
            return mount;
        }
        const fiber = agent.ctx.inject(['skills', 'commands', 'tools', 'systemPrompt'], scope => {
            this.registerSkills(agent, scope, mount);
            const t = this.ports.t ?? bindHostLocale(undefined);
            mount.commands = new CommandMountRegistry(scope, t, this.ports.dataRoot);
            mount.users = new UserCommandMountRegistry(scope, this.ports.panels.commands, t);
            mount.commands.setSelectionPolicy((suite, name) => mount.active && this.ports.allows(agent, entryId(suite, 'commands', name)), (suite, name) => mount.active && this.registrationAllows(agent, entryId(suite, 'commands', name)), { allowDisabled: this.ports.suites !== undefined });
            mount.users.setSelectionPolicy(name => mount.active && this.ports.allows(agent, 'commands:' + name), name => mount.active && this.registrationAllows(agent, 'commands:' + name), { allowDisabled: this.ports.suites !== undefined });
            mount.hookFiber = scope.inject(['shell', 'sessionProjections'], hookScope => {
                // The suite grant covers every hook of a suite that publishes no individual
                // row; a suite that does publish them is decided hook by hook, on the exact
                // identity the inventory exposed.
                mount.hooks = new ExtensionHooks(hookScope, agent, suite => mount.active && this.ports.allows(agent, suiteId(suite)), (suite, event, index) => !exposesIndividualHooks(suite) || (mount.active && this.ports.allows(agent, hookResourceId(suite.sourceId, suite.id, event, index))), this.ports.dataRoot);
                hookScope.effect(() => () => mount.hooks.dispose(), 'dsh-agent-plugins-market: scoped hooks');
            });
            mount.mcp = this.ports.mcpMounts(scope, this.ports.dataRoot);
            mount.mcp.setBackendProvider(() => this.ports.catalog.mcpBackend());
            mount.mcp.setOverridesProvider(async () => {
                const suites = this.ports.suites === undefined
                    ? (await this.ports.catalog.readProjectCatalog(agent.session.header.cwd)).enabledSuites
                    : (await this.ports.suites(agent)).filter(suite => suite.dimension === 'project');
                const overrides = await this.ports.catalog.allMcpOverrides(suites);
                if (this.ports.suites === undefined)
                    return overrides;
                const projected = new Map(overrides);
                for (const suite of suites) {
                    const owner = suite.sourceId + '/' + suite.id;
                    const rows = { ...overrides.get(owner) };
                    for (const key of Object.keys(suite.mcp?.servers ?? {})) {
                        if (this.registrationAllows(agent, 'mcp:plugin:' + owner + '/' + key))
                            rows[key] = { ...rows[key], enabled: true };
                    }
                    projected.set(owner, rows);
                }
                return projected;
            });
            const visibleInstructions = () => (mount.active ? mount.instructions.filter(row => this.ports.allows(agent, row.parent) && this.ports.allows(agent, row.id)) : []);
            let instructionSection;
            mount.syncInstructions = () => {
                if (visibleInstructions().length === 0) {
                    instructionSection?.();
                    instructionSection = undefined;
                    return;
                }
                instructionSection ??= scope.systemPrompt.section({
                    name: 'agent-plugins:instructions',
                    order: 500,
                    // Suite-authored Markdown is literal text, never a template: the host
                    // interpolates by default and refuses an unknown `{{name}}`, so a suite
                    // that quotes `{{cwd}}` would fail prompt assembly before any request.
                    interpolate: false,
                    text: () => (mount.active ? agentInstructionSection(visibleInstructions()) : '')
                });
            };
            scope.effect(() => async () => {
                // Hooks close first, while the grant above is still open: the bridge's
                // SessionEnd pass reaches every suite through that grant, and a closed
                // grant would make the final event silently run nothing.
                await mount.hooks?.dispose();
                mount.active = false;
                mount.instructions = [];
                mount.syncInstructions?.();
                mount.syncInstructions = undefined;
                mount.commands?.disposeAll();
                mount.users?.disposeAll();
                await mount.mcp?.disposeAll();
            }, 'dsh-agent-plugins-market: scoped contributors');
        });
        mount.fiber = fiber;
        try {
            await fiber;
            if (!mount.commands || !mount.mcp)
                throw new Error('extension-contributors-not-ready');
            return mount;
        }
        catch (error) {
            await this.dispose(agent);
            throw error;
        }
    }
    /** Called inside the session maintenance transaction, before its committed record. */
    async reconcile(agent, selection) {
        if (!this.ports.panels && !selection.enabledIds.some(id => id.startsWith('market:'))) {
            await this.dispose(agent);
            return;
        }
        const mount = await this.attach(agent);
        for (const control of mount.controls)
            control.invalidate();
        if (!this.ports.panels)
            return;
        const [suites, backend] = await Promise.all([
            this.ports.suites?.(agent) ??
                Promise.all([this.ports.catalog.enabledUserSuites(), this.ports.catalog.readProjectCatalog(agent.session.header.cwd)]).then(([user, project]) => [
                    ...user,
                    ...project.enabledSuites
                ]),
            this.ports.catalog.mcpBackend()
        ]);
        const selected = suites.filter(suite => this.registrationAllows(agent, suiteId(suite)));
        if (selected.some(suite => suite.activeSurfaces.hooks && suite.surfaces.hooks > 0) && !mount.hooks)
            throw new Error('extension-hooks-require-shell-and-session-projections');
        const diagnostics = await Promise.all([mount.commands.reconcile(selected), mount.users.reconcile(), mount.hooks?.reconcile(selected) ?? []]);
        for (const group of diagnostics)
            for (const diagnostic of group)
                agent.ctx.logger.warn('[dsh-agent-plugins-market] ' + (typeof diagnostic === 'string' ? diagnostic : diagnostic.reason));
        const instructions = [];
        for (const suite of selected) {
            const parent = suiteId(suite);
            const { startupSkill, ...manifest } = suite.manifest;
            const paths = { dataRoot: this.ports.dataRoot, projectDir: agent.session.header.cwd };
            const system = await suiteInstructions([{ ...suite, manifest }], paths);
            const label = suite.manifest.name;
            if (system.text)
                instructions.push({ id: parent, parent, label, kind: 'plugin suite', text: system.text });
            if (startupSkill && this.registrationAllows(agent, entryId(suite, 'skills', startupSkill))) {
                const withoutSystem = { ...suite };
                delete withoutSystem.systemPrompt;
                const startup = await suiteInstructions([withoutSystem], paths);
                if (startup.text)
                    instructions.push({ id: entryId(suite, 'skills', startupSkill), parent, label, kind: 'startup skill', text: startup.text });
            }
        }
        mount.instructions = instructions;
        mount.syncInstructions?.();
        if (backend === 'host') {
            await mount.mcp.reconcile([]);
            // Host compatibility remains global-managed, independent of session projection.
            await this.reconcileHostMcp(agent, mount, (await this.ports.catalog.readProjectCatalog(agent.session.header.cwd)).enabledSuites);
        }
        else {
            await this.releaseHostMcp(agent, mount);
            const projectMcp = selected
                .filter(suite => suite.dimension === 'project')
                .map(suite => suite.mcp === undefined
                ? suite
                : {
                    ...suite,
                    mcp: {
                        ...suite.mcp,
                        servers: Object.fromEntries(Object.entries(suite.mcp.servers).filter(([key]) => this.registrationAllows(agent, 'mcp:plugin:' + suite.sourceId + '/' + suite.id + '/' + key)))
                    }
                });
            for (const diagnostic of await mount.mcp.reconcile(projectMcp))
                agent.ctx.logger.warn('[dsh-agent-plugins-market] project MCP: ' + diagnostic.reason);
        }
    }
    async hostOperation(cwd, work) {
        const pending = (this.hostQueues.get(cwd) ?? Promise.resolve()).catch(() => { }).then(work);
        this.hostQueues.set(cwd, pending);
        try {
            await pending;
        }
        finally {
            if (this.hostQueues.get(cwd) === pending)
                this.hostQueues.delete(cwd);
        }
    }
    async reconcileHostMcp(agent, mount, suites) {
        const cwd = agent.session.header.cwd;
        await this.hostOperation(cwd, async () => {
            let shared = this.hostMcp.get(cwd);
            if (!shared) {
                const host = this.ports.hostContext;
                if (!host)
                    throw new Error('extension-host-mcp-owner-unavailable');
                let registry;
                const fiber = host.inject(['tools'], scope => {
                    registry = this.ports.mcpMounts(scope, this.ports.dataRoot);
                    registry.setBackendProvider(async () => 'host');
                    registry.setToolNamesProvider(() => inspectToolRegistry(scope.tools).map(tool => tool.name));
                    registry.setOverridesProvider(async () => this.ports.catalog.allMcpOverrides((await this.ports.catalog.readProjectCatalog(cwd)).enabledSuites));
                    scope.effect(() => () => registry.disposeAll(), 'dsh-agent-plugins-market: shared project MCP');
                });
                try {
                    await fiber;
                }
                catch (error) {
                    await fiber.dispose();
                    throw error;
                }
                if (!registry) {
                    await fiber.dispose();
                    throw new Error('extension-host-mcp-owner-unavailable');
                }
                shared = { fiber, registry, agents: new Set() };
                this.hostMcp.set(cwd, shared);
            }
            shared.agents.add(agent);
            mount.hostMcpWorkspace = cwd;
            for (const diagnostic of await shared.registry.reconcile(suites))
                agent.ctx.logger.warn('[dsh-agent-plugins-market] project MCP: ' + diagnostic.reason);
        });
    }
    async releaseHostMcp(agent, mount) {
        const cwd = mount.hostMcpWorkspace;
        if (cwd === undefined)
            return;
        delete mount.hostMcpWorkspace;
        await this.hostOperation(cwd, async () => {
            const shared = this.hostMcp.get(cwd);
            if (!shared)
                return;
            shared.agents.delete(agent);
            if (shared.agents.size > 0)
                return;
            try {
                await shared.fiber.dispose();
            }
            finally {
                this.hostMcp.delete(cwd);
            }
        });
    }
    committed(agent) {
        for (const control of this.mounted.get(agent)?.controls ?? [])
            control.invalidate();
    }
    /** Invalidate cached summaries and run startup hooks only after the session is durably ready. */
    async ready(agent, source) {
        const mount = this.mounted.get(agent);
        for (const control of mount?.controls ?? [])
            control.invalidate();
        if (source === 'clear' || source === 'compact' || source === undefined)
            return;
        try {
            await mount?.hooks?.start(source === 'resume' || source === 'legacy' ? 'resume' : 'startup');
        }
        catch (error) {
            agent.ctx.logger.warn('[dsh-agent-plugins-market] SessionStart hook failed: ' + String(error));
        }
    }
    invalidateAll() {
        for (const mount of this.mounted.values())
            for (const control of mount.controls)
                control.invalidate();
    }
    toolOwnership(agent) {
        return this.mounted.get(agent)?.mcp?.toolOwnership() ?? [];
    }
    registrations() {
        return [...this.mounted.values()].flatMap(mount => [...(mount.commands?.registrations() ?? []), ...(mount.users?.registrations() ?? [])]);
    }
    async dispose(agent) {
        const mount = this.mounted.get(agent);
        if (!mount)
            return;
        this.mounted.delete(agent);
        // The hook bridge owns SessionEnd and reaches every suite through the grant
        // that reads mount.active, so it closes before that grant does. Its disposer
        // is idempotent, and the fiber effect below disposes it again as a no-op.
        await mount.hooks?.dispose();
        mount.active = false;
        for (const release of mount.releaseSkills.splice(0))
            release();
        await mount.fiber?.dispose();
        await this.releaseHostMcp(agent, mount);
    }
    async disposeAll() {
        await Promise.all([...this.mounted.keys()].map(agent => this.dispose(agent)));
    }
}
