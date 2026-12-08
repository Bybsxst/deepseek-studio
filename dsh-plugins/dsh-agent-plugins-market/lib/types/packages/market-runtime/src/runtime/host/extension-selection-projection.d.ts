/**
 * The session's committed extension selection, folded by the host for the client.
 *
 * The composer chip used to ask a route for this label, which meant a request and
 * a state word: loading while it ran, "not ready" while the session had no Agent.
 * The host's own composer controls never do that — their values ride session
 * projections, seeded by the history snapshot and advanced by projection frames,
 * so the control has its answer before any request is made. This unit gives the
 * preset chip the same answer: the last committed binding in the log.
 *
 * It is display-only. Writes still address the live Agent and go through the
 * window route's compare-and-swap revision; this unit never authorizes anything.
 *
 * @module runtime/host/extension-selection-projection
 */
import { z } from 'zod';
/** The projection key this plugin owns, and the key the client seat reads. */
export declare const EXTENSION_SELECTION_KEY = "marketExtensionSelection";
/** What the chip renders: the committed selection, never a request and never a status. */
export interface ExtensionSelectionView {
    readonly presetId: string | null;
    readonly presetName: string | null;
    readonly modified: boolean;
}
declare module '@deepseek-ai/dsh-session-projection/types' {
    interface SessionProjectionStateMap {
        marketExtensionSelection: ExtensionSelectionView;
    }
    interface SessionProjectionMap {
        marketExtensionSelection: ExtensionSelectionView;
    }
}
/**
 * The host fold this plugin registers.
 *
 * Only a committed binding is effective, so a pending request never moves the
 * chip; the session's own state machine makes the same distinction. A fork folds
 * its inherited prefix, which is how a child shows the parent's selection.
 */
export declare const extensionSelectionProjection: {
    key: "marketExtensionSelection";
    stateVersion: number;
    stateSchema: z.ZodObject<{
        presetId: z.ZodNullable<z.ZodString>;
        presetName: z.ZodNullable<z.ZodString>;
        modified: z.ZodBoolean;
    }, z.core.$strict>;
    init: () => ExtensionSelectionView;
    apply: (state: NoInfer<ExtensionSelectionView>, event: import("@deepseek-ai/dsh-session").SessionEvent) => ExtensionSelectionView;
    wire: {
        viewSchema: z.ZodObject<{
            presetId: z.ZodNullable<z.ZodString>;
            presetName: z.ZodNullable<z.ZodString>;
            modified: z.ZodBoolean;
        }, z.core.$strict>;
        view: (state: NoInfer<ExtensionSelectionView>) => ExtensionSelectionView;
        summary: true;
    };
};
