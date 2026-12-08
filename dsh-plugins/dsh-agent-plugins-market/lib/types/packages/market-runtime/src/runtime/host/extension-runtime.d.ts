import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import { type ExtensionResource, type ExtensionSelection, type ExtensionPresetInput, type ExtensionWindowPayload, type ExtensionHooksOverview, type ExtensionHookRunInput, type ExtensionHookRunResult } from '../../../../market-contracts/src/contracts/extension-presets.js';
import type { ExtensionRouteService } from '../../extension-service.js';
import { ExtensionSessionState, type ExtensionApplyReceipt } from './extension-session-state.js';
import type { ExtensionToolDenialReason } from './extension-tool-gates.js';
import { type InventoryRetryPolicy } from './inventory-retry.js';
export interface ExtensionRuntimePorts {
    dataRoot: string;
    /**
     * Schedule for re-reading one session's inventory after a postponed or failed
     * refresh. Omitted keeps {@link DEFAULT_INVENTORY_RETRY}; the composition root
     * resolves the configured values and passes them here.
     */
    inventoryRetry?: InventoryRetryPolicy;
    inventory(agent: Agent): Promise<ExtensionResource[]>;
    applySelection(agent: Agent, selection: ExtensionSelection): Promise<void | ExtensionApplyReceipt>;
    /** Whether this service governs one agent at all; absent governs every agent. */
    eligible?(agent: Agent): boolean;
    ready?(agent: Agent, source?: string): Promise<void>;
    committed?(agent: Agent): void;
    /** The sessionless Hooks overview the settings workspace renders; hook declarations belong to the user, not to a session. */
    hooksOverview?(): Promise<ExtensionHooksOverview>;
    /** Run one declared command hook as a dry run; the composition resolves the declaration and owns the shell. */
    hookRun?(input: ExtensionHookRunInput): Promise<ExtensionHookRunResult>;
    /**
     * Select one output style for the session's workspace.
     *
     * An output style is a single choice rather than a set of switches, so it cannot ride
     * the surface selection the way a capability does: a preset that names one needs this
     * call to take effect. Absent leaves the style where it is.
     */
    applyOutputStyle?(agent: Agent, styleId: string): Promise<void>;
}
export declare function extensionWorkspace(agent: Agent): string;
export declare class ExtensionRuntime implements ExtensionRouteService {
    private readonly ctx;
    private readonly ports;
    readonly state: ExtensionSessionState;
    private readonly store;
    /** Folded session progress; the log scan is only the no-registry fallback. */
    private readonly progress;
    /** The committed selection the composer chip renders, folded by the host for the client. */
    private readonly selection;
    private readonly resources;
    /** Agents whose cached inventory predates the current catalog; authorization fails closed until re-read. */
    private readonly stale;
    /** Bumped on every catalog change: a read that began earlier may not publish its answer. */
    private epoch;
    private readonly dirty;
    /** Eligible inventory at the last successful rebuild; selection and current availability still gate every call. */
    private readonly registeredIds;
    private readonly appliedEpochs;
    private readonly refreshing;
    /** Activations in flight, so two reads of one session share a single resume. */
    private readonly activating;
    /** The last activation failure per session; a failed resume is retried once per window, not once per poll. */
    private readonly activationFailures;
    private readonly lifetime;
    private disposed;
    /** Per-agent read sequence: a slow earlier response must not overwrite a newer inventory. */
    private readonly reads;
    private readonly targets;
    /** Retries armed for an agent whose refresh could not finish yet. */
    private readonly retries;
    private readonly retryAttempts;
    /** Agents already reported as being on the slow schedule. */
    private readonly retryWarned;
    private readonly retry;
    private readonly off;
    constructor(ctx: Context, ports: ExtensionRuntimePorts);
    start(): Promise<void>;
    ready(agent: Agent): boolean;
    /**
     * Why one agent's managed capabilities are denied right now, if they are.
     *
     * A stale agent, a session that has not published its selection yet and a
     * withdrawn resource produce the same model-facing failure, so the status
     * surface needs the difference: the first two are transient, the third is
     * not.
     * @param agent - the agent to describe.
     * @returns the reason one of its capabilities is denied, or undefined.
     */
    denialReason(agent: Agent): ExtensionToolDenialReason | undefined;
    allows(agent: Agent, resourceId: string, suiteId?: string): boolean;
    private availableIds;
    /**
     * The selection a default capture follows the catalog to.
     *
     * A selection that names no preset is the global switch set, read as ids, and a snapshot
     * cannot contain a resource that did not exist when it was taken. The rows the catalog
     * offers now join it, so a suite or a skill installed mid-session is granted, injected
     * and shown without a manual preset switch.
     *
     * The same reading removes what the switches turned off: a capture that predates a
     * global disable stops naming the row instead of carrying it forever, so the session
     * stops running it and the panel stops showing it as selected. A row the inventory has
     * not read is not a row the catalog withdrew, so an id the catalog does not list stays:
     * a partial read must never shrink a selection on its own.
     *
     * A preset selection is the preset's own list and never moves, and a capture taken from
     * the pre-preset resource filters is frozen: those filters were the person's own switches.
     */
    private followingSelection;
    /** Registration alone may inspect a pending target; execution must call allows. */
    registrationAllows(agent: Agent, resourceId: string, suiteId?: string): boolean;
    private selected;
    /**
     * A catalog change can revoke a global resource at any moment, so every live
     * agent's cached inventory is dropped and authorization denies until the
     * inventory has been re-read from the new catalog. Callers never wait for a
     * panel poll to observe a disable or uninstall.
     */
    invalidate(): void;
    /** Re-read every live agent's inventory; an agent whose read fails stays denied. */
    refreshAll(): Promise<void>;
    /**
     * Arm the next retry for an agent whose refresh could not complete.
     *
     * The fail-closed window is correct while a catalog read is pending, but it
     * must not be permanent: `refreshAgent` bails for a session that is still
     * attaching and for one whose inventory read failed, and nothing else would
     * come back for an idle agent. The retry is what closes the window, and it
     * keeps closing it, slowing to the resolved ceiling rather than stopping. A
     * schedule that gave up would reintroduce the same permanent denial later.
     */
    private scheduleRetry;
    /**
     * Say once, per agent, that its inventory read is now on the slow schedule.
     *
     * A person reading the log needs to know the retry is still armed and slow,
     * not that it stopped. Repeating it every attempt would bury the first line.
     */
    private warnSlowRetry;
    /** Drop a pending retry and its attempt budget. */
    private cancelRetry;
    private refreshAgent;
    refreshInventory(agent: Agent): Promise<ExtensionResource[]>;
    /** The settings Hooks tab: sessionless by design, so no agent is resolved and no session state is consulted. */
    hooksOverview(): Promise<ExtensionHooksOverview>;
    /** One declared hook's dry run: the composition resolves the command, this service only gates availability and forwards. */
    hookRun(input: ExtensionHookRunInput): Promise<ExtensionHookRunResult>;
    /**
     * The live Agent for one session, activating a persisted one on the way.
     *
     * A composer control has to answer whenever its conversation is open. The host
     * resumes a persisted session for every agent-bound read and write it serves,
     * so this asks the same seam instead of holding a wait state until the person
     * sends a message. A host that composes no seam keeps the not-found answer.
     *
     * @param sessionId - the session whose Agent the request addresses.
     * @returns the live or newly activated Agent.
     * @throws extension-session-not-found when the host cannot activate the session.
     */
    private agent;
    /**
     * Resolve a persisted session into a live Agent through the host's own seam.
     *
     * Concurrent reads of one session share one attempt, and a failed attempt is
     * remembered for {@link ACTIVATION_RETRY_MS}: the client polls, so retrying on
     * every read would spend one resume, and one session writer, per interval.
     *
     * @param sessionId - the session to activate.
     * @returns the live Agent the host published.
     * @throws The seam's own failure code, or extension-session-not-found without a seam.
     */
    private activate;
    /**
     * The selection a child session starts from.
     *
     * A child session has no panel of its own: nobody chooses its resources, so a
     * capture that invents an authorization the parent never gave is a guess, and
     * the gate then denies what the parent's own session granted. The parent's
     * committed selection is the answer, and the fork path already treats it as
     * the child's own: a forked child's log carries the parent's committed
     * binding, which the session state commits as the child's revision 1.
     *
     * @param agent - the child agent.
     * @returns the parent's committed selection, or undefined when there is no
     * live parent or the parent has no selection of its own.
     */
    private inheritedSelection;
    private initialSelection;
    window(sessionId: string): Promise<ExtensionWindowPayload>;
    /**
     * Recovery is an explicit, revision-checked act; it never invents a selection.
     *
     * Resolving does NOT mean the session's managed capabilities are live. It
     * means the durable selection is restored and this service owns the rest:
     *
     * - the ready branch rejects with `extension-refresh-pending` when its own
     *   refresh could not land, so a caller cannot mistake a still-denied session
     *   for a recovered one,
     * - the not-ready branch can resolve while the session is ready and every
     *   managed capability is still denied, because the post-recovery inventory
     *   read failed and the retry is armed. Read {@link allows} or
     *   {@link denialReason} before treating a resolved recovery as usable,
     * - either branch leaves a retry armed when work is still outstanding, so a
     *   failed recovery is never an agent with work queued and nobody coming back.
     * @param sessionId - the session to recover.
     * @param revision - the compare-and-swap revision the caller last observed.
     */
    recover(sessionId: string, revision: number): Promise<void>;
    create(sessionId: string, revision: number, input: ExtensionPresetInput): Promise<void>;
    update(sessionId: string, revision: number, id: string, input: ExtensionPresetInput): Promise<void>;
    delete(sessionId: string, revision: number, id: string): Promise<void>;
    setDefault(sessionId: string, revision: number, id: string | null): Promise<void>;
    select(sessionId: string, revision: number, id: string | null): Promise<void>;
    /**
     * Select the output style a set of preset ids carries, when one does.
     *
     * The style rides the preset as an id, like a capability; the surface selection ignores
     * it, so this call is what makes it real. A failure here must not fail the preset: every
     * capability in it already applies, and the panel reports the style's own state.
     *
     * @param agent - the session whose workspace chooses the style.
     * @param ids - the preset's selection.
     */
    private applyStyleOf;
    dispose(): Promise<void>;
}
