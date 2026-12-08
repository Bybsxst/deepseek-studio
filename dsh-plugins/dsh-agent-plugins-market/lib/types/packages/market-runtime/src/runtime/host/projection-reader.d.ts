/**
 * One session-projection registration owned by this plugin.
 *
 * A projection unit is a pure fold the host drives; this reader owns the part
 * that is not pure — when the unit is registered, which handle is current, and
 * releasing it. Two units (progress and the committed selection) share the same
 * lifecycle, so the awkward parts live here once: the injected fiber re-runs
 * whenever a required service changes, the host hands the handle over
 * asynchronously, and a handle that lands after its effect was cleaned up is
 * released instead of kept.
 *
 * @module runtime/host/projection-reader
 */
import type { Context } from '@deepseek-ai/cordis';
import type { Session } from '@deepseek-ai/dsh-session';
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection';
/**
 * Owns this plugin's registration and answers one session's folded state.
 *
 * The injected callback re-runs whenever a required service changes, so the
 * reader guards it with its own disposal flag and owns the injected fiber: a
 * disposed reader never registers again, and an older effect cleanup never
 * clears a newer registration pointer.
 */
export declare class SessionProjectionReader<K extends string, S> {
    private readonly ctx;
    private readonly definition;
    private readonly label;
    private attempt;
    private handle;
    private injection;
    private disposed;
    /**
     * @param ctx - context whose fiber owns the registration.
     * @param definition - the unit to register.
     * @param label - the effect label the host reports for this registration.
     */
    constructor(ctx: Context, definition: ProjectionDefinition<K, S>, label: string);
    /**
     * Settles once the current registration attempt has run; production reads do not await it.
     * @returns the current attempt's settlement, or the injection's when no attempt has started.
     */
    get ready(): PromiseLike<unknown>;
    /** True while this unit is registered in the live registry. */
    get registered(): boolean;
    /**
     * One session's folded state.
     * @param session - session to answer for.
     * @returns the host's state, or undefined while no handle has landed.
     */
    stateOf(session: Session): S | undefined;
    /**
     * Unregister the unit and release the injected fiber, so a registry that
     * arrives or cycles later cannot register this reader again.
     * @returns after the unit is released and the injected fiber has unloaded.
     */
    dispose(): Promise<void>;
}
