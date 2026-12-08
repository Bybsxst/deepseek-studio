/**
 * Tolerant reads of optional services off a cordis context.
 * @module runtime/core/context
 */
/**
 * Read one optional service off a cordis context, tolerating every access
 * style the host shows.
 *
 * Cordis strict mode throws instead of returning `undefined` for an
 * unregistered service, and contexts vary in which access style they expose —
 * some the bare property, some only a `get()` accessor — so each read is
 * guarded and absence always comes back as `undefined`, never a throw.
 */
export declare function optionalService(ctx: unknown, name: string): unknown;
