import { type InstructionDeleteResult, type InstructionsPayload } from '../../../market-contracts/src/contracts/instructions.js';
/**
 * The rendered baseline cap this page reports: the value every shipped harness
 * profile gives `maxBytes`.
 *
 * Display-only, because the host does not export its resolved cap and makes it a
 * required field. A profile that raises it makes this number stale and nothing
 * here can tell, which is the trade against the alternative: a plugin-side
 * override would describe a budget the model never got.
 */
export declare const INSTRUCTION_MAX_BYTES = 65536;
/** The per-file source cap this page reports: the host loader's private default. */
export declare const INSTRUCTION_MAX_SOURCE_BYTES = 1048576;
/** The byte limits one read or write runs under. */
export interface InstructionLimits {
    /** Cap on the whole rendered baseline; `0` or less disables loading. */
    maxBytes: number;
    /** Cap on one file's UTF-8 bytes. */
    maxSourceBytes: number;
}
/** The byte limits the read and write paths run under; a caller wanting another passes its own. */
export declare const INSTRUCTION_LIMITS: InstructionLimits;
/**
 * The directory that reads as "no project": the user's own Agent root.
 *
 * A page with no session has no workspace to answer for, and the process directory is not a
 * workspace either - it is whatever directory the harness was started in. Reading the user root
 * keeps such a page to the user-level half of the chain, where its files actually live.
 *
 * @returns the absolute Agents home directory.
 */
export declare function userScopeDirectory(): string;
/**
 * Read one session's instruction chain and its rendered baseline.
 *
 * @param cwd - the session's absolute working directory.
 * @param limits - the byte caps in force.
 * @returns the rows, the rendered baseline, and the budget it ran under.
 */
export declare function readInstructions(cwd: string, limits: InstructionLimits, 
/** `user` answers for the user level only: no project marker walk, no project rows. */
scope?: 'all' | 'user'): Promise<InstructionsPayload>;
/**
 * Create or replace one candidate file.
 *
 * The body names a candidate, never a path. The write is atomic and creates the
 * parent directory only for a location the server itself derived, so a request
 * cannot reach any file the session does not load.
 * @param cwd - the session's absolute working directory.
 * @param input - an untrusted request body.
 * @param limits - the byte caps in force.
 * @throws when the target is not a session candidate, or the text exceeds the per-file cap.
 */
export declare function saveInstruction(cwd: string, input: Record<string, unknown>, limits: InstructionLimits): Promise<void>;
/**
 * Remove one candidate file and report what else resolves to it.
 *
 * A chain can carry two names for one file: `CLAUDE.md` symlinked to
 * `AGENTS.md` is the common shape, and a hard link is the other. Deleting one
 * name leaves the other in place, so the response names the aliases and says
 * whether this entry was itself a link.
 * @param cwd - the session's absolute working directory.
 * @param input - an untrusted request body.
 * @param limits - the byte caps in force.
 * @returns the alias display paths and whether the removed entry was a link.
 */
export declare function deleteInstruction(cwd: string, input: Record<string, unknown>, limits: InstructionLimits): Promise<InstructionDeleteResult>;
