import type { SuiteMarkdownResource } from '../../../market-contracts/src/model/types.js';
export interface CommandSpec {
    name: string;
    description: string;
    body: string;
    hint?: string;
    /**
     * The argument names the `arguments:` frontmatter declares, in order. The
     * body binds them to the invocation text positionally (`$system`,
     * `$target_stack`), so the declaration is the only record of which word each
     * placeholder receives.
     */
    args?: string[];
    /**
     * The resource name as authored, before it was flattened into
     * {@link CommandSpec.name} (`git/commit` where the call name is
     * `git-commit`). The panel addresses the same document by this spelling, so
     * it is the id the two surfaces have to agree on.
     */
    resourceName: string;
    /** Set when the command file belongs to a suite with a plugin root; absent for project-native files. */
    suiteRoot?: string;
    /** The suite's `${PLUGIN_DATA}` directory; absent for project-native files. */
    suiteData?: string;
}
/**
 * Wrap a resolved command body in the measured slash-command metadata.
 *
 * Claude Code tells the model that a slash command ran and which element holds
 * the argument (`captures/text/command.messages.txt`): a command name, a call
 * name, the raw argument, then a horizontals rule, the body, and an `ARGUMENTS:`
 * trailer. Without it the model cannot tell an authored command from something
 * the person typed.
 *
 * The body keeps user weight: this adds metadata around it and never a
 * `<system-reminder>` frame, which rule R6 forbids on user-authored text. The
 * trailer appears only when the invocation carried an argument, because it would
 * otherwise say nothing.
 * @param name - the call name the command registered under.
 * @param body - the authored body with its placeholders already resolved.
 * @param rawInput - the text the person typed after the command name.
 * @returns the follow-up text for the model.
 */
export declare function forwardCommandText(name: string, body: string, rawInput: string | undefined): string;
export interface CommandReadOptions {
    /** Preserve valid disabled declarations without changing their document or the default runtime policy. */
    includeDisabled?: boolean;
    /**
     * Receives every resource this parser refuses, so a caller can report it.
     * A skipped command is otherwise indistinguishable from a command the suite
     * never shipped.
     */
    onIssue?: (issue: CommandParseIssue) => void;
}
/** One command resource the parser refused, with a reason fit for a diagnostic. */
export interface CommandParseIssue {
    /** The resource name as authored, before call-name flattening. */
    resourceName: string;
    reason: string;
}
/** Parse one declared resource; resourceName retains its identity before call-name flattening. */
export declare function parseCommandResource(entry: SuiteMarkdownResource, text: string, options?: CommandReadOptions): CommandSpec | undefined;
/** Read declared commands, or discover the conventional directory when resources is omitted. */
export declare function readCommands(root: string, resources?: SuiteMarkdownResource[], options?: CommandReadOptions): Promise<CommandSpec[]>;
