/** How long one injected command may run; the executor caps a larger request. */
export const DYNAMIC_CONTEXT_TIMEOUT_MS = 120_000;
/** The requested forward cap for one injected command's stdout, in bytes. */
export const DYNAMIC_CONTEXT_MAX_OUTPUT_BYTES = 32 * 1024;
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
export function shellSeamOf(ctx) {
    return ctx.get('shell');
}
/**
 * Commands whose exit code 1 is a result rather than a failure, mirroring the
 * shell consumers the harness already treats this way.
 */
const BENIGN_EXIT_ONE = new Set(['grep', 'rg', 'egrep', 'fgrep', 'find', 'diff', 'test', '[']);
const BENIGN_EXIT_ONE_SUBCOMMANDS = new Set(['git diff', 'git grep']);
const INJECTION = /(^|[ \t])!`([^`\n]+)`|^```!\r?\n([\s\S]*?)^```[ \t]*$/gm;
/**
 * Run every placeholder's command and return the text the model receives.
 *
 * @param text - author text whose `${...}` variables and arguments are already resolved.
 * @param options - the resolved shell seam, session directory and cancellation signal.
 * @returns the text with each placeholder replaced by its command's output.
 * @throws when a command fails, times out or is aborted, carrying the command and its output.
 */
export async function injectDynamicContext(text, options) {
    const injections = findInjections(text);
    if (injections.length === 0)
        return text;
    const parts = [];
    let cursor = 0;
    for (const injection of injections) {
        parts.push(text.slice(cursor, injection.start), await runInjection(injection.command, options));
        cursor = injection.end;
    }
    parts.push(text.slice(cursor));
    return parts.join('');
}
/** Locate every placeholder in one pass so an inserted output is never re-scanned. */
function findInjections(text) {
    const found = [];
    for (const match of text.matchAll(INJECTION)) {
        const index = match.index ?? 0;
        const script = match[3];
        if (script !== undefined) {
            // The capture runs to the closing fence line; the block's own framing
            // whitespace is not part of the script.
            found.push({ start: index, end: index + match[0].length, command: script.trim() });
            continue;
        }
        const command = match[2];
        if (command === undefined)
            continue;
        // The captured prefix stays in the text, so the replacement keeps the
        // author's own leading whitespace.
        const prefix = match[1] ?? '';
        found.push({ start: index + prefix.length, end: index + match[0].length, command });
    }
    return found;
}
/** Run one placeholder's command and return its output, or throw with the command's own words. */
async function runInjection(command, options) {
    const spec = options.shell.resolve({
        command,
        ...(options.workdir === undefined ? {} : { workdir: options.workdir }),
        timeoutMs: DYNAMIC_CONTEXT_TIMEOUT_MS,
        stdoutMaxBytes: DYNAMIC_CONTEXT_MAX_OUTPUT_BYTES,
        ...(options.signal === undefined ? {} : { signal: options.signal })
    });
    const result = await options.shell.run(spec);
    if (!benignExit(result.exitCode, command))
        throw injectionFailure(command, result);
    const body = stripTrailingNewline(mergeOutputs(result.stdout.text, result.stderr.text));
    if (!result.stdout.truncated && !result.stderr.truncated)
        return body;
    const notice = truncationNotice(result);
    return body === '' ? notice : `${body}\n${notice}`;
}
/** Whether this command's exit status is a result rather than a failure. */
export function benignExit(exitCode, command) {
    if (exitCode === 0)
        return true;
    if (exitCode !== 1)
        return false;
    const [program = '', subcommand = ''] = stripEnvironmentPrefix(command.trim().replace(/\s+/g, ' ')).split(' ');
    // A path-qualified invocation names the same command as its bare spelling.
    if (BENIGN_EXIT_ONE.has(program.split('/').pop() ?? program))
        return true;
    return program === 'git' && BENIGN_EXIT_ONE_SUBCOMMANDS.has(`git ${subcommand}`);
}
/** Skip leading `NAME=value` assignments so `FOO=1 grep x` keeps its benign status. */
function stripEnvironmentPrefix(command) {
    let rest = command;
    for (;;) {
        const match = /^[A-Za-z_][A-Za-z0-9_]*=\S*\s+/.exec(rest);
        if (match === null)
            return rest;
        rest = rest.slice(match[0].length);
    }
}
/** Merge the two captured streams the way the default shell surfaces them. */
function mergeOutputs(stdout, stderr) {
    if (stderr === '')
        return stdout;
    if (stdout === '')
        return stderr;
    return stdout.endsWith('\n') ? stdout + stderr : `${stdout}\n${stderr}`;
}
/** One trailing newline is dropped so the output joins the surrounding text. */
function stripTrailingNewline(value) {
    return value.endsWith('\n') ? value.slice(0, -1) : value;
}
/** What the caller reports when a placeholder's command does not produce a result. */
function injectionFailure(command, result) {
    const cause = result.timedOut
        ? `timed out after ${DYNAMIC_CONTEXT_TIMEOUT_MS}ms`
        : result.aborted
            ? 'was aborted'
            : `exited with ${result.exitCode === null ? 'a signal' : `code ${result.exitCode}`}`;
    return new Error([
        `Shell command failed for pattern "!\`${command}\`" (${cause})`,
        ...(result.stdout.text === '' ? [] : ['[stdout]', result.stdout.text.trimEnd()]),
        ...(result.stderr.text === '' ? [] : ['[stderr]', result.stderr.text.trimEnd()])
    ].join('\n'));
}
/** Tell the model the injected text is only part of the command's output. */
function truncationNotice(result) {
    const spill = result.stdout.spillPath ?? result.stderr.spillPath;
    return `[output truncated${spill === undefined ? '' : `; full output: ${spill}`}]`;
}
