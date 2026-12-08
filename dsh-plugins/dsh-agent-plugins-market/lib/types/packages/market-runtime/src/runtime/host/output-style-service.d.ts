/**
 * The live output-style selection for each open workspace.
 *
 * One style is selected per workspace and injected as a single system-prompt
 * section. The section provider is synchronous: the host assembles a prompt
 * without awaiting a disk read, so this service keeps the resolved selection in
 * memory, republishes it after every successful write, and refreshes it whenever
 * a read asks for the current truth.
 *
 * Every style is a Markdown file: one the person wrote in their Agent layout, one a
 * suite ships under `output-styles/`, or one the workspace keeps in
 * `.claude/output-styles/`. Nothing is captured and nothing runs: a suite that
 * injects persona text from a SessionStart hook is a hook, and the hooks surface owns
 * it.
 * @module runtime/host/output-style-service
 */
import { type SuiteStyleEntry } from '../../application/output-styles.js';
import { type OutputStyleRow, type OutputStylesPayload } from '../../../../market-contracts/src/contracts/output-styles.js';
/**
 * What this service needs from the catalog side.
 *
 * The runtime cannot list suites: that belongs to the composition root, which owns
 * the catalog. A profile that supplies no port still has the person's own styles and
 * the workspace's project styles, and simply offers no suite rows.
 */
export interface OutputStyleSuitePort {
    /** Every enabled suite that ships Markdown styles. */
    styleFiles(): Promise<SuiteStyleEntry[]>;
}
export declare class OutputStyleService {
    private readonly dataRoot;
    private readonly agentsRoot;
    private readonly suites?;
    private readonly cache;
    /** Mutations run one at a time so two selections cannot interleave. */
    private tail;
    /**
     * @param dataRoot - the plugin data root the selection documents live under.
     * @param agentsRoot - the Agent layout root holding user-authored styles.
     * @param suites - the catalog side, or undefined in a profile without a catalog.
     */
    constructor(dataRoot: string, agentsRoot: string, suites?: OutputStyleSuitePort | undefined);
    /** Run one mutation after every earlier one. */
    private enqueue;
    /**
     * Re-read one workspace's selection and every style it may point at.
     *
     * Called at mount, after every mutation, and by every read: a read is where the
     * page learns that a style file changed, so the same pass updates the text the
     * session already holds.
     * @param workspace - the workspace whose selection to resolve.
     */
    refresh(workspace: string): Promise<void>;
    /** The section text one workspace contributes, synchronously, from cache. */
    sectionText(workspace: string): string;
    /**
     * The whole page read: every style, the selection, and the injected text.
     * @param workspace - the workspace whose selection is read.
     * @param includeProject - whether project styles are listed; a page with no live
     * session answers for no workspace, so it must not report one's files.
     */
    payload(workspace: string, includeProject?: boolean): Promise<OutputStylesPayload>;
    /**
     * Every selectable style, in trust order, from all three sources.
     * @param workspace - the workspace whose project styles are read too.
     * @param includeProject - false for a page that answers for no workspace.
     */
    rows(workspace: string, includeProject?: boolean): Promise<OutputStyleRow[]>;
    /** One row per suite style file. */
    private suiteRows;
    /**
     * Select one style for a workspace.
     *
     * An unknown id is refused rather than stored: a selection nobody can render
     * would silently turn the previous style off, and the page would report a
     * choice the prompt does not contain.
     * @param workspace - the workspace whose selection changes.
     * @param styleId - the requested style id.
     * @returns the committed page read.
     */
    select(workspace: string, styleId: string, includeProject?: boolean): Promise<OutputStylesPayload>;
    /** Create or replace one user-authored style. */
    saveUserStyle(name: string, description: string, body: string): Promise<void>;
    /** Remove one user-authored style, restoring the default when it was selected. */
    removeUserStyle(workspace: string, name: string): Promise<void>;
    /**
     * Resolve one selection against the styles that exist right now.
     *
     * An id nobody can render falls back to the default selection, which is how a
     * deleted user style, an uninstalled suite, or a removed project file stops
     * injecting anything.
     */
    private resolve;
}
