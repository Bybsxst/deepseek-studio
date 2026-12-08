import type { ExtensionHookRunResult } from '../../../../market-contracts/src/contracts/extension-presets.js';
/** Per-stream cap, in characters, on the output one result carries. */
export declare const HOOK_RUN_MAX_OUTPUT_CHARS = 32768;
/** Timeout applied when the declaration carries none. */
export declare const HOOK_RUN_DEFAULT_TIMEOUT_SEC = 30;
/** Hard ceiling on any dry run, whatever the declaration asks for. */
export declare const HOOK_RUN_MAX_TIMEOUT_MS = 60000;
/** A resolved declaration that named no runnable hook. */
export declare const HOOK_RUN_UNKNOWN_DECLARATION = "hook-run-unknown-declaration";
/** A matched declaration that carries no command (a rejected declaration exists only as a diagnostic). */
export declare const HOOK_RUN_NO_COMMAND = "hook-run-no-command";
/** No shell executor is mounted in this profile. */
export declare const HOOK_RUN_SHELL_UNAVAILABLE = "hook-run-shell-unavailable";
/** The slice of the host shell executor this module uses. */
export interface HookRunShellRequest {
    command: string;
    workdir?: string;
    timeoutMs?: number;
    stdin?: string;
    env?: Record<string, string>;
    stdoutMaxBytes?: number;
}
/** The fields of one shell run this module reads. */
export interface HookRunShellResult {
    exitCode: number | null;
    timedOut: boolean;
    aborted: boolean;
    stdout: {
        text: string;
        truncated: boolean;
    };
    stderr: {
        text: string;
        truncated: boolean;
    };
}
/** The host shell executor, reached structurally so a missing service stays optional. */
export interface HookRunShell {
    resolve(request: HookRunShellRequest): unknown;
    execute(spec: unknown): Promise<{
        result(): Promise<HookRunShellResult>;
    }>;
}
/**
 * Narrow a resolved shell seam to the executor surface, or answer undefined.
 *
 * The seam is read without injecting shell, so its value is untyped at the
 * boundary. A service that only exposes the legacy run shape is not an
 * executor and is reported as unavailable rather than run against.
 * @param value - the service resolved from the context, if any.
 * @returns the executor surface, or undefined when no executor is mounted.
 */
export declare function hookRunShellOf(value: unknown): HookRunShell | undefined;
/**
 * The synthetic stdin payload one dry run writes.
 *
 * It carries the same event name the declaration fired under and the directory
 * the command runs in, so a script that reads stdin sees a coherent event,
 * plus dry_run: true so it can refuse to act for real.
 * @param event - the declared event the hook belongs to.
 * @param cwd - the directory the command runs in.
 * @returns the JSON payload, newline terminated.
 */
export declare function hookRunStdin(event: string, cwd: string): string;
/** One result that reports a failure without running anything. */
export declare function hookRunFailure(code: string): ExtensionHookRunResult;
/** How one resolved declaration runs. */
export interface HookDryRunOptions {
    /** The event the declaration belongs to. */
    event: string;
    /** The declaration's own timeout in seconds; absent uses the module default. */
    timeoutSec?: number;
    /** The suite's path variables as process environment. */
    env?: Record<string, string>;
}
/**
 * Run one resolved command in the home directory under a bounded timeout.
 *
 * The timeout is the declaration's own, defaulted to HOOK_RUN_DEFAULT_TIMEOUT_SEC
 * and capped at HOOK_RUN_MAX_TIMEOUT_MS; the command's cwd is the home
 * directory whatever the caller passes elsewhere. Both streams are capped
 * independently, and an executor rejection becomes a result, so the request
 * never fails with a thrown error.
 * @param shell - the resolved host shell executor.
 * @param command - the declaration's own command text.
 * @param options - the event, declared timeout, and suite environment.
 * @returns the bounded result of the run.
 */
export declare function runHookDryRun(shell: HookRunShell, command: string, options: HookDryRunOptions): Promise<ExtensionHookRunResult>;
