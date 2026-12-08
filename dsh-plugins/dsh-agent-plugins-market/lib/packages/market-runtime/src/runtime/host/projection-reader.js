/**
 * Owns this plugin's registration and answers one session's folded state.
 *
 * The injected callback re-runs whenever a required service changes, so the
 * reader guards it with its own disposal flag and owns the injected fiber: a
 * disposed reader never registers again, and an older effect cleanup never
 * clears a newer registration pointer.
 */
export class SessionProjectionReader {
    ctx;
    definition;
    label;
    attempt;
    handle;
    injection;
    disposed = false;
    /**
     * @param ctx - context whose fiber owns the registration.
     * @param definition - the unit to register.
     * @param label - the effect label the host reports for this registration.
     */
    constructor(ctx, definition, label) {
        this.ctx = ctx;
        this.definition = definition;
        this.label = label;
        this.injection = this.ctx.inject(['sessionProjections'], scoped => {
            if (this.disposed)
                return;
            scoped.effect(() => {
                if (this.disposed)
                    return () => { };
                // The registry declares two overloads — one for a unit with a client view,
                // one for a host-only unit — and this reader serves both kinds through one
                // path, so the argument is widened once here instead of duplicating the
                // registration for the two shapes. The call stays on the service object:
                // its method needs the registry as the receiver.
                const registry = scoped.sessionProjections;
                const registration = registry.register(this.definition);
                const attempt = { registration, cancelled: false, handle: undefined, release: undefined };
                this.attempt = attempt;
                void registration.then(handle => {
                    attempt.handle = handle;
                    if (this.disposed || attempt.cancelled || this.attempt !== attempt) {
                        // The attempt was given up before its handle arrived: release the
                        // handle instead of keeping a registration nobody owns.
                        attempt.handle = undefined;
                        void handle.dispose();
                        return;
                    }
                    this.handle = handle;
                }, () => {
                    // A registration that fails leaves the reader on its fallback.
                });
                return () => {
                    // Identity guard: a cleanup for an older registration must not clear a newer one.
                    attempt.cancelled = true;
                    if (this.attempt === attempt)
                        this.attempt = undefined;
                    const handle = attempt.handle;
                    attempt.handle = undefined;
                    if (handle) {
                        if (this.handle === handle)
                            this.handle = undefined;
                        attempt.release = handle.dispose();
                    }
                };
            }, this.label);
        });
    }
    /**
     * Settles once the current registration attempt has run; production reads do not await it.
     * @returns the current attempt's settlement, or the injection's when no attempt has started.
     */
    get ready() {
        const attempt = this.attempt;
        if (!attempt)
            return Promise.resolve(this.injection);
        return attempt.registration.then(() => undefined, () => undefined);
    }
    /** True while this unit is registered in the live registry. */
    get registered() {
        return this.handle !== undefined;
    }
    /**
     * One session's folded state.
     * @param session - session to answer for.
     * @returns the host's state, or undefined while no handle has landed.
     */
    stateOf(session) {
        return this.handle?.stateOf(session);
    }
    /**
     * Unregister the unit and release the injected fiber, so a registry that
     * arrives or cycles later cannot register this reader again.
     * @returns after the unit is released and the injected fiber has unloaded.
     */
    async dispose() {
        this.disposed = true;
        const attempt = this.attempt;
        this.attempt = undefined;
        if (attempt) {
            attempt.cancelled = true;
            const handle = attempt.handle;
            attempt.handle = undefined;
            if (handle) {
                if (this.handle === handle)
                    this.handle = undefined;
                attempt.release = handle.dispose();
            }
        }
        this.handle = undefined;
        const injection = this.injection;
        this.injection = undefined;
        await injection?.dispose();
        await attempt?.release;
    }
}
