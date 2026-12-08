/**
 * Runtime LSP mounts: one live `dsh-lsp-stdio` child plugin per enabled
 * provider in a suite's inline `lspServers` table, mounted through `ctx.plugin`.
 *
 * Mounts reconcile against the enabled-suite set exactly like the MCP mounts:
 * reconcile() unmounts rows whose suite was disabled or removed and mounts
 * rows that appeared. The first wanted server also mounts the capability seam
 * this plugin owns end to end — `ctx.lsp` and the model-facing `lsp` tool —
 * because the dsh installation does not carry the LSP packages; the last one
 * releases it, so a profile that never enables an LSP suite never grows the
 * `lsp` tool.
 *
 * Provisioning is a property of the plugin, not of the profile: both mounts
 * are unconditional and the version comes from this package's dependency
 * declaration. Nothing probes whether the profile already carries a seam — a
 * seam another layer registered comes back as a `seam-conflict` diagnostic
 * naming the layer to remove, so the aligned copy is the only one that can run.
 *
 * A failure the plugin cannot fix itself (a package that is genuinely absent
 * from the profile) reports a one-line `host-missing` diagnostic that does not
 * enter the retry schedule. Mount failures that can resolve after user action
 * (installing the language server executable) do retry.
 *
 * Provider identity: one `${suiteId}/${serverKey}` provider id per server, so
 * two suites declaring the same server key mount independently. Extension
 * ownership in `ctx.lsp` is exclusive by design; when two enabled suites
 * claim the same extension the later mount fails with `seam-conflict` and the
 * user resolves it through per-suite surface toggles.
 */
import type { Context } from '@deepseek-ai/cordis';
import type { ExtensionLspProvider } from '../../../../market-runtime/src/index.js';
import { type LegacyLspSeam } from '../../application/lsp/profile-seam.js';
import { type PluginPathContext } from '../../../../market-catalog/src/index.js';
import type { Suite } from '../../../../market-contracts/src/model/types.js';
import type { LspMountDiagnostic } from '../../../../market-contracts/src/contracts/lsp.js';
import type { LspCallObservation } from '../../../../market-contracts/src/contracts/lsp-status.js';
export type { LspMountDiagnostic };
/** One dsh-lsp-stdio server configuration row (its Config.servers entry). */
export interface LspStdioServerConfig {
    command: string;
    args: string[];
    extensionToLanguage: Record<string, string>;
    env?: Record<string, string>;
    initializationOptions?: unknown;
    configuration?: unknown;
}
/** Build one dsh-lsp-stdio Config.servers entry from a normalized spec. */
export declare function toLspServerConfig(spec: {
    command: string;
    args: string[];
    extensionToLanguage: Record<string, string>;
    env?: Record<string, string>;
    initializationOptions?: unknown;
    configuration?: unknown;
}): LspStdioServerConfig;
/** Resolve author-written paths in one declaration before the host spawns the server. */
export declare function expandLspServerConfig(config: LspStdioServerConfig, context: PluginPathContext): LspStdioServerConfig;
/** Minimal structural shape of a dynamically imported host plugin module. */
interface HostModule {
    default?: unknown;
}
export declare class LspMountRegistry {
    private readonly ctx;
    private readonly live;
    /** Serialize mount and unmount passes so a disable cannot race an in-flight spawn. */
    private readonly passes;
    /** Delayed re-attempts for mounts that are not live yet. */
    private readonly retries;
    /**
     * Mount keys flagged for an explicit rebuild: the next reconcile tears the
     * live provider down and mounts a fresh one even though its resolved config
     * is unchanged. A provider whose server died underneath it still matches its
     * own fingerprint, and `ctx.lsp` exposes no death signal, so this flag is the
     * only way a live mount is ever re-verified.
     */
    private readonly forcedRemounts;
    /**
     * What the last `lsp` call routed to each provider did, keyed by provider id.
     *
     * The seam publishes no process death, so a mounted provider that died keeps
     * matching its own config and reads as mounted until someone queries it. This
     * record is the only evidence of that state: the composition root reports the
     * outcome of every `lsp` call here, and the status row carries the latest one.
     */
    private readonly observations;
    /** Snapshot of the last reconciled suite set, replayed by retry passes. */
    private lastEnabled;
    /** Host module loader; overridable for tests. */
    private loadHost;
    /**
     * Reads the profile files when a seam conflict needs explaining. Injectable
     * because it touches the machine's own `$DSH_HOME`, so a test must not
     * inherit whatever the developer running it happens to have configured.
     */
    private readonly locateSeams;
    /** `ctx.lsp` seam loader, mounted only when the profile supplies no service. */
    private loadService;
    /** `lsp` tool loader, mounted only when the profile publishes no such tool. */
    private loadTool;
    /** Capability plugins this registry mounted, in mount order, disposed with the last server. */
    private readonly capability;
    /** Whether the capability seam was already resolved for the current wanted set. */
    private capabilityReady;
    /** Why the capability seam is unavailable; re-attempted on the next reconcile pass. */
    private capabilityFailure;
    /** Latest diagnostic per suite id; cleared when its suite mounts or leaves the wanted set. */
    private readonly lastDiagnostics;
    /** Plugin storage root holding each suite's `${PLUGIN_DATA}` directory; unset leaves the variable verbatim. */
    private pluginDataRoot?;
    /** Direct (user-configured) server provider; defaults to none. */
    private directProvider;
    /** Per-workspace entry filter; an absent provider mounts everything wanted. */
    private entryFilter;
    private disabledProvider;
    private disabledSnapshot;
    private demandedProviderIds;
    constructor(ctx: Context, loadHost?: () => Promise<HostModule | undefined>, loadService?: () => Promise<HostModule | undefined>, loadTool?: () => Promise<HostModule | undefined>, locateSeams?: () => Promise<LegacyLspSeam[]>);
    /** Queue one reconciliation behind any in-flight mount/unmount pass. */
    reconcile(enabledSuites: Suite[]): Promise<LspMountDiagnostic[]>;
    /**
     * Flag one mount for an explicit rebuild on the next reconcile.
     *
     * The flag only matters for a live mount, because that is the one a config
     * comparison would otherwise keep: a key with no live mount is mounted by
     * the ordinary pass. A flag whose teardown fails survives to the next pass.
     * @param key - the provider id the mount was created under, `${suiteId}/${serverKey}`.
     */
    forceRemount(key: string): void;
    /**
     * Flag every live mount for an explicit rebuild on the next reconcile: the
     * manual restart path, and the only way to replace a language-server process
     * that died or wedged underneath its own mount.
     */
    forceRemountAll(): void;
    /** Mount/unmount LSP servers to match the enabled suites plus direct config exactly. */
    private reconcileNow;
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
    private resolveServerCommand;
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
    private ensureCapability;
    /** Mount one capability plugin and remember it for teardown with the last server. */
    private mountCapability;
    /**
     * Explain a taken seam, naming the profile layer to remove when one can be
     * found on disk. Releases before the plugin provisioned LSP itself told users
     * to add that layer by hand, so the message points at the exact file and rows
     * rather than at "the profile" in general.
     */
    private seamConflictReason;
    /** Dispose the capability seam this registry mounted, once no wanted server needs it. */
    private releaseCapability;
    /** Install the plugin storage root per-suite data directories resolve against. */
    setPluginDataRoot(root: string): void;
    /** Install the direct (user-configured) server provider used at reconcile time. */
    setDirectProvider(provider: () => Promise<Record<string, import('../../../../market-contracts/src/model/types.js').LspServerSpec>>): void;
    /**
     * Install the per-workspace entry filter read at wanted-row time. A filtered
     * server is never added to its suite's wanted config, so it unmounts through
     * the ordinary fingerprint pass; the registry itself stays attached.
     */
    setEntryFilter(filter: () => {
        allows(face: 'lsp', entryId: string): boolean;
    }): void;
    /** Session demand overrides ordinary disabled-provider defaults only; validation and entry filters still apply. */
    setDemandedProviderIdsProvider(provider: () => ReadonlySet<string>): void;
    setDisabledProvider(provider: () => Promise<Set<string>>): void;
    /** Read current global disabled IDs without merging session demand. */
    globalDisabledProviderIds(): Promise<ReadonlySet<string>>;
    disabledServers(): Set<string>;
    /** The latest mount diagnostic per suite, for the LSP status surface. */
    diagnosticsSnapshot(): Map<string, LspMountDiagnostic>;
    /** Whether this registry owns the LSP tool, including its startup publication window. */
    ownsTool(): boolean;
    /** Routes from successfully mounted provider tables; conflicts and failed mounts publish none. */
    providerOwnership(): ExtensionLspProvider[];
    /** Whether at least one suite mount is live. */
    hasLiveMounts(): boolean;
    /** The suite keys whose mount is live right now, so a row reads its own health. */
    liveKeys(): ReadonlySet<string>;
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
    observe(filePath: string, outcome: {
        ok: boolean;
        error?: string;
    }): void;
    /** The latest call observation per provider id, for the status rows. */
    observationSnapshot(): ReadonlyMap<string, LspCallObservation>;
    /** Mount one provider as an independently disposable `dsh-lsp-stdio` instance. */
    private mountWith;
    private unmount;
    /** Dispose every live mount after queued reconciliation passes settle. */
    disposeAll(): Promise<void>;
}
