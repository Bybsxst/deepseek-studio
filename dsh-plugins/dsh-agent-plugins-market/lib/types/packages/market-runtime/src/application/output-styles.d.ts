import type { OutputStyleRow } from '../../../market-contracts/src/contracts/output-styles.js';
/** The directory inside the Agent layout root that holds user-authored styles. */
export declare const USER_OUTPUT_STYLE_DIRECTORY = "output-styles";
/** The directory holding the user's authored styles for one Agent layout root. */
export declare function userStyleDirectory(agentsRoot: string): string;
/**
 * Validate one requested style name and return the file it may write.
 *
 * The name is a file stem the page shows and the heading carries. Anything with
 * a separator or a traversal segment is refused here, so a request can never
 * name a path outside the style directory.
 * @param agentsRoot - the Agent layout root.
 * @param name - the requested style name.
 * @returns the style's absolute file path.
 * @throws when the name is not a usable file stem.
 */
export declare function userStylePath(agentsRoot: string, name: string): string;
/**
 * Read every user-authored style.
 *
 * A name that fails the file-stem rule is skipped, because the page cannot
 * address it and a rename needs the pattern; a document that cannot be read
 * costs that style only.
 * @param agentsRoot - the Agent layout root.
 * @returns the user rows in file-name order.
 */
export declare function readUserStyles(agentsRoot: string): Promise<OutputStyleRow[]>;
/**
 * Create or replace one user-authored style.
 *
 * The document is the description in frontmatter followed by the body, which is
 * the shape `readUserStyles` parses back. The write is atomic and creates the
 * style directory only.
 * @param agentsRoot - the Agent layout root.
 * @param name - the style name, already validated as a file stem.
 * @param description - the one-line description the page shows.
 * @param body - the style text.
 */
export declare function writeUserStyle(agentsRoot: string, name: string, description: string, body: string): Promise<void>;
/**
 * Remove one user-authored style.
 * @param agentsRoot - the Agent layout root.
 * @param name - the style name, already validated as a file stem.
 */
export declare function deleteUserStyle(agentsRoot: string, name: string): Promise<void>;
/** One suite that declares a SessionStart hook, as the styles list needs it. */
/** One Markdown style an enabled suite ships. */
export interface SuiteStyleEntry {
    /** The suite address, `sourceId/suiteId`. */
    suiteKey: string;
    /** The suite's display name, so a row can say which suite it came from. */
    suiteName: string;
    /** The style's name, from its frontmatter or its file stem. */
    name: string;
    description: string;
    /** The instructions themselves. */
    body: string;
    /** The Markdown file the style was read from. */
    file: string;
}
/** The directory a workspace keeps its own styles in, Claude Code's project scope. */
export declare const PROJECT_OUTPUT_STYLE_DIRECTORY = ".claude/output-styles";
/**
 * Read the styles a workspace keeps for itself.
 *
 * Claude Code loads project styles from every `.claude/output-styles/` between the
 * working directory and the repository root, and the directory closest to the working
 * directory wins when two declare the same name. This walks the same chain outward and
 * keeps the first hit for each name.
 * @param workspace - the workspace's absolute directory.
 * @returns the project rows, nearest first by name.
 */
export declare function readProjectStyles(workspace: string): Promise<OutputStyleRow[]>;
