import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { Suite } from '../../../../market-contracts/src/model/types.js';
import { type HooksMountDiagnostic } from './hooks-mounts.js';
/**
 * Every Claude Code hook event this bridge runs. The host extension points
 * decide the list: an event with no reachable interception point stays out of
 * it and the catalog rejects the declaration with a diagnostic, so a suite
 * never believes a hook is live when it is not.
 *
 * The catalog derives the events it admits from the shared support table, and
 * `packages/market-runtime/test/hook-event-coverage.test.ts` holds this list to
 * that table, so the two cannot drift.
 */
export declare const HOOK_RUNTIME_POINTS: readonly ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "Stop", "SubagentStart", "SubagentStop", "PreCompact", "SessionEnd"];
type Source = 'startup' | 'resume';
/**
 * Own one live Agent's hooks. Supply a live context injected with shell and
 * sessionProjections, plus a synchronous live authorization check. Reconcile before
 * awaiting start; agent/created is deliberately not observed. Dispose before the
 * Agent or its context tears down. Each command rechecks authorization.
 *
 * Decisions are applied, not logged: a deny, block, ask, or allow reaches the
 * host decision it names, additionalContext is delivered to the turn or the
 * tool call, `continue: false` cancels the run through the host's own hook
 * cancellation cause, and an exit-2 hook blocks with its stderr as the reason.
 * A hook that returns nothing, times out, cannot be decoded, or answers for a
 * different event is contained: it contributes no decision and the point
 * proceeds as if it had not run.
 *
 * PostToolUse and PostToolUseFailure are separate events, as the reference has
 * them: PostToolUse after a successful call, PostToolUseFailure after a failed
 * one. A suite that declares only PostToolUse cannot be edited by this plugin
 * and keeps seeing failed calls through its PostToolUse hooks, and the first
 * such run per suite is logged with the event to declare to get the split. A
 * matching PostToolUseFailure group takes the tool, so a suite that declares
 * both never runs twice for one call.
 *
 * One divergence remains and is not simulated: a denial produced by a
 * tools/pre-execute listener reaches tools/post-execute with no marker that says
 * the tool body never ran, so a failed call denied by another hook still fires
 * the failure event. The host's ToolFailure.info carries a code for a
 * cancellation, an unknown tool, and invalid arguments, which this bridge
 * excludes, but not for a policy denial.
 *
 * Three reference fields have no host seam and are reported instead of applied:
 * `updatedInput` (the host decision union has no rewrite arm), a user-visible
 * `systemMessage` channel (no notice surface on the interception points, so the
 * text falls back into the block reason and the host log), and a PreCompact
 * veto (no pre-compaction interception point). docs/reference/hooks-event-coverage.md
 * records each gap beside the host symbol that would have to change.
 *
 * Subagent events use the exact parent carrier, but identify the child on stdin.
 * SessionEnd runs from disposal, so its reason vocabulary is `other` only.
 * Unknown remote child cwd is empty. Every command receives its suite's path
 * variables in the process environment, the same values its command string
 * expands to.
 */
export declare class ExtensionHooks {
    private readonly ctx;
    private readonly agent;
    private readonly isSuiteAllowed;
    /**
     * Live check for one hook's own identity: the event and its declaration index,
     * the same position the session inventory published a row for. Absent keeps the
     * parent-suite contract, which is what a suite with no individual row requires.
     */
    private readonly isHookAllowed?;
    /** Plugin storage root; supplies the suite's data directory to hook processes. */
    private readonly dataRoot?;
    private selected;
    private pending;
    private readonly runs;
    private readonly listeners;
    private readonly children;
    private startup?;
    private closing?;
    private disposed;
    private revision;
    private handler;
    /** Consecutive Stop continuations this run has forced, for the reference cap. */
    private continuations;
    /** Suites already told that their PostToolUse hooks still run for failed calls. */
    private readonly compatNotices;
    constructor(ctx: Context, agent: Agent, isSuiteAllowed: (suite: Suite) => boolean, 
    /**
     * Live check for one hook's own identity: the event and its declaration index,
     * the same position the session inventory published a row for. Absent keeps the
     * parent-suite contract, which is what a suite with no individual row requires.
     */
    isHookAllowed?: ((suite: Suite, event: string, index: number) => boolean) | undefined, 
    /** Plugin storage root; supplies the suite's data directory to hook processes. */
    dataRoot?: string | undefined);
    /** Replace selection; malformed suites are dropped with diagnostics. Does not replay startup. */
    reconcile(suites: readonly Suite[]): Promise<HooksMountDiagnostic[]>;
    /** Run SessionStart once, after already-submitted reconciliation, and await its context injection. */
    start(source: Source, signal?: AbortSignal): Promise<void>;
    /** Stop admission, unregister listeners, abort and await owned runs. Repeated calls share completion. */
    dispose(): Promise<void>;
    /**
     * Run every selected SessionEnd hook once, and discard its output.
     *
     * The reference event cannot decide anything: its stdout is discarded and its
     * timeout is 1.5 seconds. The reason vocabulary has no host seam: the agent
     * disposal payload carries no reason, so the payload reports `other`, the
     * value the reference protocol uses when nothing finer is known.
     */
    private sessionEnd;
    private observeSubagent;
    private track;
    /**
     * The turn the current open turn is in.
     *
     * The registry-level read of the host's `turnBoundary` projection is
     * deprecated, so the boundary comes from the agent registry's own typed
     * accessor. The answer is the one it always was: no open turn means no turn,
     * not turn zero. The projection reports `lastTurn` as 0 before the first
     * turn, so the open-turn check is what keeps that zero out of the answer.
     */
    private lastTurn;
    /** Fold one point's hooks into the single decision its caller applies. */
    private runPoint;
    /** Run every matching hook of one point and answer their decoded outputs. */
    private collect;
    /**
     * Whether any selected suite routes a failed call of this tool to the failure
     * event.
     *
     * The test is per matcher, not per suite: a suite may handle failed edits and
     * failed shell calls through different events, and one matching group is
     * enough to make the reference split apply to that tool.
     */
    private declaresFailureFor;
    /**
     * Report once per suite that its PostToolUse hooks still run for failed calls.
     *
     * The reference protocol runs PostToolUse only after a successful call. A
     * suite that declares no PostToolUseFailure keeps the older behavior, and this
     * line is how an author learns which event to declare to get the reference
     * split. It fires once per suite per agent, not once per failed call.
     */
    private noticeFallback;
    /**
     * Report the reference fields this bridge cannot apply.
     *
     * Each is named with the host symbol that would have to change, so a suite
     * author reads why the field had no effect instead of assuming it did.
     */
    private reportUnapplied;
    /** Record a hook's user-visible warning on the only channel the host exposes: its log. */
    private warnSystemMessage;
    /** Report a blocking decision the host point cannot enforce, or one whose output is discarded. */
    private reportBlocked;
    /**
     * The model-facing reason one blocking decision carries.
     *
     * The reference protocol keeps the reason in two places: `permissionDecisionReason`
     * (or a top-level `reason`, or exit-2 stderr) and `systemMessage`. The merged
     * reason wins; the hook's own system message is the next best authored text, so
     * a hook that blocks with only a system message still explains itself instead of
     * falling back to a generic sentence.
     */
    private blockReason;
    /**
     * Halt the run the way the host records a hook-caused cancellation.
     *
     * `AgentCancelCause` carries a `hook` arm, and the loop records the turn as
     * aborted with that reason, so `continue: false` is a real run-level halt
     * rather than a logged field. Cancelling also clears the pending inbox, which
     * is what a halt means.
     */
    private halt;
}
export {};
