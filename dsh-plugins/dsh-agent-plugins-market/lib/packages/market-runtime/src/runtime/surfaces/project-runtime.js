import { CommandMountRegistry } from './commands-mounts.js';
import { expandPluginPaths, pluginRootOf } from '../../../../market-catalog/src/index.js';
import { suiteDataDir } from '../../../../market-catalog/src/index.js';
import { HooksMountRegistry } from './hooks-mounts.js';
import { readFile } from 'node:fs/promises';
import { stripFrontmatter } from '../../../../market-catalog/src/index.js';
import { parseFrontmatterRecord } from '../../application/panels/user-store.js';
/** Mount under existing and newly created agents; the caller owns refresh and teardown. */
export function mountProjectCommands(ctx, catalog, t, dataRoot, allows) {
    return mountProjectSurface(ctx, catalog, 'commands', scope => new CommandMountRegistry(scope, t, dataRoot), false, allows);
}
/** MCP uses a separate injected child so network startup cannot delay local commands. */
export function mountProjectMcp(ctx, catalog, dataRoot, mcpMounts, allows) {
    return mountProjectSurface(ctx, catalog, 'tools', scope => {
        const registry = mcpMounts(scope, dataRoot);
        registry.setBackendProvider(() => catalog.mcpBackend());
        return registry;
    }, false, allows);
}
/** Wait for both bridge dependencies before attempting a scoped hook mount. */
export function mountProjectHooks(ctx, catalog) {
    return mountProjectSurface(ctx, catalog, ['shell', 'sessionProjections'], scope => new HooksMountRegistry(scope));
}
export async function suiteInstructions(suites, paths = {}) {
    const chunks = [];
    const errors = [];
    for (const suite of suites) {
        if (!suite.enabled || suite.activeSurfaces.skills === false)
            continue;
        // Startup instructions are author-written suite text like any other
        // surface: the paths they name have to resolve before the model reads them.
        const root = pluginRootOf(suite);
        const context = {
            ...(root === undefined ? {} : { root, ...(paths.dataRoot === undefined ? {} : { data: suiteDataDir(paths.dataRoot, suite.sourceId, suite.id) }) }),
            ...(paths.projectDir === undefined ? {} : { projectDir: paths.projectDir })
        };
        const expand = (text) => expandPluginPaths(text, context);
        if (suite.systemPrompt !== undefined)
            chunks.push(expand(suite.systemPrompt));
        if (suite.manifest.startupSkill === undefined)
            continue;
        const skill = suite.skills.find(skill => skill.name === suite.manifest.startupSkill);
        if (skill === undefined) {
            errors.push({ suiteId: `${suite.sourceId}/${suite.id}`, reason: `startup skill ${suite.manifest.startupSkill} was not discovered` });
            continue;
        }
        try {
            const content = await readFile(skill.file, 'utf8');
            if (parseFrontmatterRecord(content).disabled === true)
                continue;
            chunks.push(expand(stripFrontmatter(content)));
            if (suite.manifest.skillInstructions !== undefined)
                chunks.push(expand(suite.manifest.skillInstructions));
        }
        catch {
            errors.push({ suiteId: `${suite.sourceId}/${suite.id}`, reason: `startup skill ${skill.name} is unreadable` });
        }
    }
    return { text: chunks.join('\n\n'), errors };
}
function mountProjectSurface(ctx, catalog, service, create, withoutProject = false, 
/**
 * The workspace switch this surface answers, read on every refresh. A
 * switched-off surface reconciles to an empty snapshot, which is the same
 * "nothing wanted" pass a project with no such files already produces: the
 * agent-scoped seat stays attached and only the data it serves collapses.
 */
allows) {
    const host = ctx;
    const mounts = new Map();
    const serviceLabel = typeof service === 'string' ? service : service.join(',');
    let disposed = false;
    const warn = (error) => ctx.logger?.warn(`[dsh-agent-plugins-market] project ${serviceLabel}: ${String(error)}`);
    const attach = (agent) => {
        const cwd = agent.session.header.cwd;
        if (disposed || (cwd === undefined && !withoutProject) || mounts.has(agent))
            return;
        let refresh = async () => { };
        const fiber = agent.ctx.inject(typeof service === 'string' ? [service] : service, scope => {
            const registry = create(scope, agent);
            let active = true;
            let queue = Promise.resolve();
            refresh = () => {
                queue = queue.catch(warn).then(async () => {
                    if (!active)
                        return;
                    const off = allows?.() === false;
                    const snapshot = cwd === undefined || off ? { enabledSuites: [] } : await catalog.readProjectCatalog(cwd);
                    if (!active)
                        return;
                    const diagnostics = await registry.reconcile([...snapshot.enabledSuites]);
                    if (!active)
                        await registry.disposeAll();
                    for (const diagnostic of diagnostics)
                        warn(`${diagnostic.suiteId}: ${diagnostic.reason}`);
                });
                return queue;
            };
            scope.effect(() => async () => {
                active = false;
                await registry.disposeAll();
            }, `dsh-agent-plugins-market: project ${serviceLabel}`);
            void refresh().catch(warn);
        });
        mounts.set(agent, { fiber, refresh: () => refresh() });
    };
    const detach = async (agent) => {
        const mount = mounts.get(agent);
        mounts.delete(agent);
        await mount?.fiber.dispose();
    };
    // One lifecycle listener covers every startup path: the host merged the old
    // agent/session-start emit into agent/created (which now carries the
    // startup/resume/clear/compact source) and fires it serially.
    const unwatchCreated = ctx.on('agent/created', ({ agent }) => {
        const projectAgent = agent;
        attach(projectAgent);
        // The refresh chain can reject — its queue body re-reads the project
        // catalog — and the host emits this event without awaiting the listener,
        // so an unhandled rejection here would surface at every session start.
        void mounts.get(projectAgent)?.refresh().catch(warn);
    });
    const unwatchDisposed = ctx.on('agent/disposed', ({ agent }) => {
        void detach(agent).catch(warn);
    });
    for (const agent of host.agents.list())
        attach(agent);
    return {
        refresh: async () => {
            await Promise.all([...mounts.values()].map(mount => mount.refresh()));
        },
        dispose: async () => {
            disposed = true;
            unwatchCreated();
            unwatchDisposed();
            await Promise.all([...mounts.keys()].map(detach));
        }
    };
}
