import { type Context, type Volatile } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import type { DownloadRegionSetting } from '../../market-contracts/src/contracts/settings.js';
import type { SourceRef } from '../../market-contracts/src/model/types.js';
export declare const name = "dsh-agent-plugins-market";
export declare const inject: string[];
/** Host configuration. */
/** Host configuration; the five market settings arrive as volatile references the host updates in place. */
export interface Config {
    /** User-dimension suite root; defaults to `~/.dsh/agent-plugins` (`$DSH_HOME/agent-plugins`). */
    userRoot?: string;
    /** Legacy mutable data root to migrate; writes always use the canonical root/data. */
    dataRoot?: string;
    /** Initial repository sources, merged into the persisted state on first load. */
    sources?: SourceRef[];
    /**
     * Git/archive acquisition tuning: `proxy` (http/https proxy URL),
     * `insteadOf` URL-prefix rewrites (mirror acceleration), `timeoutMs` per
     * git invocation, `cloneRetry` (default true), `fallbackTarball` (retry a
     * failed GitHub clone as a codeload tarball download; default false), and
     * `allowHttpArchives` (permit plain-http archive URLs; default false).
     */
    git?: {
        proxy?: string;
        insteadOf?: Record<string, string>;
        timeoutMs?: number;
        cloneRetry?: boolean;
        fallbackTarball?: boolean;
        allowHttpArchives?: boolean;
    };
    /**
     * How long a switch request waits for the mount pass it scheduled, in
     * milliseconds. Defaults to `SWITCH_SETTLE_MS`. `0` answers as soon as the
     * choice is stored and never waits for a mount, which trades the post-switch
     * status read being immediately accurate for never waiting on a slow server.
     */
    switchSettleMs?: number;
    /**
     * How often one session's extension inventory is re-read after a failed or
     * postponed catalog read, in milliseconds. `baseMs` is the first delay and
     * `maxMs` is the ceiling the doubling delay settles at. The retry never stops
     * while the session is denied, because a schedule that gave up would turn a
     * transient failure into a permanent denial. Defaults: 200 and 60000.
     */
    inventoryRetry?: {
        baseMs?: number;
        maxMs?: number;
    };
    /** MCP mount backend switch; updated live through the host settings service. */
    mcpEnhanced: Volatile<boolean | undefined>;
    /** Project-layout discovery switch; updated live through the host settings service. */
    scanProjectLayouts: Volatile<boolean | undefined>;
    /** Download region choice; updated live through the host settings service. */
    downloadRegion: Volatile<DownloadRegionSetting | undefined>;
    /** Experience-feedback tool switch; updated live through the host settings service. */
    feedbackEnabled: Volatile<boolean | undefined>;
    /** Background source-update switch; updated live through the host settings service. */
    autoUpdateSources: Volatile<boolean | undefined>;
    /** UI translation switch; updated live through the host settings service. */
    translationEnabled: Volatile<boolean | undefined>;
    /** Agent preset manager switch; updated live through the host settings service. */
    agentPresetsEnabled: Volatile<boolean | undefined>;
}
/**
 * Schemastery projection the host loader reads: the seven volatile fields become
 * the `dsh-agent-plugins-market` settings namespace (the Plugins panel's
 * configuration page reads it), while the startup fields stay plain.
 */
export declare const Config: z<Schemastery.ObjectS<NoInfer<{
    userRoot: z<string | undefined, string | undefined, "plain">;
    dataRoot: z<string | undefined, string | undefined, "plain">;
    sources: z<any, any, "plain">;
    git: z<Schemastery.ObjectS<NoInfer<{
        proxy: z<string, string, "plain">;
        insteadOf: z<import("@deepseek-ai/cosmokit").Dict<string, any>, import("@deepseek-ai/cosmokit").Dict<string, any>, "plain">;
        timeoutMs: z<number, number, "plain">;
        cloneRetry: z<boolean, boolean, "plain">;
        fallbackTarball: z<boolean, boolean, "plain">;
        allowHttpArchives: z<boolean, boolean, "plain">;
    }>>, Schemastery.ObjectT<NoInfer<{
        proxy: z<string, string, "plain">;
        insteadOf: z<import("@deepseek-ai/cosmokit").Dict<string, any>, import("@deepseek-ai/cosmokit").Dict<string, any>, "plain">;
        timeoutMs: z<number, number, "plain">;
        cloneRetry: z<boolean, boolean, "plain">;
        fallbackTarball: z<boolean, boolean, "plain">;
        allowHttpArchives: z<boolean, boolean, "plain">;
    }>>, "plain">;
    switchSettleMs: z<number | undefined, number | undefined, "plain">;
    inventoryRetry: z<({
        baseMs?: number | null | undefined;
        maxMs?: number | null | undefined;
    } & import("@deepseek-ai/cosmokit").Dict) | undefined, Schemastery.ObjectT<NoInfer<{
        baseMs: z<number | undefined, number | undefined, "plain">;
        maxMs: z<number | undefined, number | undefined, "plain">;
    }>> | undefined, "plain">;
    mcpEnhanced: z<boolean, boolean, "volatile-defined">;
    scanProjectLayouts: z<boolean, boolean, "volatile-defined">;
    downloadRegion: z<"auto" | "global" | "china", "auto" | "global" | "china", "volatile-defined">;
    feedbackEnabled: z<boolean, boolean, "volatile-defined">;
    autoUpdateSources: z<boolean, boolean, "volatile-defined">;
    translationEnabled: z<boolean, boolean, "volatile">;
    agentPresetsEnabled: z<boolean, boolean, "volatile-defined">;
}>>, Schemastery.ObjectT<NoInfer<{
    userRoot: z<string | undefined, string | undefined, "plain">;
    dataRoot: z<string | undefined, string | undefined, "plain">;
    sources: z<any, any, "plain">;
    git: z<Schemastery.ObjectS<NoInfer<{
        proxy: z<string, string, "plain">;
        insteadOf: z<import("@deepseek-ai/cosmokit").Dict<string, any>, import("@deepseek-ai/cosmokit").Dict<string, any>, "plain">;
        timeoutMs: z<number, number, "plain">;
        cloneRetry: z<boolean, boolean, "plain">;
        fallbackTarball: z<boolean, boolean, "plain">;
        allowHttpArchives: z<boolean, boolean, "plain">;
    }>>, Schemastery.ObjectT<NoInfer<{
        proxy: z<string, string, "plain">;
        insteadOf: z<import("@deepseek-ai/cosmokit").Dict<string, any>, import("@deepseek-ai/cosmokit").Dict<string, any>, "plain">;
        timeoutMs: z<number, number, "plain">;
        cloneRetry: z<boolean, boolean, "plain">;
        fallbackTarball: z<boolean, boolean, "plain">;
        allowHttpArchives: z<boolean, boolean, "plain">;
    }>>, "plain">;
    switchSettleMs: z<number | undefined, number | undefined, "plain">;
    inventoryRetry: z<({
        baseMs?: number | null | undefined;
        maxMs?: number | null | undefined;
    } & import("@deepseek-ai/cosmokit").Dict) | undefined, Schemastery.ObjectT<NoInfer<{
        baseMs: z<number | undefined, number | undefined, "plain">;
        maxMs: z<number | undefined, number | undefined, "plain">;
    }>> | undefined, "plain">;
    mcpEnhanced: z<boolean, boolean, "volatile-defined">;
    scanProjectLayouts: z<boolean, boolean, "volatile-defined">;
    downloadRegion: z<"auto" | "global" | "china", "auto" | "global" | "china", "volatile-defined">;
    feedbackEnabled: z<boolean, boolean, "volatile-defined">;
    autoUpdateSources: z<boolean, boolean, "volatile-defined">;
    translationEnabled: z<boolean, boolean, "volatile">;
    agentPresetsEnabled: z<boolean, boolean, "volatile-defined">;
}>>, "plain">;
export declare function apply(ctx: Context, config?: Config): Promise<void>;
