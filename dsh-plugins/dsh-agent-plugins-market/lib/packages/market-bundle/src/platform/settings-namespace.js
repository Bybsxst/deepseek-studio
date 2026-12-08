import { resolveMarketSettings } from '../../../market-contracts/src/contracts/settings.js';
import { FEEDBACK_TOOL_NAME, mountFeedbackTool } from './feedback-tool.js';
export class MarketSettingsNamespace {
    ctx;
    dataRoot;
    locale;
    host;
    refs;
    watchers = [];
    feedbackDisposer;
    /**
     * The feedback tool's last reported mount state. A settings change that does
     * not move it (region, backend, project layouts) must not re-log the same
     * line, and every other state is exactly one line: mounted, skipped by the
     * switch, or skipped because the host has no tools registry to register on.
     */
    feedbackMountState;
    constructor(ctx, refs, dataRoot, locale, host) {
        this.ctx = ctx;
        this.dataRoot = dataRoot;
        this.locale = locale;
        this.host = host;
        // A caller may hand in a partial ref set (a test, or a config written
        // before this field existed); an absent switch reads as its default.
        this.refs = {
            ...refs,
            translationEnabled: refs.translationEnabled ?? { get: () => undefined },
            agentPresetsEnabled: refs.agentPresetsEnabled ?? { get: () => undefined }
        };
    }
    /** Subscribe the runtime reactions to live settings updates. */
    mount() {
        this.syncProjectLayouts();
        this.syncAutoUpdateSources();
        this.syncFeedbackTool();
        let previousBackend = this.settings().mcpEnhanced;
        let previousTranslation = this.settings().translationEnabled;
        const watcher = this.ctx.on('loader/volatile-update', () => {
            const backend = this.settings().mcpEnhanced;
            if (backend !== previousBackend) {
                previousBackend = backend;
                this.host.refreshMcpMounts();
            }
            previousTranslation = this.syncTranslationProviders(previousTranslation);
            this.syncProjectLayouts();
            this.syncAutoUpdateSources();
            this.syncFeedbackTool();
        });
        this.watchers.push(watcher);
    }
    /** Release every watcher and unmount the feedback tool. */
    dispose() {
        for (const release of this.watchers.splice(0))
            release();
        this.feedbackDisposer?.();
        this.feedbackDisposer = undefined;
    }
    /**
     * The resolved settings, from the volatile references the host updates in
     * place. A field whose reference has no value yet takes the contract default.
     */
    settings() {
        return resolveMarketSettings({
            mcpEnhanced: this.refs.mcpEnhanced.get(),
            scanProjectLayouts: this.refs.scanProjectLayouts.get(),
            downloadRegion: this.refs.downloadRegion.get(),
            feedbackEnabled: this.refs.feedbackEnabled.get(),
            autoUpdateSources: this.refs.autoUpdateSources.get(),
            translationEnabled: this.refs.translationEnabled.get(),
            agentPresetsEnabled: this.refs.agentPresetsEnabled.get()
        });
    }
    /** The persisted MCP backend choice; the built-in client until the host applies a value. */
    async backend() {
        return this.settings().mcpEnhanced ? 'builtin' : 'host';
    }
    /** The persisted download-region setting. */
    async downloadRegion() {
        return this.settings().downloadRegion;
    }
    /**
     * Read the live translation switch: the stored preference while the user has
     * one, the plugin default (on) otherwise.
     */
    translationEnabled() {
        return this.settings().translationEnabled;
    }
    /**
     * Notify the translation owner on either effective preference edge. Unrelated
     * writes do not reset failures or disturb cached results.
     * @param previous - whether translation was on at the last look.
     * @returns whether it is on now, for the next comparison.
     */
    syncTranslationProviders(previous) {
        const enabled = this.settings().translationEnabled;
        if (enabled !== previous) {
            try {
                this.host.syncTranslationEnabled();
            }
            catch (error) {
                this.ctx.logger?.error?.(`[dsh-agent-plugins-market] translation state synchronization failed: ${String(error)}`);
            }
        }
        return enabled;
    }
    /** Apply the background source-update switch. */
    syncAutoUpdateSources() {
        try {
            this.host.setAutoUpdateSources(this.settings().autoUpdateSources);
        }
        catch (error) {
            this.ctx.logger?.error?.(`[dsh-agent-plugins-market] background source update switch failed: ${String(error)}`);
        }
    }
    syncProjectLayouts() {
        void this.host.setScanProjectLayouts(this.settings().scanProjectLayouts).catch(error => {
            this.ctx.logger?.error?.(`[dsh-agent-plugins-market] project layout reconciliation failed: ${String(error)}`);
        });
    }
    syncFeedbackTool() {
        try {
            const wanted = this.settings().feedbackEnabled;
            if (!wanted) {
                if (this.feedbackDisposer !== undefined) {
                    this.feedbackDisposer();
                    this.feedbackDisposer = undefined;
                }
            }
            else if (this.feedbackDisposer === undefined) {
                this.feedbackDisposer =
                    mountFeedbackTool(this.ctx, this.dataRoot, (key, params) => this.locale.t(key, params), () => (this.host.diagnostics === undefined ? Promise.resolve(undefined) : this.host.diagnostics())) ?? undefined;
            }
            const state = !wanted ? 'off' : this.feedbackDisposer === undefined ? 'unavailable' : 'mounted';
            if (state === this.feedbackMountState)
                return;
            this.feedbackMountState = state;
            if (state === 'mounted') {
                this.ctx.logger?.info?.(`[dsh-agent-plugins-market] ${FEEDBACK_TOOL_NAME} mounted on the host tools registry`);
            }
            else if (state === 'off') {
                this.ctx.logger?.info?.(`[dsh-agent-plugins-market] ${FEEDBACK_TOOL_NAME} not mounted: feedbackEnabled is off`);
            }
            else {
                this.ctx.logger?.warn?.(`[dsh-agent-plugins-market] ${FEEDBACK_TOOL_NAME} not mounted: the host exposes no tools registry`);
            }
        }
        catch (error) {
            this.ctx.logger?.error?.(`[dsh-agent-plugins-market] feedback tool mount failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
        }
    }
}
