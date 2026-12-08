/** The code used when a failure carries none of its own. */
export declare const ROUTE_FAILURE_CODE = "request-failed";
/** The minimum a logger must offer to receive a route failure's detail. */
export interface RouteLogger {
    warn(message: string): void;
}
/** The parts of one failure that cross the boundary, plus the part that stays. */
export interface RouteFailure {
    /** Stable machine-readable discriminant; the browser branches on this, not on the text. */
    code: string;
    /** What the browser may read: never a filesystem path. */
    message: string;
    /** Per-field reasons an editor places beside its inputs, when the failure carried them. */
    fields?: unknown;
    /** The unredacted text, for the log only. */
    detail: string;
}
/**
 * Split one thrown value into what the browser may see and what the log keeps.
 *
 * @param error - whatever a route handler threw.
 * @returns the code, the browser-safe message, any fields, and the full detail.
 */
export declare function describeRouteError(error: unknown): RouteFailure;
/** The JSON body one failed route answers with. */
export interface RouteFailurePayload {
    ok: false;
    code: string;
    error: string;
    fields?: unknown;
}
/**
 * Build the response body for one failure and log the detail behind it.
 *
 * One call does both, so a route cannot log without answering or answer
 * without logging.
 *
 * @param error - whatever the route handler threw.
 * @param scope - the route the failure came from, for the log line.
 * @param logger - the host logger, when the profile wired one.
 * @returns the body to send.
 */
export declare function routeFailurePayload(error: unknown, scope: string, logger: RouteLogger | undefined): RouteFailurePayload;
/**
 * Send one failure to the log, where the operator can read the whole thing.
 *
 * The detail keeps its paths on purpose: that is the operator's fact. URLs are
 * redacted because a log line is not a place for a credential-bearing query.
 *
 * @param logger - the host logger, when the profile wired one.
 * @param scope - the route or surface the failure came from.
 * @param detail - the unredacted failure text.
 */
export declare function logRouteFailure(logger: RouteLogger | undefined, scope: string, detail: string): void;
