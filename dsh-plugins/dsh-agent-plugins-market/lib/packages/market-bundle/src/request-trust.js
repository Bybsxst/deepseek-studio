/**
 * Whether a WHATWG hostname names the local loopback authority.
 *
 * A byte-for-byte mirror of the harness classifier `isLoopbackHostname`
 * (`packages/client/connection/src/loopback-hostname.ts:12`): localhost, the
 * bracketed IPv6 loopback, or any IPv4 address in 127/8. Keeping the two fences
 * on one classifier is the same alignment as the trusted entries below — the
 * host accepts `127.0.0.2`, so a plugin inside that host may not refuse it —
 * and `0.0.0.0` is not loopback here either: a listener bound to it admits that
 * Host through the bind-address path, exactly like the host fence.
 * @param hostname - the parsed request hostname (IPv6 literals retain brackets).
 */
function isLoopbackHostname(hostname) {
    if (hostname === 'localhost' || hostname === '[::1]')
        return true;
    const parts = hostname.split('.');
    return parts.length === 4 && parts[0] === '127' && parts.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255);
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
export function requestTrustAuthoritiesOf(host) {
    const get = host?.get;
    if (get === undefined)
        return undefined;
    const connection = get.call(host, 'connection');
    const webServer = get.call(host, 'webServer');
    const trustedHosts = Array.isArray(connection?.trustedHosts) ? connection.trustedHosts : [];
    const bindHost = typeof webServer?.host === 'string' && webServer.host !== '' ? webServer.host : undefined;
    if (trustedHosts.length === 0 && bindHost === undefined)
        return undefined;
    return {
        trustedHosts,
        ...(bindHost === undefined ? {} : { bindHost }),
        ...(webServer?.protocol === undefined ? {} : { protocol: webServer.protocol })
    };
}
/**
 * Decide whether one request may run a mutating route.
 *
 * @param request - the incoming request; its headers are the only evidence of who sent it.
 * @param authorities - the host's declared authorities beyond loopback; undefined means loopback-only.
 * @returns true only when the request provably came from a source the deployment serves.
 */
export function isTrustedMutation(request, authorities) {
    const host = request.headers['host'];
    if (host === undefined)
        return false;
    // Host parses under the listener's scheme, like the host fence: that is what makes an
    // explicit default-port entry exact instead of a wildcard.
    const protocol = authorities?.protocol === 'https:' ? 'https:' : 'http:';
    const hostUrl = parseAuthority(host, protocol);
    if (hostUrl === undefined)
        return false;
    // Loopback per the harness classifier. A non-loopback Host passes only when the host
    // deployment declared it: a `trustedHosts` entry or the listener's own bind address.
    // Everything else is still refused, so a rebound page's attacker domain gains nothing here.
    if (!isLoopbackHostname(hostUrl.hostname) && !isTrustedAuthority(hostUrl, authorities?.trustedHosts ?? [], protocol) && !isBindAddressAuthority(hostUrl, authorities?.bindHost))
        return false;
    if (request.headers['sec-fetch-site'] === 'cross-site')
        return false;
    const origin = request.headers['origin'];
    if (origin === undefined)
        return true;
    if (origin === 'null')
        return false;
    // The Origin comparison keeps its own parse under plain HTTP: it weighs the browser's two
    // headers against each other, not the configured authorities, and is unchanged by the
    // accepted set above.
    const from = parseAuthority(stripScheme(origin));
    const authority = parseAuthority(host);
    return from !== undefined && authority !== undefined && from.hostname === authority.hostname && from.port === authority.port;
}
/**
 * Parse an authority the way `URL` does.
 *
 * `new URL()` needs a scheme, and a `Host` header has none, so the parse goes through a
 * fixed special scheme and only the hostname and port are ever read.
 * @param authority - a `host` or `host:port` string.
 * @param scheme - the special scheme to parse under; its default port is the one stripped.
 * @returns the parsed URL, or undefined when the text is not an authority.
 */
function parseAuthority(authority, scheme = 'http:') {
    try {
        return new URL(`${scheme}//${authority}`);
    }
    catch (error) {
        // Unparsable authority text is a request we cannot reason about, which is not
        // the same as a trusted one.
        if (error instanceof TypeError)
            return undefined;
        throw error;
    }
}
/**
 * Whether the request authority matches one of the host's `trustedHosts` entries.
 *
 * A mirror of the host fence's own matcher: an entry with an explicit port matches that
 * exact authority, a port-less entry matches the hostname on any port, and both sides
 * compare through WHATWG normalization, so case and a redundant scheme-default port never
 * decide trust. Explicitness is judged from parses under both special schemes, because
 * `:80` and `:443` are explicit ports that their own scheme's parser silently strips.
 * Whether an entry is well-formed is the host's load-time concern: the connection service
 * refuses malformed entries when it provisions, so only validated ones arrive here.
 * @param hostUrl - the parsed request authority.
 * @param trustedHosts - the entries as the host holds them.
 * @param protocol - the listener scheme, for default-port normalization.
 */
function isTrustedAuthority(hostUrl, trustedHosts, protocol) {
    return trustedHosts.some(entry => {
        const entryUrl = parseAuthority(entry, protocol);
        if (entryUrl === undefined)
            return false;
        return canonicalAuthority(entry, entryUrl) === entryUrl.hostname ? entryUrl.hostname === hostUrl.hostname : entryUrl.host === hostUrl.host;
    });
}
/**
 * Canonical form of a parsed configured entry: `hostname` when no port was written, else
 * `hostname:port`. The port is judged from parses under both special schemes, never from
 * the raw string, where WHATWG trimming would misread shapes like `host:port `.
 */
function canonicalAuthority(entry, entryUrl) {
    const port = entryUrl.port !== '' ? entryUrl.port : (parseAuthority(entry, entryUrl.protocol === 'http:' ? 'https:' : 'http:')?.port ?? '');
    return port === '' ? entryUrl.hostname : `${entryUrl.hostname}:${port}`;
}
/**
 * Whether the request authority names the listener's own bind address, matched by hostname
 * on any port, like a port-less entry. A browser dialing that literal sends it as `Host`,
 * and accepting it grants nothing further: the literal is no rebinding target, and the
 * Origin and cross-site checks still apply. Any `%zone` id is an interface selector, not
 * address text, and is dropped first.
 */
function isBindAddressAuthority(hostUrl, bindHost) {
    if (bindHost === undefined)
        return false;
    const zoneAt = bindHost.indexOf('%');
    const address = zoneAt === -1 ? bindHost : bindHost.slice(0, zoneAt);
    const bindUrl = parseAuthority(address.includes(':') ? `[${address}]` : address);
    return bindUrl !== undefined && bindUrl.hostname === hostUrl.hostname;
}
/**
 * Drop a scheme from an Origin value so it parses like a Host value.
 *
 * An Origin carries a scheme and never a path, so removing the scheme is enough
 * to compare it with Host. A value carrying a path is not an Origin this server
 * issued, but the URL constructor drops the path silently instead of failing, so
 * such a value is compared on its hostname like any other; a genuine browser
 * Origin never carries one, so the comparison never sees this shape in practice.
 * @param origin - the Origin header value.
 * @returns the authority text, unchanged when it carries no scheme.
 */
function stripScheme(origin) {
    const at = origin.indexOf('://');
    return at === -1 ? origin : origin.slice(at + 3);
}
