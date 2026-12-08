import type { SkillInvocationPolicy } from '@deepseek-ai/dsh-skill';
export interface ParsedSkillFrontmatter {
    name: string;
    description: string;
    whenToUse?: string;
    invocation: SkillInvocationPolicy;
}
/**
 * Parse skill frontmatter with the shipped provider's fail-closed semantics.
 * @returns the parsed frontmatter, or a rejection string explaining why the
 *   skill must be dropped from discovery.
 */
export declare function parseSkillFrontmatter(text: string, expectedName: string | undefined): ParsedSkillFrontmatter | string;
/**
 * Derive a skill's fields from frontmatter a caller has already parsed.
 *
 * A panel row needs two things from the same document: the general frontmatter
 * record, and the skill-specific invocation flags. Parsing the YAML twice to get
 * both made the second read a third of the frontmatter cost for every skill row
 * on every scan, so the derivation is separate from the parsing and a caller
 * that already has a record passes it in.
 *
 * This is the strict reading. The caller that uses it must have parsed the
 * frontmatter without falling back, because the lenient recovery below is the
 * one place a malformed document still yields fields.
 * @param raw - the parsed frontmatter, before its object check.
 * @param expectedName - the skill directory name to match, or `undefined` to
 *   accept whatever name the frontmatter carries.
 * @returns the parsed frontmatter, or a rejection string.
 */
export declare function skillFieldsFromRecord(raw: unknown, expectedName: string | undefined): ParsedSkillFrontmatter | string;
/**
 * Rejection for a user skill document the harness's own `dsh-skill-filesystem`
 * reader would drop from `~/.agents/skills`, or `undefined` when that reader
 * accepts it.
 *
 * The two readers share the directory, so the panel publishes only documents
 * both accept: a listed entry never becomes a skill that loads in a
 * market-equipped session alone. The checks mirror the shipped reader rather
 * than the lenient suite scan — strict YAML, no display-name normalization,
 * and a `name` the reader compares only against its kebab grammar.
 * @returns the drop reason, phrased as the reader's own diagnostic.
 */
export declare function skillEntryRejection(text: string): string | undefined;
/**
 * Supply the `name` a skill document has to declare from the name the panel
 * created it under.
 *
 * The panel's entry name and the skill's own `name` are the same identity, but
 * only the entry name is known when a draft is created: a document that omits
 * the key is dropped by the shipped reader, so the panel would list the new
 * entry disabled with a locked switch. Filling the key here keeps the two
 * identities in step without making the user type the name twice.
 *
 * A declared name wins: a document that already names itself is the skill's own
 * statement about its identity, and a save never rewrites it. Unparseable
 * frontmatter is left exactly as written, because guessing where a key belongs
 * in YAML this parser cannot read would corrupt the document instead of
 * repairing it.
 *
 * @param text - the document as the editor holds it.
 * @param name - the entry name the panel created the document under.
 * @returns the document with a `name` line, or the same text when nothing is missing.
 */
export declare function withSkillName(text: string, name: string): string;
/** Strip the frontmatter block, returning the instruction body. */
export declare function stripFrontmatter(text: string): string;
