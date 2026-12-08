/**
 * OAuth 2.1 authorization-code support for Streamable HTTP (and legacy SSE)
 * MCP servers that answer `401` with an OAuth challenge (`WWW-Authenticate:
 * Bearer resource_metadata="…"` — the MCP authorization spec's discovery
 * anchor).
 *
 * The SDK owns the protocol: its `auth()` helper performs RFC 9728 protected-
 * resource discovery, authorization-server metadata lookup, RFC 7591 dynamic
 * client registration, PKCE, token exchange, and refresh, and the HTTP
 * transports invoke it on the first `401` through the
 * {@link OAuthClientProvider} this module implements. This module owns the two
 * parts the SDK leaves to the application: durable storage of client and token
 * state, and the human leg of the flow — a loopback redirect that captures
 * the authorization code without caller-side wiring.
 *
 * Tokens and registered client information persist as a `grant` credential
 * record under `mcp-auth/<serverName>` through the harness credentials seam
 * when one is mounted, so they land in the managed `.credentials.yaml`
 * document (mode `0600`, file-locked, refresh-safe across processes) and are
 * visible to the same surface that manages every other credential. Without a
 * credentials service the provider still completes flows in memory; tokens
 * then last exactly as long as the process.
 *
 * Ported from the harness `dsh-mcp-client` OAuth implementation (upstream
 * commits archived at `docs/developer/upstream-proposal/patches/`); the record format is
 * byte-compatible, so grants written by either implementation are interchangeable.
 *
 * @module runtime/mcp-client/oauth
 */
import { type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { OAuthStorageConfig } from '../../../application/mcp/mcp-bridge-config.js';
/** Credential-record scope for MCP OAuth state; per-server ids follow it. */
export declare const MCP_AUTH_RECORD_SCOPE = "mcp-auth";
/**
 * Error thrown when the human leg fails or is abandoned: the browser never
 * returned, the callback carried an OAuth error, or no browser could open.
 * The transport surfaces it from `connect`; the supervisor's reconnect loop
 * re-enters the flow — which reopens the browser — on a later attempt.
 */
export declare class AuthorizationAbortedError extends Error {
    constructor(message: string, options?: ErrorOptions);
}
/** Opens the platform browser; injected in tests to record the URL instead. */
export type BrowserOpener = (authorizationUrl: URL, serverName: string, log: (message: string) => void) => Promise<void>;
/** The real opener: platform browser or default URL handler. */
export declare const platformBrowserOpener: BrowserOpener;
/**
 * {@link OAuthClientProvider} over the harness credentials seam (or process
 * memory when the seam is absent), with a loopback redirect that opens the
 * system browser.
 */
export declare class LoopbackOAuthClientProvider implements OAuthClientProvider {
    private readonly serverName;
    private readonly storage;
    private readonly scope;
    private readonly log;
    private readonly opener;
    private readonly recordKey;
    /** Credential store mounted in this composition; absence means memory-only. */
    private readonly store;
    /** In-memory fallback and cache over the store's durable state. */
    private providerState;
    /** The transport generation whose `finishAuth` completes the browser leg. */
    private activeTransport;
    /** One process-local OAuth state value for the current browser leg. */
    private expectedState;
    /** Resolves `true` when the leg saved tokens, `false` when it failed; undefined while no leg is open. */
    private browserLegSettled;
    /**
     * Outcome of the most recently finished browser leg, `true` when the code
     * exchange saved tokens. The pending-leg promise disappears when the leg
     * settles, and a leg that finishes inside the `connect` that raised the
     * `401` leaves nothing pending for a supervisor to observe — this field is
     * how the supervisor still learns that the authorization succeeded.
     */
    private lastLegOutcome;
    private callbackServer;
    private callbackTimer;
    private boundPort;
    /** Serializes store writes so a rapid refresh cannot interleave read-modify-writes. */
    private writeChain;
    constructor(serverName: string, storage: OAuthStorageConfig, scope: string | undefined, log: (message: string) => void, store: unknown, opener?: BrowserOpener);
    get redirectUrl(): string;
    get clientMetadata(): OAuthClientMetadata;
    /** Issue one unpredictable state value for the SDK's authorization request. */
    state(): string;
    clientInformation(): Promise<OAuthClientInformationMixed | undefined>;
    saveClientInformation(clientInformation: OAuthClientInformationMixed): Promise<void>;
    tokens(): Promise<OAuthTokens | undefined>;
    saveTokens(tokens: OAuthTokens): Promise<void>;
    /**
     * Bind the loopback server, open the browser, and complete the code
     * exchange into the bound transport generation. Resolves only after tokens
     * are saved; an OAuth `error` redirect, a timeout, or a listener failure
     * rejects with {@link AuthorizationAbortedError}.
     */
    redirectToAuthorization(authorizationUrl: URL): Promise<void>;
    /** Whether a browser leg is open and the code exchange is still pending. */
    get awaitingBrowser(): boolean;
    /**
     * Resolves once the pending browser leg finishes (tokens saved or the leg
     * failed); undefined while no leg is open. The supervisor holds the
     * connection generation — instead of timing out and respawning, which would
     * abandon the leg the user is mid-way through approving — until this
     * settles.
     */
    get browserLeg(): Promise<boolean> | undefined;
    /**
     * The most recent finished leg's outcome; `undefined` until one finishes.
     * The supervisor reads it after a failed attempt: a leg that settled inside
     * the attempt itself leaves no pending {@link browserLeg} behind.
     */
    get lastBrowserLegOutcome(): boolean | undefined;
    /**
     * Register the transport generation whose `finishAuth` completes the flow.
     * The transport calls `redirectToAuthorization` during `connect`; binding
     * it here keeps the code exchange inside the generation that owns the
     * connection, per the SDK's per-connection session model.
     */
    bindTransport(transport: {
        finishAuth(code: string): Promise<void>;
    }): void;
    /** Abandon any previously bound browser leg before a new one starts. */
    resetCallback(): void;
    saveCodeVerifier(codeVerifier: string): Promise<void>;
    codeVerifier(): Promise<string>;
    invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): Promise<void>;
    private load;
    private mutate;
    /**
     * Bind a loopback listener, open the browser at `authorizationUrl` (its
     * `redirect_uri` is rewritten to the bound port), and resolve with the code
     * the user agent lands back with.
     */
    private awaitCallback;
    private handleCallbackRequest;
    private clearCallbackTimer;
}
