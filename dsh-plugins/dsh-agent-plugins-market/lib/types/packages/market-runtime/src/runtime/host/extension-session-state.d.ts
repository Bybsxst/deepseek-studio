import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import { z } from 'zod';
import { type ExtensionSelection } from '../../../../market-contracts/src/contracts/extension-presets.js';
export declare const EXTENSION_SESSION_SOURCE = "market-extension-selection";
declare const bindingSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    ownerId: z.ZodString;
    revision: z.ZodNumber;
    phase: z.ZodEnum<{
        pending: "pending";
        committed: "committed";
    }>;
    requestRevision: z.ZodOptional<z.ZodNumber>;
    selection: z.ZodObject<{
        presetId: z.ZodNullable<z.ZodString>;
        presetName: z.ZodNullable<z.ZodString>;
        presetRevision: z.ZodNullable<z.ZodNumber>;
        modified: z.ZodBoolean;
        enabledIds: z.ZodPipe<z.ZodArray<z.ZodString>, z.ZodTransform<string[], string[]>>;
        frozen: z.ZodOptional<z.ZodBoolean>;
    }, z.core.$strict>;
    recoveryOf: z.ZodOptional<z.ZodObject<{
        ownerId: z.ZodString;
        revision: z.ZodNumber;
    }, z.core.$strict>>;
}, z.core.$strict>;
type Binding = z.infer<typeof bindingSchema>;
/** The metadata marker that wakes a driver after a recovery; it never enters a request. */
export declare const EXTENSION_SESSION_WAKE_SOURCE = "market-extension-wake";
/** One durable request that becomes effective only at a safe boundary. */
declare const intentSchema: z.ZodObject<{
    ownerId: z.ZodString;
    revision: z.ZodNumber;
    selection: z.ZodObject<{
        presetId: z.ZodNullable<z.ZodString>;
        presetName: z.ZodNullable<z.ZodString>;
        presetRevision: z.ZodNullable<z.ZodNumber>;
        modified: z.ZodBoolean;
        enabledIds: z.ZodPipe<z.ZodArray<z.ZodString>, z.ZodTransform<string[], string[]>>;
        frozen: z.ZodOptional<z.ZodBoolean>;
    }, z.core.$strict>;
}, z.core.$strict>;
type Intent = z.infer<typeof intentSchema>;
export declare const EXTENSION_INTENT_SOURCE = "market-extension-intent";
declare module '@deepseek-ai/dsh-llm' {
    interface MessageSourceMap {
        'market-extension-selection': {
            kind: 'market-extension-selection';
            form: 'context';
            binding: Binding;
        };
        'market-extension-wake': {
            kind: 'market-extension-wake';
            form: 'context';
        };
        'market-extension-intent': {
            kind: 'market-extension-intent';
            form: 'context';
            intent: Intent;
        };
    }
}
export interface ExtensionSessionSnapshot {
    revision: number;
    selection: ExtensionSelection;
}
export interface ExtensionSessionStatus {
    ready: boolean;
    /** Latest attempted transaction, used as the recovery compare-and-swap revision. */
    revision: number;
    recoverable: boolean;
    error?: string;
    /** Recovery target when not ready; never an effective selection in that state. */
    selection?: ExtensionSelection;
}
/**
 * Optional lease on one applied selection.
 *
 * An adapter returns one when it applied an effect it can still undo: the state
 * machine holds it until the committed binding is durable, then calls
 * {@link ExtensionApplyReceipt.commit}. Every pre-durable failure calls
 * {@link ExtensionApplyReceipt.rollback} instead, so an uncertain write never
 * leaves a half-applied selection behind. Returning nothing keeps an adapter that
 * owns its own rollback working unchanged.
 */
export interface ExtensionApplyReceipt {
    /**
     * Publish the applied effect. Synchronous by contract and must not throw: it runs
     * inside the commit sequence after durability, where awaiting would reopen the
     * window this transaction closes.
     */
    commit(): void;
    /** Undo the applied effect. A rejection is a diagnostic, never a replacement for the original failure. */
    rollback(): Promise<void>;
}
export interface ExtensionSessionStatePorts {
    /** Use agent.session.header.cwd, never a client path. Legacy captures global choices, not a workspace default. */
    initialSelection(agent: Agent, source?: string): Promise<ExtensionSelection>;
    /**
     * Replace the complete agent-local selection; resource gates must reject unavailable service state.
     * Returns a receipt when the effect is still reversible, else nothing.
     */
    applySelection(agent: Agent, selection: ExtensionSelection): Promise<void | ExtensionApplyReceipt>;
    /** Publish synchronous cache/schema invalidations after commit, before maintenance releases queued input. */
    committed?(agent: Agent): void;
    /**
     * Whether this service governs one agent at all. Absent governs every agent,
     * which is what a workspace-agnostic host and the service's own tests rely on.
     * An agent the port rejects keeps its original host lifecycle: it is never
     * tracked, never granted a selection, never cancelled, and its steps pass
     * through untouched. An undecidable answer — the port throws — stays on the
     * governed path, so an unknown agent is denied instead of silently allowed.
     */
    eligible?(agent: Agent): boolean;
}
/** Durable selections use known message envelopes; pending transactions reject replay after an uncertain failure. */
export declare class ExtensionSessionState {
    private readonly ctx;
    private readonly ports;
    private readonly states;
    private readonly initializing;
    private readonly checkpoints;
    private readonly errors;
    private readonly lifetime;
    private readonly unavailable;
    /** The capture classification each attempt used, so an explicit recovery replays it exactly. */
    private readonly captureSources;
    /**
     * Agents whose session start failed: the one state no explicit recovery can be
     * relied on to heal. Cleared by any published state, so a failure recorded after
     * a working session keeps the parking contract.
     */
    private readonly startFailures;
    /** Durable requests waiting for a safe boundary; the last one received wins. */
    private readonly intents;
    /** The turn each pending request was made in: a boundary only exists in a later turn. */
    private readonly intentTurns;
    /** Per-agent order for requests and promotions, so no two of them interleave. */
    private readonly requests;
    /** The turn each agent last entered, so a request can record the turn it came from. */
    private readonly currentTurns;
    /** Single-flight promotion per agent: one turn boundary promotes once. */
    private readonly promoting;
    private readonly operations;
    private readonly off;
    private disposed;
    private disposal?;
    constructor(ctx: Context, ports: ExtensionSessionStatePorts);
    /**
     * Whether this agent's recorded failure is terminal: nothing retries it and the
     * attempt it came from was the session start itself, so a request parked for it
     * would wait forever.
     *
     * The answer follows how the failure recovers, not which record survived. A
     * capture that threw before recording anything and an apply that failed while
     * replaying a committed selection share one shape: both ran inside
     * {@link initialize}, so the session never reached a usable state, nothing
     * retries the attempt, and an explicit recovery re-runs the same failing read.
     * Two codes stay non-terminal because they own their recovery — a busy attach
     * retries on idle in {@link attach}, and a corrupt record is an uncertain log
     * the user must clear. A failure recorded after a working session, by contrast,
     * keeps the established contract: the request waits for the explicit recovery
     * that re-applies the committed selection.
     *
     * A step that enters on a terminal failure runs degraded. Nothing is granted,
     * so the session keeps working while its diagnostics explain why its managed
     * resources stay denied.
     */
    private terminalFailure;
    /**
     * The host's session-query service, read off the optional seam.
     *
     * The host owns the instance and this plugin only reads it, so the package is an
     * optional peer and this is the one place that answers for it. A profile that
     * provides no service gets `undefined`, never a throw.
     * @returns the host service, or `undefined` when the profile provides none.
     */
    private query;
    /**
     * Whether this service governs one agent at all.
     *
     * A profile with no session-query service governs nobody: no durable selection can be
     * replayed, so every hook passes through untouched, every managed resource stays
     * denied, and no turn is parked waiting for a state this host can never publish.
     * @param agent - the agent to decide.
     * @returns whether the port accepts it and the service it reads is present.
     */
    private governs;
    /** Attach idle agents independently; busy agents remain denied until their current activity ends. */
    start(): Promise<void>;
    private attach;
    /** Return diagnostics without exposing an unavailable snapshot as effective state. */
    status(agent: Agent): ExtensionSessionStatus;
    read(agent: Agent): ExtensionSessionSnapshot | undefined;
    initialize(agent: Agent, source?: string, signal?: AbortSignal): Promise<void>;
    private replay;
    /** Run one capture through the adapter and commit it as revision 1. */
    private capture;
    private initializeOnce;
    /**
     * Recover only the validated last committed choice, or the original initial attempt.
     *
     * Never recapture defaults, with one exception: a capture that failed before it
     * recorded anything has no record to protect, so an explicit recovery re-runs that
     * capture with the classification the original attempt used.
     */
    recover(agent: Agent, expectedRevision: number): Promise<ExtensionSessionSnapshot>;
    change(agent: Agent, expectedRevision: number, selection: ExtensionSelection, requestRevision?: number): Promise<ExtensionSessionSnapshot>;
    /**
     * Accept one selection request.
     *
     * An idle agent commits immediately through the ordinary transaction. While a
     * turn owns the agent the request is only written durably: the effective
     * selection, every gate and every mount keep reading the committed snapshot
     * until a safe boundary promotes it, so nothing is staged or swapped while the
     * current turn's tools are live.
     * @param agent - the agent the selection belongs to.
     * @param expectedRevision - the revision the caller believes is current: the committed revision or the pending request's revision.
     * @param selection - the requested selection.
     * @returns whether it applied now, and the revision a caller compares against next.
     */
    requestSelection(agent: Agent, expectedRevision: number, selection: ExtensionSelection): Promise<{
        applied: boolean;
        revision: number;
    }>;
    /**
     * Join an initialization already in flight; never starts one.
     *
     * A panel read uses this so it never answers while the session's own state is
     * still being folded: the wait exists for a payload that would otherwise report
     * a transient neither the person nor the client can act on. A rejection is not
     * rethrown here either; {@link status} carries the recorded failure.
     * @param agent - the agent whose initialization may be running.
     */
    whenInitialized(agent: Agent): Promise<void>;
    /** Join the current selection writer, not the active user turn; failures remain visible through status. */
    whenSelectionSettled(agent: Agent): Promise<void>;
    /** Public compare-and-swap token, independent of the sequential binding journal. */
    selectionRevision(agent: Agent): number;
    /** The pending request, for a caller that shows the intended selection. */
    intended(agent: Agent): {
        selection: ExtensionSelection;
        revision: number;
    } | undefined;
    /**
     * Make the pending request effective: durable request first, then the effect,
     * then the committed twin and the published snapshot, exactly like a change.
     * Single-flight per agent, so one boundary promotes once.
     * @param agent - the agent whose pending request becomes effective.
     */
    promote(agent: Agent): Promise<void>;
    private promoteNow;
    /**
     * Promote from the idle phase, for a turn that never reached a clean stop and a
     * request that raced the boundary. Re-wakes parked input so the same request
     * re-runs under the promoted selection.
     */
    private promoteAfterIdle;
    /**
     * Whether the host reports this agent idle. The call keeps the answer opaque to
     * control-flow narrowing, which a direct property comparison cannot.
     */
    private isIdle;
    /**
     * Run one task at a time per agent. Each task starts after the previous settled,
     * whether it succeeded or failed, so a rejected write never blocks the next one.
     */
    private serialize;
    private persistIntent;
    /**
     * Drop queued copies of this service's envelopes.
     *
     * A release before the removal in {@link persist} left the pending and committed
     * copies queued until a turn claimed them, and a session that outlived that host
     * can still carry one. They are never input, and the splice record already holds
     * the binding, so initialization and every pre-step clear them. A wake marker is
     * not cleared: it is what starts a turn for input stranded while this service
     * denied the session, and dropping it would leave that input waiting.
     * @param agent - the session whose queued bookkeeping is removed.
     */
    private purgeQueued;
    private maintenance;
    private track;
    /**
     * Start the driver for input stranded while this service denied the session.
     *
     * The stranded messages are already queued, so the wake carries no payload: the
     * marker is plugin metadata the same pre-step guard filters, and `steer` is the
     * published way to start a driver without cancelling live work (published
     * semantics: a wake during maintenance latches and replays at convergence).
     * Callers run it only after a committed recovery or a successful busy retry, and
     * this guard makes that common: an unavailable or disposed session must never
     * open a turn, so the check here is the single place that decides.
     */
    private wake;
    private fail;
    private persist;
    private commit;
    /**
     * Undo an applied-but-not-durable effect. A cleanup failure is reported as a
     * diagnostic: the original error is what the caller acts on, so it is never
     * replaced by whatever went wrong while unwinding.
     */
    private rollbackApplied;
    dispose(): Promise<void>;
    private finishDisposal;
}
export {};
