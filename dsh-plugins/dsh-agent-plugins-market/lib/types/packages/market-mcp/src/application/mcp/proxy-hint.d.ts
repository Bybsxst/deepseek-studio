/**
 * Whether a failed mount most likely died at a proxy that cannot reach the target.
 *
 * A machine can be fully online and still fail every intranet service: the HTTPS
 * proxy accepts the CONNECT, the tunnel never reaches a LAN address, and the client
 * reports a timeout or a handshake failure that looks like the service's fault. The
 * evidence is local and readable — a proxy variable is set, and the host is not
 * listed in NO_PROXY — so the panel can say it instead of leaving the reader to
 * discover it with curl.
 *
 * @module application/mcp/proxy-hint
 */
/** A proxy that is set for this process, and the host it would have to reach. */
export interface ProxyMismatch {
    /** The proxy URL, as the environment spells it. */
    proxy: string;
    /** The host the failed endpoint names. */
    host: string;
}
/**
 * Decide whether a failure is explained by the proxy configuration.
 *
 * @param endpoint - the URL the row tried to reach, when it has one.
 * @param failureCode - the classified failure, if the row has one.
 * @param env - the environment the mounts run in.
 * @returns the proxy and host when the configuration explains the failure.
 */
export declare function proxyMismatchFor(endpoint: string | undefined, failure: {
    code?: string;
    reason?: string;
    causes?: readonly string[];
}, env: Record<string, string | undefined>): ProxyMismatch | undefined;
