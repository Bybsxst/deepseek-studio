import z from '@deepseek-ai/schemastery';
/**
 * Schema of the market settings namespace: the switches this plugin's config
 * card serves, with the defaults declared to the host. The values themselves
 * belong to {@link MARKET_SETTINGS_DEFAULTS}; this schema states them, it does
 * not own them.
 *
 * `translationEnabled` deliberately declares no default. A declared default
 * would be materialized into the live config reference, where "the user never
 * set this" and "the user turned it off" would both read the same boolean, and
 * the card could no longer tell the two states apart. With the field absent,
 * the reference answers `undefined` until the user writes it, and
 * {@link resolveMarketSettings} answers the plugin default for that case.
 */
export declare const MarketSettingsFields: {
    readonly mcpEnhanced: z<boolean, boolean, "defined">;
    readonly scanProjectLayouts: z<boolean, boolean, "defined">;
    readonly downloadRegion: z<"auto" | "global" | "china", "auto" | "global" | "china", "defined">;
    readonly feedbackEnabled: z<boolean, boolean, "defined">;
    readonly autoUpdateSources: z<boolean, boolean, "defined">;
    readonly translationEnabled: z<boolean, boolean, "plain">;
    readonly agentPresetsEnabled: z<boolean, boolean, "defined">;
};
export declare const MarketSettingsSchema: z<Schemastery.ObjectS<NoInfer<{
    readonly mcpEnhanced: z<boolean, boolean, "defined">;
    readonly scanProjectLayouts: z<boolean, boolean, "defined">;
    readonly downloadRegion: z<"auto" | "global" | "china", "auto" | "global" | "china", "defined">;
    readonly feedbackEnabled: z<boolean, boolean, "defined">;
    readonly autoUpdateSources: z<boolean, boolean, "defined">;
    readonly translationEnabled: z<boolean, boolean, "plain">;
    readonly agentPresetsEnabled: z<boolean, boolean, "defined">;
}>>, Schemastery.ObjectT<NoInfer<{
    readonly mcpEnhanced: z<boolean, boolean, "defined">;
    readonly scanProjectLayouts: z<boolean, boolean, "defined">;
    readonly downloadRegion: z<"auto" | "global" | "china", "auto" | "global" | "china", "defined">;
    readonly feedbackEnabled: z<boolean, boolean, "defined">;
    readonly autoUpdateSources: z<boolean, boolean, "defined">;
    readonly translationEnabled: z<boolean, boolean, "plain">;
    readonly agentPresetsEnabled: z<boolean, boolean, "defined">;
}>>, "plain">;
