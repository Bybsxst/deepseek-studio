/** The opening frame the harness's workspace-instruction producer emits. */
export declare const SYSTEM_REMINDER_OPEN = "<system-reminder>";
/** The closing frame marker. A body must never be able to emit it. */
export declare const SYSTEM_REMINDER_CLOSE = "</system-reminder>";
/** The status word a hook line carries, from the three Claude Code sends. */
export type HookStatus = 'success' | 'error' | 'additional context';
/** One attributed contributor inside a framed block. */
export interface FrameSection {
    /** The contributor, named the way a reader identifies it: a suite name or a path. */
    heading: string;
    /** The contributor's own text, unmodified. */
    body: string;
    /** What the contributor is, as its label states it: a source type. */
    kind?: string;
}
/**
 * Neutralize a closing frame marker inside a body.
 *
 * A body that carries `</system-reminder>` would end the frame early and let
 * suite text land outside it. The escaped form renders the same to a reader and
 * cannot close the frame. An already-escaped marker is left alone: it does not
 * close the frame either, so escaping it again would only gain a backslash.
 * @param body - the contributor's text.
 * @returns the text with every closing marker escaped.
 */
export declare function escapeFrameBody(body: string): string;
/**
 * Wrap a complete body in the frame.
 *
 * Escaping happens here, after the caller assembly and before any byte
 * accounting the caller does on the result.
 * @param body - the fully assembled body.
 * @returns the framed text.
 */
export declare function frame(body: string): string;
/**
 * Render one labelled block per contributor.
 *
 * Both measured producers name the source, then a blank line, then the body:
 * the host workspace-instruction loader writes `Instructions from: <path>`
 * (`packages/context/agent-instructions/src/render.ts:91-93`) and Claude Code
 * writes `Contents of <path> (<type>):`. A suite is a named source rather than a
 * file, so its label is `Instructions from: <suite> (<kind>):`, which states both
 * what the text is and where it came from.
 *
 * A label never spans lines: a contributor name is a single line, so any line
 * break or control character inside it becomes a space. A contributor whose body
 * is blank contributes nothing at all, rather than an empty block.
 * @param sections - the contributors in render order.
 * @returns the labelled blocks joined by blank lines, or an empty string.
 */
export declare function attribute(sections: readonly FrameSection[]): string;
/**
 * Render the measured hook provenance line.
 *
 * Claude Code prefixes hook output with its source: the event, an optional
 * matcher, the literal word `hook`, and the status. A hook that succeeded with
 * plain stdout reports `success`, one that contributed JSON context reports
 * `additional context`, and one that refused reports `error`.
 * @param event - the hook event name, such as `SessionStart`.
 * @param matcher - the value the hook matched on, such as `startup` or a tool name.
 * @param status - what the hook did.
 * @param text - the hook's own output.
 * @returns the provenance line.
 */
export declare function hookLine(event: string, matcher: string | undefined, status: HookStatus, text: string): string;
/**
 * Escape contributor text placed inside an emphasis block.
 *
 * This is the host's own entry escaper, the one its skill catalog applies to
 * every name and description. Reusing it keeps one definition for both
 * producers.
 * @param text - the contributor text.
 * @returns the text with markup characters escaped.
 */
export declare function escapeEntry(text: string): string;
