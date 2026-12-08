import type { LspLegacySeamMigration, LspStatusPayload } from '../../../market-contracts/src/contracts/lsp-status.js';
import type { MenuRowFaceWire, OverviewPayload, ServerConfigPayload, SuiteDetail, SuiteDocumentText, UserPanelKind } from '../../../market-contracts/src/contracts/market.js';
import type { McpStatusPayload } from '../../../market-mcp/src/index.js';
import type { SourceRef, Suite, SuiteSurfaceKey } from '../../../market-contracts/src/model/types.js';
import type { McpBackend } from '../../../market-contracts/src/contracts/mcp.js';
import type { McpMountDiagnostic } from '../../../market-contracts/src/contracts/mcp.js';
import { type McpServerOverride, type McpSuiteOverrides } from '../../../market-mcp/src/index.js';
import { type CatalogGitOptions, type CatalogOptions } from '../../../market-catalog/src/index.js';
import type { DocumentTranslation, TranslationFields, TranslationSurfaceKind } from '../../../market-contracts/src/contracts/translation.js';
import { type LspServerTable, type McpBackendInfo, type SourceInput, type SourcePatch } from '../../../market-contracts/src/ports/ports.js';
import { type CatalogSnapshot } from '../../../market-catalog/src/index.js';
import { codeloadTarballUrl } from '../../../market-catalog/src/index.js';
import type { MarketService } from '../../../market-contracts/src/ports/queries.js';
import type { ExtensionSuiteCandidate } from '../../../market-runtime/src/index.js';
export declare class Catalog implements MarketService {
    private readonly context;
    private readonly ports;
    private readonly snapshots;
    private readonly sourceStore;
    private readonly installs;
    private readonly mcp;
    private readonly lsp;
    private readonly translation;
    private readonly suiteQueries;
    constructor(options: CatalogOptions);
    /** Latest MCP mount diagnostics (suiteId -> reasons), fed by host reconcile. */
    get mcpDiagnostics(): McpMountDiagnostic[];
    set mcpDiagnostics(value: McpMountDiagnostic[]);
    /** The user-dimension suite root this catalog operates. */
    get userRoot(): string;
    /** The plugin storage root holding per-suite `${PLUGIN_DATA}` directories and overrides. */
    get dataRoot(): string;
    /** The shared Agent layout root the direct user declarations (hooks, MCP) are read from. */
    get agentsRoot(): string;
    /**
     * The host locale preference the panels render in.
     *
     * A read that walks many rows resolves it once and passes the value to every
     * {@link translateFields} call: the host answers the preference by projecting
     * every profile entry's live configuration, so reading it per row made a
     * panel's latency scale with its row count instead of its work.
     */
    get localePreference(): string;
    /**
     * The clock this catalog's caches age against.
     *
     * The panel row cache is derived from the same files the snapshot cache
     * walks, so it measures its maximum age on the same timeline: a test that
     * drives the catalog's injected clock drives both, and a deployment gets the
     * one process clock.
     */
    now(): number;
    get sources(): SourceRef[];
    /** Whether one suite currently carries an install entry. */
    isInstalled(sourceId: string, suiteId: string): boolean;
    /** Apply the host's project-layout switch and invalidate every project snapshot. */
    setScanProjectLayouts(enabled: boolean): Promise<void>;
    /** Load persisted user state once at plugin activation. */
    load(): Promise<void>;
    /**
     * Release the localizer's and the snapshot cache's timers; in-flight work still persists.
     *
     * Both timer sets are cancelled synchronously. The returned promise is the
     * translation cache write the localizer's disposal starts, a file under the
     * plugin data root, so the owner that disposes this catalog awaits it before
     * removing that root or reporting its own teardown complete.
     *
     * @returns fulfillment once the pending translation cache write landed.
     */
    dispose(): Promise<void>;
    /**
     * Drop every cached translation, in memory and on disk.
     *
     * Translation is lazy, so this is the whole of the reset: nothing is queued
     * here, and the next panel read repopulates the cache from scratch. The
     * in-memory copy is emptied too, or the same process would keep serving text
     * the file no longer holds.
     * @returns fulfillment once the cache is empty.
     */
    clearTranslations(): Promise<void>;
    /** Apply the current display preference to pending translation work. */
    syncTranslationEnabled(): void;
    /**
     * Wait for queued translations to finish.
     *
     * Nothing on the request path calls this — the panel renders upstream text
     * and re-reads. It exists so a test can observe the settled state instead of
     * polling.
     * @param deadlineMs - maximum wait; omitted waits for the queue alone.
     * @returns whether the queue drained before the deadline.
     */
    settleDescriptions(deadlineMs?: number): Promise<boolean>;
    /** Append config-seeded sources missing from user state and persist them. */
    mergeSources(sources: SourceRef[]): Promise<void>;
    /**
     * Panel changed hook: the HTTP layer notifies after a user-panel mutation
     * (skills / commands / agent personas). Catalog state is untouched — this
     * only runs the change pipeline so the runtime remounts commands and the
     * skill providers re-read their catalogs.
     */
    notifyPanelsChanged(): Promise<void>;
    /**
     * Wait for the derived refresh triggered by the latest change, bounded so a
     * stuck mount reports back instead of holding an explicit retry open.
     */
    refreshSettled(deadlineMs?: number): Promise<boolean>;
    /** Read one coherent user-dimension snapshot, reusing in-flight discovery. */
    readUserCatalog(): Promise<CatalogSnapshot>;
    /** Installed local user declarations, including globally disabled suites; never changes global runtime discovery. */
    installedSuiteDeclarations(): Promise<ExtensionSuiteCandidate[]>;
    /** Read installed resources, including disabled declarations, without importing unrelated sources. */
    readInstalledCatalog(): Promise<CatalogSnapshot>;
    /** Read one coherent project-dimension snapshot for a workspace cwd. */
    readProjectCatalog(cwd: string): Promise<CatalogSnapshot>;
    /** Runtime discovery scans only sources containing an enabled install. No acquisition or network access. */
    enabledUserSuites(): Promise<Suite[]>;
    /**
     * The full market overview from one user snapshot.
     *
     * The description is localized on the way out: a suite whose text is already
     * Chinese (or already bilingual) is served as authored, and every other
     * description is translated in the background. The read itself never waits on
     * a provider call — a suite with no cached translation carries its original
     * text plus a translated field only once one lands, and the panel re-reads
     * while anything reports itself pending.
     */
    overview(): Promise<OverviewPayload>;
    /** Session inventory projects the installed catalog without discovering unmanaged or uninstalled sources. */
    installedOverview(): Promise<OverviewPayload>;
    private projectOverview;
    /** One entity's translated description, pending count included. {@link TranslationService.translateFields} owns the rule. */
    translateFields(surface: TranslationSurfaceKind, id: string, fields: {
        name?: string | undefined;
        description?: string | undefined;
    }, locale: string): {
        fields: TranslationFields;
        pending: number;
    };
    /** One authored text translated chunk by chunk. {@link TranslationService.translateDocument} owns the rule for bodies. */
    translateDocument(surface: TranslationSurfaceKind, id: string, text: string, locale: string, retry?: boolean): DocumentTranslation;
    /**
     * The localized face of every `/` menu row this plugin owns.
     *
     * The rows come from the runtime registries (through
     * {@link CatalogPorts.menuRowIdentities}) because only they know the call name
     * a command actually got; the text comes from the shared translation service,
     * because the panel reads it through the same translation cache. Resolution
     * is a cache read and never a provider call: a row whose text is not cached
     * yet answers without a face, and the panel read that follows queues it.
     *
     * A field is emitted only when the translation differs from the authored
     * text. The menu shows the call name beside the label, so a name that
     * translated to itself would only duplicate the alias.
     * @returns one wire row per owned menu row, without rows carrying no translation.
     */
    menuRowFaces(): Promise<MenuRowFaceWire[]>;
    /** One suite's full detail. {@link SuiteQueries.suiteDetail} owns the composition. */
    suiteDetail(sourceId: string, suiteId: string, projectCwd?: string): Promise<SuiteDetail>;
    /** One suite document's authored text. {@link SuiteQueries.suiteDocument} owns the read. */
    suiteDocument(sourceId: string, suiteId: string, kind: UserPanelKind, name: string, projectCwd?: string): Promise<SuiteDocumentText>;
    /** One suite document's translation. {@link SuiteQueries.suiteDocumentTranslation} owns the keying. */
    suiteDocumentTranslation(sourceId: string, suiteId: string, kind: UserPanelKind, name: string, retry?: boolean, projectCwd?: string): Promise<DocumentTranslation>;
    /** Add a source and acquire it immediately (clone, download, or in-place). */
    addSource(input: SourceInput): Promise<SourceRef>;
    /** Register one unmanaged `.sources/` checkout as a source without touching its files. */
    adoptSource(id: string): Promise<SourceRef>;
    /** Unmanaged `.sources/` checkouts: present on disk, absent from state. */
    unmanagedSources(): Promise<Array<{
        id: string;
        url?: string;
    }>>;
    /** Update one source's URL, branch, kind, or archive digest. */
    updateSource(sourceId: string, patch: SourcePatch): Promise<void>;
    /** Remove a source and its install entries; `deleteCheckout` also deletes the managed checkout. */
    removeSource(sourceId: string, deleteCheckout?: boolean): Promise<void>;
    /** Refresh one source checkout, or every source when sourceId is omitted. */
    refreshSource(sourceId?: string): Promise<void>;
    /** Install a suite from a source and enable it. */
    install(sourceId: string, suiteId: string): Promise<void>;
    /** Uninstall a suite while retaining the source checkout. */
    uninstall(sourceId: string, suiteId: string): Promise<void>;
    /** Enable or disable an installed suite. */
    setEnabled(sourceId: string, suiteId: string, enabled: boolean): Promise<void>;
    /** Enable or disable one runtime surface of an installed suite. */
    setSurface(sourceId: string, suiteId: string, surface: SuiteSurfaceKey, enabled: boolean): Promise<void>;
    /** Build the flat MCP service inventory for the status surface. */
    mcpStatus(installedOnly?: boolean): Promise<McpStatusPayload>;
    /** Validate and persist a user-owned MCP service with optional policy before reconciling its mount. */
    addMcpServer(name: string, server: unknown, policy?: unknown): Promise<void>;
    /**
     * Remove one user-owned MCP service, its override record, and its OAuth
     * grant. A server a suite declares is refused: that declaration is
     * source-owned, so disabling it is the supported operation.
     */
    removeMcpServer(suiteKey: string, serverKey: string): Promise<void>;
    /**
     * Read a service without credential literals, or an unsaved template when
     * `create` is true. The two transports have separate owners, so this facade
     * only routes the request to the module that owns the declaration.
     */
    serverConfig(kind: 'mcp' | 'lsp', id: string, create?: boolean): Promise<ServerConfigPayload>;
    /**
     * Validate a complete replacement before writing; plugin checkouts remain
     * untouched. The MCP half also carries the editing policy, which the LSP
     * document has no seat for.
     */
    saveServerConfig(kind: 'mcp' | 'lsp', id: string, config: unknown, policy?: unknown): Promise<void>;
    /** One suite's persisted MCP overrides, addressed by qualified suite id. */
    mcpOverrides(sourceId: string, suiteId: string): Promise<McpSuiteOverrides>;
    /** Set or clear one server's MCP override and remount it. */
    setMcpOverride(sourceId: string, suiteId: string, serverKey: string, override: McpServerOverride | null): Promise<void>;
    /**
     * Enable or disable one declared MCP server, addressed by the same
     * source-qualified suite id its status row carries. Disabling writes an
     * override rather than editing the suite's `mcp.json`, so a refresh cannot
     * clobber the user's choice.
     */
    setMcpServerEnabled(suiteKey: string, serverKey: string, enabled: boolean): Promise<void>;
    /**
     * Allow or deny one tool of a declared MCP server, addressed by the same
     * source-qualified suite id its status row carries. The denial lands in the
     * override record, so the suite's own `mcp.json` stays source-owned.
     */
    setMcpServerToolEnabled(suiteKey: string, serverKey: string, tool: string, enabled: boolean): Promise<void>;
    /** Re-run the MCP reconcile pass without changing any catalog state. */
    retryMounts(): Promise<void>;
    /** Rebuild one LSP mount (or every live one) without changing any catalog state. */
    restartLspServers(id?: string): Promise<void>;
    /** The persisted MCP backend choice without the host-client probe. */
    mcpBackend(): Promise<McpBackend>;
    /**
     * The active MCP mount backend plus a live probe of the host client, and
     * the download-region setting with its locale-resolved effective route.
     */
    mcpBackendInfo(): Promise<McpBackendInfo>;
    /**
     * Drop one MCP server's OAuth grant record so the next mount re-runs the
     * browser authorization.
     * @throws when the credentials service is not mounted.
     */
    reauthorizeMcpServer(serverName: string): Promise<void>;
    /** Whether the re-authorize action can run in this composition. */
    mcpReauthorizeAvailable(): boolean;
    /** MCP overrides for a supplied runtime selection, or the full market catalog when omitted. */
    allMcpOverrides(suites?: readonly Suite[]): Promise<Map<string, McpSuiteOverrides>>;
    /** The LSP status surface: declared servers merged with mount diagnostics. */
    lspStatus(installedOnly?: boolean): Promise<LspStatusPayload>;
    /** The user's direct LSP server table (normalized specs). */
    lspServers(): Promise<LspServerTable>;
    /** Create one direct LSP declaration without replacing other user servers. */
    addLspServer(name: string, config: unknown): Promise<void>;
    /** Validate and persist the user's direct LSP server table. */
    setLspServers(raw: unknown): Promise<LspServerTable>;
    /** Enable or disable one declared language server by row id. */
    setLspServerEnabled(id: string, enabled: boolean): Promise<void>;
    /**
     * Remove one profile's legacy LSP layer — the hand-written
     * `cordis.patch.yml` rows an older release told users to add, which now
     * register a seam this plugin owns.
     */
    migrateLegacyLspSeam(profile: string): Promise<LspLegacySeamMigration>;
}
export type { CatalogGitOptions, CatalogOptions };
export type { CatalogSnapshot };
export { codeloadTarballUrl };
