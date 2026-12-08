import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { qualifiedSuiteId, suiteDataDir } from '../../../../market-catalog/src/index.js';
import { expandPluginPaths, pluginRootOf } from '../../../../market-catalog/src/index.js';
import { defaultMarkdownResources, resourceCommandName, resourceText } from '../../../../market-catalog/src/index.js';
import { forwardCommandText, parseCommandResource, readCommands } from '../../application/command-resources.js';
export { readCommands } from '../../application/command-resources.js';
import { bindHostLocale } from '../host/host-locale.js';
import { expandCommandArguments } from '../../application/command-arguments.js';
import { injectDynamicContext, shellSeamOf } from './dynamic-context.js';
import { pluginMarketSource } from '../../../../market-contracts/src/host/plugin-message-source.js';
import { CommandNameRegistry, registerWithAllocatedName } from '../host/command-name-allocator.js';
import { pluginResourceId } from '../../application/panel-resources.js';
/** Render a thrown value for a diagnostic, without trusting its string coercion. */
function messageOf(error) {
    return error instanceof Error ? error.message : String(error);
}
export class CommandMountRegistry {
    ctx;
    t;
    dataRoot;
    fingerprints = new Map();
    live = new Map();
    /**
     * The call names this seat holds, and the keys they were registered under.
     *
     * Occupancy is per layer, which is the unit the host checks: this registry
     * instance registers into one layer (an agent's scope on the project path,
     * the global layer on the user path), and a sibling registry in another
     * layer neither sees nor is seen by these names.
     */
    names = new CommandNameRegistry();
    registeredName = new Map();
    /** The menu row each live registration produces, with the panel id it translates as. */
    registered = new Map();
    /** Per-workspace entry filter; an absent provider registers everything wanted. */
    entryFilter;
    selectionPolicy;
    registrationPolicy;
    allowDisabled = false;
    constructor(ctx, t = bindHostLocale(undefined), dataRoot) {
        this.ctx = ctx;
        this.t = t;
        this.dataRoot = dataRoot;
    }
    /**
     * Install the per-workspace entry filter read at wanted-row time. A filtered
     * command never becomes wanted, which unregisters it through the ordinary
     * reconcile pass — the same path a removed command file takes.
     */
    setEntryFilter(filter) {
        this.entryFilter = filter;
    }
    /**
     * Gate reconcile and execution by owning suite and authored resource name,
     * before call-name flattening or collision allocation. Unset allows all.
     */
    setSelectionPolicy(callback, registration = callback, options = {}) {
        this.selectionPolicy = callback;
        this.registrationPolicy = registration;
        this.allowDisabled = options.allowDisabled === true;
    }
    /** The live shell seam, when the profile has one; dynamic context stays literal without it. */
    shell() {
        return shellSeamOf(this.ctx);
    }
    /** Register/unregister suite commands to match the enabled suites exactly. */
    async reconcile(enabledSuites) {
        const diagnostics = [];
        const wanted = new Map();
        /** How many specs already claimed one suite-qualified call name this pass. */
        const occurrences = new Map();
        for (const suite of enabledSuites) {
            const specs = [];
            const resources = suite.activeSurfaces.commands === false ? [] : (suite.resources?.commands ?? (await defaultMarkdownResources(suite.root, 'commands')));
            for (const resource of resources) {
                const includeDisabled = this.allowDisabled && this.registrationPolicy?.(suite, resource.name) === true;
                for (const spec of await readCommands(suite.root, [resource], {
                    includeDisabled,
                    onIssue: issue => diagnostics.push({
                        suiteId: qualifiedSuiteId(suite.sourceId, suite.id),
                        command: resourceCommandName(resource.name),
                        reason: issue.reason
                    })
                }))
                    specs.push({ ...spec, resource });
            }
            const suiteRoot = pluginRootOf(suite);
            const suiteData = suiteRoot === undefined || this.dataRoot === undefined ? undefined : suiteDataDir(this.dataRoot, suite.sourceId, suite.id);
            for (const spec of specs) {
                // The registry key is source-qualified: bare suite ids are unique per
                // source only, so two sources' same-named suites would collide.
                const suiteKey = qualifiedSuiteId(suite.sourceId, suite.id);
                // Two files of one suite flatten to one call name (`git/commit` and
                // `git-commit`) and are both real commands, so the key counts them
                // apart and allocation gives the second one a suffix instead of
                // dropping it. The count is per pass, so re-reading the same suite
                // reproduces the same keys.
                const qualified = `${suiteKey}/${spec.name}`;
                const occurrence = occurrences.get(qualified) ?? 0;
                occurrences.set(qualified, occurrence + 1);
                const key = occurrence === 0 ? qualified : `${qualified}#${occurrence}`;
                // The per-workspace resource filter answers by the call name the model
                // types, so the window and the registry agree on what one row names.
                if (this.entryFilter?.().allows('commands', `commands:${spec.name}`) === false)
                    continue;
                if (this.registrationPolicy?.(suite, spec.resourceName) === false)
                    continue;
                wanted.set(key, {
                    ...spec,
                    suite,
                    suiteId: suiteKey,
                    suiteName: suite.manifest.name,
                    // Kept apart from the qualified `suiteId` above: the panel id is built
                    // from the two raw halves, exactly as the panel builds it.
                    sourceId: suite.sourceId,
                    rawSuiteId: suite.id,
                    ...(suiteRoot === undefined ? {} : { suiteRoot }),
                    ...(suiteData === undefined ? {} : { suiteData })
                });
            }
        }
        for (const [key, disposer] of [...this.live]) {
            if (!wanted.has(key)) {
                disposer();
                this.live.delete(key);
                this.fingerprints.delete(key);
                this.releaseName(key);
            }
        }
        const host = this.ctx;
        const commands = host.commands;
        if (typeof commands?.register !== 'function') {
            if (wanted.size > 0)
                diagnostics.push({ suiteId: '', command: '', reason: 'ctx.commands is not available in this profile' });
            return diagnostics;
        }
        for (const [key, { suite, ...spec }] of wanted) {
            const fingerprint = JSON.stringify(spec);
            if (this.live.has(key) && this.fingerprints.get(key) === fingerprint)
                continue;
            this.live.get(key)?.();
            this.live.delete(key);
            this.fingerprints.delete(key);
            this.releaseName(key);
            // A name the layer already holds — a sibling suite flattening to the
            // same call name, a host built-in such as /compact, or a leftover
            // registration — is the one case the host refuses outright, and a
            // refused definition is what the slash menu drops. Allocating the name
            // first turns that collision into a suffix instead of a disappearance.
            const attempt = registerWithAllocatedName(this.names, spec.name, name => commands.register({
                name,
                description: `[${spec.suiteName}] ${spec.description}`,
                ...(spec.hint === undefined ? {} : { input: { hint: spec.hint } }),
                handler: async (invocation) => {
                    const agent = invocation.agent;
                    const workdir = agent.session?.header?.cwd;
                    // The template rides the agent verbatim apart from the placeholders
                    // its author wrote: a decorator line naming this plugin or the
                    // suite would be text the command author never wrote, and the
                    // follow-up's `source` already records provenance.
                    let authoredBody = spec.body;
                    let declaredArgs = spec.args;
                    if (this.selectionPolicy) {
                        if (this.selectionPolicy(suite, spec.resourceName) !== true)
                            return { kind: 'error', text: this.t('commandNotSelected', { command: name }) };
                        try {
                            const resource = !this.allowDisabled || spec.resource.file === suite.manifest.path ? spec.resource : { name: spec.resource.name, file: spec.resource.file };
                            const fresh = parseCommandResource(resource, await resourceText(resource), { includeDisabled: this.allowDisabled });
                            if (!fresh || this.selectionPolicy(suite, spec.resourceName) !== true)
                                return { kind: 'error', text: this.t('commandNotSelected', { command: name }) };
                            authoredBody = fresh.body;
                            declaredArgs = fresh.args;
                        }
                        catch {
                            return { kind: 'error', text: this.t('commandNotSelected', { command: name }) };
                        }
                    }
                    const authored = expandPluginPaths(authoredBody, {
                        ...(spec.suiteRoot === undefined ? {} : { root: spec.suiteRoot }),
                        ...(spec.suiteData === undefined ? {} : { data: spec.suiteData }),
                        ...(workdir === undefined ? {} : { projectDir: workdir })
                    });
                    const expansion = expandCommandArguments(authored, invocation.rawInput, declaredArgs);
                    const body = expansion.text;
                    // The acknowledgement is the one line the person who typed the
                    // command sees, so an argument the body used and the input left out
                    // is named there rather than left to a literal placeholder.
                    const acknowledgement = () => {
                        const forwarded = this.t('commandAcknowledged', { command: name });
                        if (expansion.missing.length === 0)
                            return forwarded;
                        return `${forwarded} ${this.t('commandMissingArguments', { command: name, arguments: expansion.missing.join(', ') })}`;
                    };
                    if (this.selectionPolicy?.(suite, spec.resourceName) === false) {
                        return { kind: 'error', text: this.t('commandNotSelected', { command: name }) };
                    }
                    const shell = this.shell();
                    if (shell === undefined) {
                        agent.followup(createUserMessage({
                            content: [{ type: 'text', text: forwardCommandText(name, body, invocation.rawInput) }],
                            source: pluginMarketSource()
                        }));
                        return { kind: 'success', text: acknowledgement() };
                    }
                    let text;
                    try {
                        text = await injectDynamicContext(body, { shell, ...(workdir === undefined ? {} : { workdir }) });
                    }
                    catch (error) {
                        return { kind: 'error', text: error instanceof Error ? error.message : String(error) };
                    }
                    if (this.selectionPolicy?.(suite, spec.resourceName) === false) {
                        return { kind: 'error', text: this.t('commandNotSelected', { command: name }) };
                    }
                    agent.followup(createUserMessage({
                        content: [{ type: 'text', text: forwardCommandText(name, text, invocation.rawInput) }],
                        source: pluginMarketSource()
                    }));
                    return { kind: 'success', text: acknowledgement() };
                }
            }));
            if (attempt.kind === 'failed') {
                diagnostics.push({ suiteId: spec.suiteId, command: spec.name, reason: messageOf(attempt.error) });
                continue;
            }
            this.live.set(key, attempt.disposer);
            this.fingerprints.set(key, fingerprint);
            this.registeredName.set(key, attempt.name);
            // The panel addresses this document by the resource name it read plus the
            // suite it belongs to, so the id is built exactly as the panel builds it —
            // same inputs, same string, one shared cache entry.
            this.registered.set(key, { name: attempt.name, id: pluginResourceId(spec.sourceId, spec.rawSuiteId, 'commands', spec.resourceName ?? spec.name) });
            // A renamed command still works, so this is not a failure: it is the
            // one record that the name a user types is not the name the file
            // carries, which nothing else in the status surfaces would show.
            if (attempt.name !== spec.name) {
                diagnostics.push({
                    suiteId: spec.suiteId,
                    command: attempt.name,
                    reason: `registered as "${attempt.name}" because "${spec.name}" is already taken in this command layer`
                });
            }
        }
        return diagnostics;
    }
    /**
     * Every command this layer currently holds: the call name the menu row
     * carries and the panel identity that owns its translation.
     *
     * Two files of one suite can flatten to the same call name, so the
     * registration key (not the name) is what tells those rows apart; each one
     * keeps its own resource name and therefore its own translation id.
     * @returns one row per live registration, in registration-key order.
     */
    registrations() {
        return [...this.registered.values()];
    }
    /** Dispose every registered command; used at plugin teardown. */
    disposeAll() {
        for (const disposer of [...this.live.values()])
            disposer();
        for (const key of [...this.registeredName.keys()])
            this.releaseName(key);
        this.registered.clear();
        this.live.clear();
        this.fingerprints.clear();
    }
    /** Free the call name one unmounted key held, so a later claim can reuse it. */
    releaseName(key) {
        const name = this.registeredName.get(key);
        if (name === undefined)
            return;
        this.names.forget(name);
        this.registeredName.delete(key);
        this.registered.delete(key);
    }
}
