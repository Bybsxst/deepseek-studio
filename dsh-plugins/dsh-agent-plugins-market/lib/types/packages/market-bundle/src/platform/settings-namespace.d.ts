/**
 * The market settings the host carries in this plugin's own config: the loader
 * projects the entry's `Config` schema into the `dsh-agent-plugins-market`
 * settings namespace, so the Plugins panel's configuration page reads and
 * writes these seven fields, and the host updates the volatile references in
 * place on every change (emitting `loader/volatile-update`).
 *
 * Every consumer reads through {@link MarketSettingsNamespace.settings} so
 * "the field is absent" has exactly one answer —
 * {@link resolveMarketSettings} — instead of each caller inventing its own
 * fallback for the window before the host applies its first value.
 *
 * @module runtime/settings-namespace
 */
import type { Context } from '@deepseek-ai/cordis';
import { type DownloadRegionSetting } from '../../../market-contracts/src/contracts/settings.js';
import type { DiagnosticSnapshot } from './diagnostics.js';
import type { HostTranslate } from '../../../market-runtime/src/index.js';
import type { McpBackend } from '../../../market-contracts/src/contracts/mcp.js';
/** The seven volatile references the entry's config carries for this namespace. */
export interface MarketSettingRefs {
    mcpEnhanced: {
        get(): boolean | undefined;
    };
    scanProjectLayouts: {
        get(): boolean | undefined;
    };
    downloadRegion: {
        get(): DownloadRegionSetting | undefined;
    };
    feedbackEnabled: {
        get(): boolean | undefined;
    };
    autoUpdateSources: {
        get(): boolean | undefined;
    };
    translationEnabled: {
        get(): boolean | undefined;
    };
    agentPresetsEnabled: {
        get(): boolean | undefined;
    };
}
/** Runtime reactions the namespace drives. */
export interface SettingsNamespaceHost {
    /** Apply the project-layout discovery switch; rejection is logged and contained. */
    setScanProjectLayouts(enabled: boolean): Promise<void>;
    /** Remount every MCP server after the backend switch flips. */
    refreshMcpMounts(): void;
    /** Arm or disarm the background source updater. */
    setAutoUpdateSources(enabled: boolean): void;
    /** Stop queued work on disable; restore failed work eligibility on enable, without clearing cached results. */
    syncTranslationEnabled(): void;
    /** Read the deployment snapshot an experience report carries. */
    diagnostics?(): Promise<DiagnosticSnapshot | undefined>;
}
export declare class MarketSettingsNamespace {
    private readonly ctx;
    private readonly dataRoot;
    private readonly locale;
    private readonly host;
    private readonly refs;
    private readonly watchers;
    private feedbackDisposer;
    /**
     * The feedback tool's last reported mount state. A settings change that does
     * not move it (region, backend, project layouts) must not re-log the same
     * line, and every other state is exactly one line: mounted, skipped by the
     * switch, or skipped because the host has no tools registry to register on.
     */
    private feedbackMountState;
    constructor(ctx: Context, refs: MarketSettingRefs, dataRoot: string, locale: {
        t: HostTranslate;
    }, host: SettingsNamespaceHost);
    /** Subscribe the runtime reactions to live settings updates. */
    mount(): void;
    /** Release every watcher and unmount the feedback tool. */
    dispose(): void;
    /**
     * The resolved settings, from the volatile references the host updates in
     * place. A field whose reference has no value yet takes the contract default.
     */
    private settings;
    /** The persisted MCP backend choice; the built-in client until the host applies a value. */
    backend(): Promise<McpBackend>;
    /** The persisted download-region setting. */
    downloadRegion(): Promise<DownloadRegionSetting>;
    /**
     * Read the live translation switch: the stored preference while the user has
     * one, the plugin default (on) otherwise.
     */
    translationEnabled(): boolean;
    /**
     * Notify the translation owner on either effective preference edge. Unrelated
     * writes do not reset failures or disturb cached results.
     * @param previous - whether translation was on at the last look.
     * @returns whether it is on now, for the next comparison.
     */
    private syncTranslationProviders;
    /** Apply the background source-update switch. */
    private syncAutoUpdateSources;
    private syncProjectLayouts;
    private syncFeedbackTool;
}
