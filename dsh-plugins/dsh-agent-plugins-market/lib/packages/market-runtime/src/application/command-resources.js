/** Command document parsing shared by runtime registration and declaration validation. */
import { parse as parseYaml } from 'yaml';
import { stripFrontmatter } from '../../../market-catalog/src/index.js';
import { parseFrontmatterRecord } from './panels/user-store.js';
import { defaultMarkdownResources, resourceText, resourceCommandName } from '../../../market-catalog/src/index.js';
import { ARGUMENTS_TRAILER_LABEL } from './command-arguments.js';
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
export function forwardCommandText(name, body, rawInput) {
    const input = (rawInput ?? '').trim();
    return [
        '<command-message>' + name + '</command-message>',
        '<command-name>/' + name + '</command-name>',
        ...(input === '' ? [] : ['<command-args>' + input + '</command-args>']),
        '',
        '---',
        body,
        '',
        ...(input === '' ? [] : [ARGUMENTS_TRAILER_LABEL + input])
    ].join('\n');
}
/** Render a thrown value without trusting its string coercion. */
function messageOf(error) {
    return error instanceof Error ? error.message : String(error);
}
const COMMAND_NAME = /^[a-z][a-z0-9_-]*$/;
/** Parse one declared resource; resourceName retains its identity before call-name flattening. */
export function parseCommandResource(entry, text, options = {}) {
    const name = resourceCommandName(entry.name);
    if (!COMMAND_NAME.test(name))
        return undefined;
    try {
        const metadata = parseFrontmatterRecord(text);
        if (metadata.disabled === true && !options.includeDisabled)
            return undefined;
    }
    catch (error) {
        // Deliberately still skipped — an invalid declaration is never half-mounted —
        // but the caller has to be able to say which file and why.
        options.onIssue?.({ resourceName: entry.name, reason: `invalid frontmatter: ${messageOf(error)}` });
        return undefined;
    }
    const report = (reason) => options.onIssue?.({ resourceName: entry.name, reason });
    const meta = commandMeta(text, report);
    const description = meta?.description ?? firstLine(text);
    if (description === undefined) {
        report('no description in frontmatter or body');
        return undefined;
    }
    return { name, description, hint: meta?.hint, args: meta?.args, body: stripFrontmatter(text), resourceName: entry.name };
}
/** Read declared commands, or discover the conventional directory when resources is omitted. */
export async function readCommands(root, resources, options = {}) {
    const entries = resources ?? (await defaultMarkdownResources(root, 'commands'));
    const specs = [];
    for (const entry of entries) {
        if (!COMMAND_NAME.test(resourceCommandName(entry.name)))
            continue;
        let text;
        try {
            text = await resourceText(entry);
        }
        catch {
            continue;
        }
        const spec = parseCommandResource(entry, text, options);
        if (spec)
            specs.push(spec);
    }
    return specs;
}
/** A placeholder name a body can carry as `$name`. */
const ARGUMENT_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
function commandMeta(text, report) {
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1];
    if (frontmatter === undefined)
        return undefined;
    try {
        const raw = parseYaml(frontmatter);
        if (typeof raw !== 'object' || raw === null)
            return undefined;
        const record = raw;
        const meta = {};
        const description = record['description'];
        if (typeof description === 'string' && description.trim() !== '')
            meta.description = description.trim();
        const hint = record['argument-hint'] ?? record['argumentHint'];
        if (typeof hint === 'string' && hint.trim() !== '')
            meta.hint = hint.trim();
        const args = declaredArguments(record['arguments'], report);
        if (args !== undefined)
            meta.args = args;
        return meta;
    }
    catch {
        return undefined;
    }
}
/**
 * Read the `arguments:` frontmatter, which Claude Code accepts either as one
 * space- or comma-separated string (`arguments: system target_stack`) or as a
 * list of names.
 *
 * An entry that names no usable placeholder is diagnosed and dropped while the
 * remaining names still bind, so one typo costs one placeholder rather than
 * the command.
 */
function declaredArguments(value, report) {
    if (value === undefined)
        return undefined;
    const items = typeof value === 'string' ? value.split(/[\s,]+/) : Array.isArray(value) ? value : undefined;
    if (items === undefined) {
        report('"arguments" must be a string or a list of argument names');
        return undefined;
    }
    const names = [];
    for (const item of items) {
        if (typeof item !== 'string') {
            report(`"arguments" entry ${JSON.stringify(item)} is not a string`);
            continue;
        }
        const name = item.trim();
        if (name === '')
            continue;
        if (!ARGUMENT_NAME.test(name)) {
            report(`"${name}" is not a usable argument name`);
            continue;
        }
        if (names.includes(name)) {
            report(`"${name}" is declared more than once in "arguments"`);
            continue;
        }
        names.push(name);
    }
    return names.length === 0 ? undefined : names;
}
function firstLine(text) {
    const line = text
        .split('\n')
        .map(line => line.trim())
        .find(line => line !== '');
    return line;
}
