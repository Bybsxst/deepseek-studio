import { DIRECT_LSP_SUITE_ID } from '../../application/lsp/lsp-status.js';
import { SerialPassQueue, RetryScheduler } from '../../../../market-runtime/src/index.js';
import { describeLegacySeam, findLegacyLspSeams } from '../../application/lsp/profile-seam.js';
import { qualifiedSuiteId, suiteDataDir } from '../../../../market-catalog/src/index.js';
import { expandPluginPaths, pluginRootOf } from '../../../../market-catalog/src/index.js';
import { causeMessages } from '../../../../market-runtime/src/index.js';
import { resolveDeclaredCommand } from '../../../../market-runtime/src/index.js';
/**
 * The leading-dot lowercase extension a path ends with, or '' when it has none.
 * @param filePath - the file the `lsp` call named.
 * @returns the extension `.ts`, or '' for a path without one.
 */
function extensionOf(filePath) {
    const base = filePath.slice(filePath.lastIndexOf('/') + 1);
    const dot = base.lastIndexOf('.');
    return dot <= 0 ? '' : base.slice(dot).toLowerCase();
}
/** Build one dsh-lsp-stdio Config.servers entry from a normalized spec. */
export function toLspServerConfig(spec) {
    return {
        command: spec.command,
        args: spec.args,
        extensionToLanguage: spec.extensionToLanguage,
        ...(spec.env === undefined ? {} : { env: spec.env }),
        ...(spec.initializationOptions === undefined ? {} : { initializationOptions: spec.initializationOptions }),
        ...(spec.configuration === undefined ? {} : { configuration: spec.configuration })
    };
}
/** Resolve author-written paths in one declaration before the host spawns the server. */
export function expandLspServerConfig(config, context) {
    return {
        ...config,
        command: expandPluginPaths(config.command, context),
        args: config.args.map(argument => expandPluginPaths(argument, context)),
        ...(config.env === undefined ? {} : { env: Object.fromEntries(Object.entries(config.env).map(([key, value]) => [key, expandPluginPaths(value, context)])) })
    };
}
/** Import specifiers kept as string literals so the host packages stay dynamically loaded. */
const LSP_STDIO_IMPORT = '@deepseek-ai/dsh-lsp-stdio';
const LSP_SERVICE_IMPORT = '@deepseek-ai/dsh-lsp';
const LSP_TOOL_IMPORT = '@deepseek-ai/dsh-tool-lsp';
/**
 * Build one lazy loader for a host package. The specifier stays a literal in a
 * top-level `const` so an absent package degrades to `undefined` instead of
 * failing the import of this module.
 */
function lazyImport(specifier) {
    return async () => {
        try {
            return (await import(/* @vite-ignore */ specifier));
        }
        catch {
            return undefined;
        }
    };
}
export class LspMountRegistry {
    ctx;
    live = new Map();
    /** Serialize mount and unmount passes so a disable cannot race an in-flight spawn. */
    passes = new SerialPassQueue();
    /** Delayed re-attempts for mounts that are not live yet. */
    retries;
    /**
     * Mount keys flagged for an explicit rebuild: the next reconcile tears the
     * live provider down and mounts a fresh one even though its resolved config
     * is unchanged. A provider whose server died underneath it still matches its
     * own fingerprint, and `ctx.lsp` exposes no death signal, so this flag is the
     * only way a live mount is ever re-verified.
     */
    forcedRemounts = new Set();
    /**
     * What the last `lsp` call routed to each provider did, keyed by provider id.
     *
     * The seam publishes no process death, so a mounted provider that died keeps
     * matching its own config and reads as mounted until someone queries it. This
     * record is the only evidence of that state: the composition root reports the
     * outcome of every `lsp` call here, and the status row carries the latest one.
     */
    observations = new Map();
    /** Snapshot of the last reconciled suite set, replayed by retry passes. */
    lastEnabled = [];
    /** Host module loader; overridable for tests. */
    loadHost;
    /**
     * Reads the profile files when a seam conflict needs explaining. Injectable
     * because it touches the machine's own `$DSH_HOME`, so a test must not
     * inherit whatever the developer running it happens to have configured.
     */
    locateSeams;
    /** `ctx.lsp` seam loader, mounted only when the profile supplies no service. */
    loadService;
    /** `lsp` tool loader, mounted only when the profile publishes no such tool. */
    loadTool;
    /** Capability plugins this registry mounted, in mount order, disposed with the last server. */
    capability = [];
    /** Whether the capability seam was already resolved for the current wanted set. */
    capabilityReady = false;
    /** Why the capability seam is unavailable; re-attempted on the next reconcile pass. */
    capabilityFailure;
    /** Latest diagnostic per suite id; cleared when its suite mounts or leaves the wanted set. */
    lastDiagnostics = new Map();
    /** Plugin storage root holding each suite's `${PLUGIN_DATA}` directory; unset leaves the variable verbatim. */
    pluginDataRoot;
    /** Direct (user-configured) server provider; defaults to none. */
    directProvider = async () => ({});
    /** Per-workspace entry filter; an absent provider mounts everything wanted. */
    entryFilter;
    disabledProvider = async () => new Set();
    disabledSnapshot = new Set();
    demandedProviderIds = () => new Set();
    constructor(ctx, loadHost, loadService, loadTool, locateSeams) {
        this.ctx = ctx;
        this.loadHost = loadHost ?? lazyImport(LSP_STDIO_IMPORT);
        this.loadService = loadService ?? lazyImport(LSP_SERVICE_IMPORT);
        this.loadTool = loadTool ?? lazyImport(LSP_TOOL_IMPORT);
        this.locateSeams = locateSeams ?? findLegacyLspSeams;
        this.retries = new RetryScheduler({
            replay: () => this.reconcile(this.lastEnabled),
            log: message => this.ctx.logger?.warn?.(`[dsh-agent-plugins-market] ${message}`)
        });
    }
    /** Queue one reconciliation behind any in-flight mount/unmount pass. */
    reconcile(enabledSuites) {
        return this.passes.run(() => this.reconcileNow(enabledSuites));
    }
    /**
     * Flag one mount for an explicit rebuild on the next reconcile.
     *
     * The flag only matters for a live mount, because that is the one a config
     * comparison would otherwise keep: a key with no live mount is mounted by
     * the ordinary pass. A flag whose teardown fails survives to the next pass.
     * @param key - the provider id the mount was created under, `${suiteId}/${serverKey}`.
     */
    forceRemount(key) {
        if (this.live.has(key))
            this.forcedRemounts.add(key);
    }
    /**
     * Flag every live mount for an explicit rebuild on the next reconcile: the
     * manual restart path, and the only way to replace a language-server process
     * that died or wedged underneath its own mount.
     */
    forceRemountAll() {
        for (const key of this.live.keys())
            this.forcedRemounts.add(key);
    }
    /** Mount/unmount LSP servers to match the enabled suites plus direct config exactly. */
    async reconcileNow(enabledSuites) {
        this.lastEnabled = [...enabledSuites];
        const active = enabledSuites.filter(suite => suite.activeSurfaces.lsp !== false);
        const wanted = new Map();
        const diagnostics = [];
        const disabled = await this.disabledProvider();
        const demanded = new Set(this.demandedProviderIds());
        this.disabledSnapshot = new Set(disabled);
        for (const suite of active) {
            const servers = Object.values(suite.lsp?.servers ?? {});
            if (servers.length === 0)
                continue;
            // The wanted key is the qualified suite id: bare suite ids are unique
            // per source only, so two sources shipping the same suite name would
            // otherwise shadow each other's mount and diagnostics.
            const key = qualifiedSuiteId(suite.sourceId, suite.id);
            const config = {};
            const facts = [];
            const pathExtensions = [];
            const root = pluginRootOf(suite);
            const context = {
                ...(root === undefined ? {} : { root }),
                ...(root === undefined || this.pluginDataRoot === undefined ? {} : { data: suiteDataDir(this.pluginDataRoot, suite.sourceId, suite.id) })
            };
            for (const spec of servers) {
                if (disabled.has(`${key}/${spec.key}`) && !demanded.has(`${key}/${spec.key}`))
                    continue;
                // The per-workspace resource filter answers by the status-row id, so
                // the window and the mount agree on what one entry names.
                if (this.entryFilter?.().allows('lsp', `lsp:${key}/${spec.key}`) === false)
                    continue;
                const serverConfig = expandLspServerConfig(toLspServerConfig(spec), context);
                config[`${key}/${spec.key}`] = await this.resolveServerCommand(serverConfig, spec.key, facts, pathExtensions);
            }
            if (Object.keys(config).length > 0)
                wanted.set(key, { config, facts, pathExtensions });
        }
        // Direct user-configured servers ride the same mount path under the
        // sentinel suite id, so their lifecycle (retries, diagnostics, disposal)
        // is identical to a suite's.
        const direct = await this.directProvider();
        const directKeys = Object.keys(direct);
        if (directKeys.length > 0) {
            const config = {};
            const facts = [];
            const pathExtensions = [];
            for (const [key, spec] of Object.entries(direct)) {
                if (disabled.has(`${DIRECT_LSP_SUITE_ID}/${key}`) && !demanded.has(`${DIRECT_LSP_SUITE_ID}/${key}`))
                    continue;
                if (this.entryFilter?.().allows('lsp', `lsp:direct/${key}`) === false)
                    continue;
                config[`${DIRECT_LSP_SUITE_ID}/${key}`] = await this.resolveServerCommand(toLspServerConfig(spec), key, facts, pathExtensions);
            }
            if (Object.keys(config).length > 0)
                wanted.set(DIRECT_LSP_SUITE_ID, {
                    config,
                    facts,
                    pathExtensions
                });
        }
        // Each child owns one provider, so changing a sibling cannot restart its process pool.
        const wantedProviders = new Map();
        for (const [suiteId, entry] of wanted) {
            for (const [providerId, config] of Object.entries(entry.config)) {
                wantedProviders.set(providerId, { suiteId, entry: { ...entry, config: { [providerId]: config } } });
            }
        }
        for (const [key, live] of [...this.live]) {
            const target = wantedProviders.get(key);
            // A forced key skips the fingerprint match on purpose: a provider whose
            // server died underneath it still matches its own config, so only the
            // explicit restart tears it down and lets the next query spawn afresh.
            if (target !== undefined && !this.forcedRemounts.has(key) && live.fingerprint === JSON.stringify(target.entry.config))
                continue;
            const reason = await this.unmount(key, live);
            // A flag survives a failed teardown so the next pass retries it, and is
            // spent once the mount is actually gone.
            if (reason === undefined)
                this.forcedRemounts.delete(key);
            this.lastDiagnostics.delete(key);
            if (reason !== undefined)
                diagnostics.push({ suiteId: live.suiteId, serverKey: live.serverKeys.join(','), reason, code: 'unmount-failed' });
        }
        // A flag on a key with no live mount has nothing to tear down: the mount
        // loop below covers it for the ordinary reason, so the flag is dropped
        // rather than kept until something else notices it.
        for (const key of this.forcedRemounts)
            if (!this.live.has(key))
                this.forcedRemounts.delete(key);
        if (wantedProviders.size === 0 && this.live.size === 0)
            await this.releaseCapability();
        const capabilityFailure = wantedProviders.size > 0 ? await this.ensureCapability() : undefined;
        for (const [key, { suiteId, entry }] of wantedProviders) {
            if (this.live.has(key)) {
                this.lastDiagnostics.delete(key);
                // Already live: any budget left from an earlier failure is history.
                this.retries.settle(key);
                continue;
            }
            const causes = [...(capabilityFailure?.causes ?? []), ...entry.facts];
            const failure = capabilityFailure === undefined
                ? await this.mountWith(key, suiteId, entry.config, entry.facts, entry.pathExtensions)
                : {
                    suiteId,
                    serverKey: Object.keys(entry.config).join(','),
                    reason: capabilityFailure.reason,
                    code: capabilityFailure.code,
                    ...(causes.length === 0 ? {} : { causes })
                };
            if (failure !== undefined) {
                diagnostics.push(failure);
                this.lastDiagnostics.set(key, failure);
                this.retries.schedule({ key, label: failure.suiteId, ...(failure.code === 'host-missing' ? {} : { reason: failure.reason }) });
            }
            else {
                this.lastDiagnostics.delete(key);
                // Live again: a later failure starts from the first retry delay.
                this.retries.settle(key);
            }
        }
        for (const key of this.lastDiagnostics.keys()) {
            if (!wantedProviders.has(key))
                this.lastDiagnostics.delete(key);
        }
        return diagnostics;
    }
    /**
     * Resolve one server's declared command, extending its `PATH` from the
     * login shell only when the current environment cannot find the command.
     *
     * An explicit `env.PATH` is a declaration and is left verbatim; the command
     * itself is never rewritten. A resolution fact (the extension, or the
     * searched `PATH` when it still failed) is appended to the suite's facts so
     * it reaches the mount diagnostic; a fact is also a PATH extension exactly
     * when `resolution.path` is set, and rides `pathExtensions` for the trace log.
     */
    async resolveServerCommand(config, serverKey, facts, pathExtensions) {
        const resolution = await resolveDeclaredCommand(this.ctx, config.command, config.env ?? {});
        if (resolution === undefined)
            return config;
        if (resolution.diagnostic !== undefined) {
            const fact = `${serverKey}: ${resolution.diagnostic}`;
            facts.push(fact);
            if (resolution.path !== undefined)
                pathExtensions.push(fact);
        }
        if (resolution.path === undefined)
            return config;
        return { ...config, env: { ...(config.env ?? {}), PATH: resolution.path } };
    }
    /**
     * Mount the capability seam this plugin delivers end to end: `ctx.lsp`, then the model-facing
     * `lsp` tool.
     *
     * The plugin never asks what the profile already carries. Its dependency declaration decides
     * the version, so deferring to a seam another layer registered would silently run whatever
     * version that layer picked. Both mounts are therefore unconditional; a seam that is already
     * taken comes back as a `seam-conflict` diagnostic naming the layer to remove, which is the
     * only way the aligned copy can own it.
     * @returns the failure, or undefined when the seam is ready.
     */
    async ensureCapability() {
        // A previous failure is re-attempted on the next pass: the user can fix a profile and the
        // retry schedule re-runs reconcile, while a module that still cannot load fails just as fast.
        if (this.capabilityReady && this.capabilityFailure === undefined)
            return undefined;
        this.capabilityReady = true;
        this.capabilityFailure = undefined;
        const ctx = this.ctx;
        if (typeof ctx.plugin !== 'function')
            return (this.capabilityFailure = { reason: 'the host context does not support dynamic plugin mounting', code: 'host-missing' });
        for (const [load, specifier] of [
            [this.loadService, LSP_SERVICE_IMPORT],
            [this.loadTool, LSP_TOOL_IMPORT]
        ]) {
            const failure = await this.mountCapability(load, specifier);
            if (failure !== undefined)
                return (this.capabilityFailure = failure);
        }
        return undefined;
    }
    /** Mount one capability plugin and remember it for teardown with the last server. */
    async mountCapability(load, specifier) {
        const module = await load();
        if (module === undefined)
            return { reason: `the ${specifier} package is not installed in this profile`, code: 'host-missing' };
        const ctx = this.ctx;
        let handle;
        try {
            handle = ctx.plugin(module.default ?? module, {});
            await handle.await();
        }
        catch (error) {
            // A failed startup can leave a half-mounted handle behind; drop it before reporting.
            if (handle !== undefined) {
                try {
                    await handle.dispose();
                }
                catch {
                    // Ignore teardown errors: the startup failure is the real signal.
                }
            }
            const message = error instanceof Error ? error.message : String(error);
            // `service "lsp" has been registered` / `tool "lsp" is already registered`: another layer
            // owns the seam. Report the layer to drop rather than falling back to its version.
            if (/already registered|has been registered/.test(message)) {
                return { reason: await this.seamConflictReason(specifier, message), code: 'seam-conflict', causes: causeMessages(error) };
            }
            return { reason: `mount failed: ${message}`, code: 'mount-failed', causes: causeMessages(error) };
        }
        this.capability.push(handle);
        return undefined;
    }
    /**
     * Explain a taken seam, naming the profile layer to remove when one can be
     * found on disk. Releases before the plugin provisioned LSP itself told users
     * to add that layer by hand, so the message points at the exact file and rows
     * rather than at "the profile" in general.
     */
    async seamConflictReason(specifier, message) {
        const head = `the profile already registers its own ${specifier} (${message})`;
        const seams = await this.locateSeams().catch(() => []);
        const seam = seams[0];
        if (seam === undefined) {
            return `${head}; remove that layer from the profile (a manual \`cordis.patch.yml\` row, or a profile dependency on the package) so this plugin's aligned copy owns the seam`;
        }
        return `${head}; ${describeLegacySeam(seam)} — remove those rows (the LSP panel offers a one-click removal) so this plugin's aligned copy owns the seam`;
    }
    /** Dispose the capability seam this registry mounted, once no wanted server needs it. */
    async releaseCapability() {
        const handles = this.capability.splice(0);
        this.capabilityReady = false;
        this.capabilityFailure = undefined;
        for (const handle of handles.reverse()) {
            try {
                await handle.dispose();
            }
            catch (error) {
                this.ctx.logger?.warn?.(`[dsh-agent-plugins-market] LSP capability teardown failed: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
    }
    /** Install the plugin storage root per-suite data directories resolve against. */
    setPluginDataRoot(root) {
        this.pluginDataRoot = root;
    }
    /** Install the direct (user-configured) server provider used at reconcile time. */
    setDirectProvider(provider) {
        this.directProvider = provider;
    }
    /**
     * Install the per-workspace entry filter read at wanted-row time. A filtered
     * server is never added to its suite's wanted config, so it unmounts through
     * the ordinary fingerprint pass; the registry itself stays attached.
     */
    setEntryFilter(filter) {
        this.entryFilter = filter;
    }
    /** Session demand overrides ordinary disabled-provider defaults only; validation and entry filters still apply. */
    setDemandedProviderIdsProvider(provider) {
        this.demandedProviderIds = provider;
    }
    setDisabledProvider(provider) {
        this.disabledProvider = provider;
    }
    /** Read current global disabled IDs without merging session demand. */
    async globalDisabledProviderIds() {
        return new Set(await this.disabledProvider());
    }
    disabledServers() {
        return new Set(this.disabledSnapshot);
    }
    /** The latest mount diagnostic per suite, for the LSP status surface. */
    diagnosticsSnapshot() {
        const suites = new Map();
        for (const diagnostic of this.lastDiagnostics.values()) {
            if (!suites.has(diagnostic.suiteId))
                suites.set(diagnostic.suiteId, diagnostic);
        }
        return suites;
    }
    /** Whether this registry owns the LSP tool, including its startup publication window. */
    ownsTool() {
        return this.capabilityReady && this.capabilityFailure === undefined;
    }
    /** Routes from successfully mounted provider tables; conflicts and failed mounts publish none. */
    providerOwnership() {
        return [...this.live.values()].flatMap(mount => mount.providers);
    }
    /** Whether at least one suite mount is live. */
    hasLiveMounts() {
        return this.live.size > 0;
    }
    /** The suite keys whose mount is live right now, so a row reads its own health. */
    liveKeys() {
        return new Set(this.live.keys());
    }
    /**
     * Record what the last `lsp` call routed to one provider did.
     *
     * Attribution is by file extension: the seam routes a request to the one
     * provider claiming that extension, and rejects a duplicate claim at mount
     * time, so a path names at most one live provider. A path no live provider
     * claims belongs to the host's own seams or to nothing, and records nothing.
     * @param filePath - the file the `lsp` call named.
     * @param outcome - whether the call returned an error, and its message.
     */
    observe(filePath, outcome) {
        const extension = extensionOf(filePath);
        if (extension === '')
            return;
        const at = Date.now();
        for (const mount of this.live.values()) {
            for (const provider of mount.providers) {
                if (!provider.extensions.includes(extension))
                    continue;
                // The row id is the mount key: provider ids are the row ids, and the
                // resource id is that same string with the `lsp:` scheme in front.
                this.observations.set(provider.resourceId.replace(/^lsp:/, ''), { at, ok: outcome.ok, ...(outcome.error === undefined ? {} : { error: outcome.error }) });
            }
        }
    }
    /** The latest call observation per provider id, for the status rows. */
    observationSnapshot() {
        return new Map(this.observations);
    }
    /** Mount one provider as an independently disposable `dsh-lsp-stdio` instance. */
    async mountWith(key, suiteId, servers, facts = [], pathExtensions = []) {
        const hostKeys = Object.keys(servers).join(',');
        const module = await this.loadHost();
        if (module === undefined) {
            return { suiteId, serverKey: hostKeys, reason: HOST_MISSING_REASON, code: 'host-missing' };
        }
        const plugin = module.default ?? module;
        const mountCtx = this.ctx;
        if (typeof mountCtx.plugin !== 'function') {
            return { suiteId, serverKey: hostKeys, reason: 'the host context does not support dynamic plugin mounting', code: 'host-missing' };
        }
        let handle;
        // Timed here because this is where a start is waited for: a language server that
        // takes thirty seconds to come up and one that fails at once read the same without it.
        const startedAt = Date.now();
        try {
            handle = mountCtx.plugin(plugin, { servers });
            await handle.await();
        }
        catch (error) {
            // A failed startup can leave a half-mounted handle behind; drop it so
            // no orphan child process survives, then report the real signal.
            if (handle !== undefined) {
                try {
                    await handle.dispose();
                }
                catch {
                    // Ignore teardown errors: the startup failure is the real signal.
                }
            }
            const message = error instanceof Error ? error.message : String(error);
            const conflict = /already handled by another LSP provider|already registered/.test(message);
            return {
                suiteId,
                serverKey: hostKeys,
                reason: `mount failed: ${message}`,
                code: conflict ? 'seam-conflict' : 'mount-failed',
                mountMs: Date.now() - startedAt,
                causes: [...causeMessages(error), ...facts]
            };
        }
        // The mount is live: only a genuine PATH extension is worth a trace, and
        // resolveServerCommand already marked those facts structurally.
        for (const fact of pathExtensions)
            this.ctx.logger?.info?.(`[dsh-agent-plugins-market] ${key}: ${fact}`);
        const providers = Object.entries(servers).map(([providerId, config]) => ({
            resourceId: suiteId === DIRECT_LSP_SUITE_ID ? 'lsp:direct/' + providerId.slice(suiteId.length + 1) : 'lsp:' + providerId,
            ...(suiteId === DIRECT_LSP_SUITE_ID ? {} : { suiteId }),
            extensions: Object.keys(config.extensionToLanguage)
        }));
        this.live.set(key, { fingerprint: JSON.stringify(servers), suiteId, serverKeys: Object.keys(servers), providers, disposer: () => handle.dispose() });
        return undefined;
    }
    async unmount(key, live) {
        try {
            await live.disposer();
            this.live.delete(key);
            for (const provider of live.providers)
                this.observations.delete(provider.resourceId.replace(/^lsp:/, ''));
            return undefined;
        }
        catch (error) {
            const reason = `unmount failed: ${error instanceof Error ? error.message : String(error)}`;
            this.ctx.logger?.warn?.(`[dsh-agent-plugins-market] ${reason} (${live.suiteId})`);
            return reason;
        }
    }
    /** Dispose every live mount after queued reconciliation passes settle. */
    async disposeAll() {
        await this.passes.run(async () => {
            for (const [key, live] of [...this.live]) {
                await this.unmount(key, live);
            }
            await this.releaseCapability();
        });
        this.retries.clear();
        this.forcedRemounts.clear();
    }
}
const HOST_MISSING_REASON = `the ${LSP_STDIO_IMPORT} package could not be loaded from this profile; reinstall the plugin (\`dsh plugin --profile <profile> add dsh-agent-plugins-market\`) so its LSP dependencies are provisioned`;
