/**
 * Optional model-facing experience-feedback tool.
 *
 * When enabled (the `feedbackEnabled` field of the market settings namespace,
 * default true), the model can call `report_market_issue` when it concludes a
 * problem it is looking at is caused by dsh-agent-plugins-market — a failed
 * install, a misdetected source, a market UI defect the user just described.
 *
 * Filing happens in three steps, most preferred first: the `gh` CLI when it is
 * installed and authenticated, the GitHub REST API when the process carries a
 * `GITHUB_TOKEN` / `GH_TOKEN`, and otherwise nothing is filed — the caller
 * gets the complete issue text plus a prefilled "new issue" URL that is opened
 * in the browser and handed back to the user to submit.
 *
 * The tool is deliberately narrow: the title/body must describe the problem,
 * real submissions are rate-limited, and the setting switch unregisters the
 * tool on the next reconcile pass.
 * @module runtime/feedback-tool
 */
import type { Context } from '@deepseek-ai/cordis';
import { type DiagnosticSnapshot } from './diagnostics.js';
/** The GitHub repository experience feedback files issues against. */
export declare const FEEDBACK_REPO_OWNER = "Sivan757";
export declare const FEEDBACK_REPO_NAME = "dsh-agent-plugins-market";
/** Label applied to every tool-filed issue so they are filterable. */
export declare const FEEDBACK_LABEL = "agent-feedback";
/** One accepted or rejected submission outcome, mirrored to the model. */
export interface FeedbackOutcome {
    ok: boolean;
    /**
     * The created issue URL, or — when nothing could file it — the prefilled
     * "new issue" URL the user opens to submit the report themselves.
     */
    location?: string;
    /** The complete issue title and body; present when nothing was filed automatically. */
    issueText?: string;
    /**
     * The saved bundle: `report.md` and `state.json` under the plugin's data root.
     * Written for every accepted report, filed or not, so the evidence survives a
     * rate limit, a missing `gh`, or a browser that never opened.
     */
    reportPath?: string;
    reason?: string;
}
/** A structured experience report the model composes. */
export interface FeedbackReport {
    title: string;
    description: string;
    /** What the user was trying to do, when the model can tell. */
    expected?: string;
    /** What actually happened (errors, wrong state, broken flow). */
    actual?: string;
}
/** Injectable effects, so tests never reach the network or a real browser. */
export interface FeedbackPorts {
    /** File the issue through the `gh` CLI; undefined when gh is missing or refused. */
    ghIssue?: (title: string, body: string) => Promise<string | undefined>;
    /** Open the prefilled issue page; best effort. */
    openPage?: (url: string) => Promise<void>;
    /** Read the deployment snapshot the report carries; undefined when it cannot be read. */
    diagnostics?: () => Promise<DiagnosticSnapshot | undefined>;
}
/** The public "new issue" page for one report, prefilled with title and body. */
export declare function newIssueUrl(title: string, body: string): string;
/**
 * Submit one experience report through `gh`, then the REST API, then a
 * prefilled issue page the user submits themselves. Only a real submission
 * advances the burst cooldown.
 */
export declare function submitFeedback(dataRoot: string, report: FeedbackReport, now?: number, ports?: FeedbackPorts): Promise<FeedbackOutcome>;
/** The issue body one report produces: the person's report, then the deployment it happened in. */
export declare function renderIssueBody(report: FeedbackReport, snapshot: DiagnosticSnapshot | undefined): string;
/** Render the model's structured report into a deterministic issue body. */
export declare function renderFeedbackBody(report: FeedbackReport): string;
export declare const FEEDBACK_TOOL_NAME: "report_market_issue";
/**
 * Register the feedback tool; returns the disposer. Undefined when the host has
 * no tools service to register on — the caller turns that into a mount-path
 * diagnostic instead of an error, since the setting can simply have no effect
 * on this host.
 */
export declare function mountFeedbackTool(hostCtx: Context, dataRoot: string, t: (key: string, params?: Record<string, string>) => string, diagnostics?: () => Promise<DiagnosticSnapshot | undefined>): (() => void) | undefined;
