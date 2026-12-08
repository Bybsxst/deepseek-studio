/**
 * Claude Code dynamic context injection: `` !`command` `` in a command body or
 * skill body runs the command and the placeholder becomes its output.
 *
 * One pass over the original text recognizes both spellings — the inline
 * `` !`cmd` `` (only at a line start or after whitespace, matching the authoring
 * rule) and the multi-line ```` ```! ```` fence — and every command runs
 * sequentially in the calling session's directory. Outputs are inserted as
 * plain text and never re-read, so a command cannot emit another placeholder.
 *
 * Failure is contained per invocation rather than per placeholder: the caller
 * aborts the whole invocation with the command's own output, so a model never
 * reads half-injected text. Exit code 1 counts as a result for the commands
 * whose benign outcome it is (`grep`, `rg`, `find`, `diff`, `test`, …).
 *
 * The shell service is reached structurally: {@link shellSeamOf} resolves it
 * from any context, and a profile without one keeps the author's literal text.
 */
import type { Context } from '@deepseek-ai/cordis';
/** How long one injected command may run; the executor caps a larger request. */
export declare const DYNAMIC_CONTEXT_TIMEOUT_MS = 120000;
/** The requested forward cap for one injected command's stdout, in bytes. */
export declare const DYNAMIC_CONTEXT_MAX_OUTPUT_BYTES: number;
/** The slice of the host shell service this module uses. */
export interface ShellSeam {
    resolve(request: {
        command: string;
        workdir?: string;
        timeoutMs?: number;
        stdoutMaxBytes?: number;
        signal?: AbortSignal;
    }): unknown;
    run(spec: unknown): Promise<ShellOutcome>;
}
/** The fields of one shell run this module reads. */
export interface ShellOutcome {
    exitCode: number | null;
    timedOut: boolean;
    aborted: boolean;
    stdout: {
        text: string;
        truncated: boolean;
        spillPath?: string;
    };
    stderr: {
        text: string;
        truncated: boolean;
        spillPath?: string;
    };
}
/**
 * Resolve the host shell service from any context, whether or not the reading
 * fiber injects `shell`.
 *
 * Cordis resolves `ctx.shell` by walking the reading fiber's ancestors, so a
 * scope that does not inject the service throws `cannot get property "shell"
 * without inject` even when a sibling fiber provides it. `ctx.get` reads the
 * global service store instead and answers `undefined` in a profile that has
 * no shell, which is what keeps the seam optional.
 *
 * @param ctx - the context the dynamic-context pass runs under.
 * @returns the shell seam, or `undefined` when the profile provides none.
 */
export declare function shellSeamOf(ctx: Context): ShellSeam | undefined;
export interface DynamicContextOptions {
    shell: ShellSeam;
    /** Session directory every injected command runs in. */
    workdir?: string;
    signal?: AbortSignal;
}
/**
 * Run every placeholder's command and return the text the model receives.
 *
 * @param text - author text whose `${...}` variables and arguments are already resolved.
 * @param options - the resolved shell seam, session directory and cancellation signal.
 * @returns the text with each placeholder replaced by its command's output.
 * @throws when a command fails, times out or is aborted, carrying the command and its output.
 */
export declare function injectDynamicContext(text: string, options: DynamicContextOptions): Promise<string>;
/** Whether this command's exit status is a result rather than a failure. */
export declare function benignExit(exitCode: number | null, command: string): boolean;
