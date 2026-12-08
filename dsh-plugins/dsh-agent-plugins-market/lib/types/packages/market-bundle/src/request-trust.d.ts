/**
 * The one request-trust fence for every mutating route this plugin serves.
 *
 * A browser cannot read a cross-origin response, so a page on another site cannot
 * use our JSON API directly. DNS rebinding defeats that: the attacker's page is
 * served from a hostname that later resolves to 127.0.0.1, so the request is
 * same-origin for the browser and carries the attacker's hostname in `Host` and
 * `Origin` alike. Comparing the two is therefore not a fence: both are
 * attacker-chosen.
 *
 * The host applies this same rule to its own `/api` bridge, at
 * `packages/client/connection/src/api-request-trust.ts:121`. Three checks, in order:
 *
 * 1. `Host` must name this machine: a loopback hostname (`localhost`, `[::1]`, or
 *    any 127/8 address — the harness's own classifier, mirrored below), an entry
 *    of the host connection service's `trustedHosts` (an exact `host:port`, or a
 *    port-less `host` on any port), or the listener's bind address. A reverse proxy keeps
 *    the public `Host`, so a deployment that declared its name to the host must
 *    not be refused by a plugin mounted inside that same host, while a name it
 *    never declared is still refused (the #156 rebinding defense).
 * 2. `sec-fetch-site: cross-site` is refused outright. Modern browsers label
 *    the initiator on every fetch, and a cross-site marker is decisive.
 * 3. When `Origin` is present it must equal `Host`. An absent `Origin` is
 *    allowed because the `Host` fence already bound the request, and a
 *    non-browser client sends no `Origin`.
 *
 * The trusted entries and the bind address arrive through
 * {@link requestTrustAuthoritiesOf}, read from the host services per request.
 * Without a connection service — an older harness, a hand-built test context —
 * the accepted set degrades to loopback only, which is everything this fence
 * used to accept.
 *
 * A sandboxed iframe or a `file:` page sends the literal `null`, which is an
 * opaque origin from somewhere else, so it is refused rather than parsed.
 * @module request-trust
 */
import type { IncomingMessage } from 'node:http';
/** The authorities a host deployment declares beyond loopback. */
export interface RequestTrustAuthorities {
    /** Entries of the host connection service's `trustedHosts`: exact `host:port`, or port-less `host` on any port. */
    trustedHosts: readonly string[];
    /** The listener's own bind address; matched by hostname on any port. */
    bindHost?: string;
    /** The listener scheme, used to normalize default ports; HTTP when unknown. */
    protocol?: string;
}
/**
 * Read the host's declared authorities out of the context a route mount already holds.
 *
 * The connection service keeps `trustedHosts` TypeScript-private and the web server
 * service carries the bind address, so both ride structural reads: there is no host
 * package dependency to import types from, mirroring the local `WebHost` precedent.
 * The services resolve at call time because they can provision after this plugin's
 * apply, and a context without them yields undefined, which the fence reads as
 * loopback-only.
 * @param host - the host context a route mount received, verbatim.
 * @returns the declared authorities, or undefined when the host declares none.
 */
export declare function requestTrustAuthoritiesOf(host: unknown): RequestTrustAuthorities | undefined;
/**
 * Decide whether one request may run a mutating route.
 *
 * @param request - the incoming request; its headers are the only evidence of who sent it.
 * @param authorities - the host's declared authorities beyond loopback; undefined means loopback-only.
 * @returns true only when the request provably came from a source the deployment serves.
 */
export declare function isTrustedMutation(request: IncomingMessage, authorities?: RequestTrustAuthorities): boolean;
