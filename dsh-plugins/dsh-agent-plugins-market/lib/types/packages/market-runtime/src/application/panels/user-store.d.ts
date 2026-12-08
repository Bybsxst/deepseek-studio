/**
 * Shared persistence primitives for the market's user-authored panels:
 * skills, commands, and agent personas. Each panel owns one directory of
 * Markdown documents under the Agent layout root, parsed with the same
 * frontmatter rules the catalog uses, so user entries look exactly like suite
 * entries to the runtime mounts.
 *
 * An entry is one document. A flat panel reads the immediate `<name>.md`
 * children of its directory; a nested panel (commands and agent personas)
 * reads every `.md` document at any depth and names each by its path relative
 * to that directory. Skills also accept the cross-tool directory spelling
 * (`<name>/SKILL.md`) that other Agent tools and the harness's own reader of
 * `~/.agents/skills` author, and read it from the top level only.
 * @module application/user-store
 */
/** Where user panel entries persist: `<agentsRoot>/<kind>/`. */
export declare function userEntryDir(agentsRoot: string, kind: 'skills' | 'commands' | 'agents'): string;
/** `[a-z][a-z0-9_-]*` — one segment of a panel entry name. */
export declare const USER_ENTRY_NAME: RegExp;
/**
 * The path grammar a nested panel entry name satisfies: one or more
 * {@link USER_ENTRY_NAME} segments joined by `/`. It rejects `..`, leading or
 * trailing separators, empty segments, backslashes, and uppercase, so the name
 * stays a path relative to the panel directory.
 */
export declare const USER_ENTRY_PATH: RegExp;
/** The file name of a directory-shaped skill's document. */
export declare const SKILL_ENTRY_FILE = "SKILL.md";
/**
 * How one entry is spelled on disk under its kind directory: `<name>.md`, or
 * `<name>/SKILL.md` for the cross-tool skill directory shape.
 */
export type EntryShape = 'file' | 'skill-directory';
/**
 * The spellings the skills panel serves, most preferred first: a name present
 * as both a directory and a file resolves to the directory, which is the
 * canonical cross-tool spelling and the one the harness's own reader of
 * `~/.agents/skills` reaches first.
 */
export declare const SKILL_ENTRY_SHAPES: readonly EntryShape[];
/** The document path one entry name maps to under its kind directory. */
export declare function entryDocumentPath(dir: string, name: string, shape: EntryShape): string;
/** One resolved entry document, before its bytes are read. */
export interface EntryDocument {
    /** Entry identity: the file's base name, or the skill directory's name. */
    name: string;
    /** Absolute document path. */
    file: string;
    /** Directory that relative resources inside the document resolve against. */
    directory: string;
    shape: EntryShape;
}
/**
 * Resolve one entry name to its document, taking the first shape the path
 * exists in. A nested panel accepts a path name (`git/commit`); a flat panel
 * accepts a single segment. Names outside the panel's grammar never touch the
 * filesystem.
 */
export declare function resolveEntryDocument(dir: string, name: string, shapes: readonly EntryShape[], strict?: boolean, nested?: boolean): Promise<EntryDocument | undefined>;
/**
 * Every entry document the served shapes expose. A flat panel reads immediate
 * children only; a nested panel walks every subdirectory to any depth and
 * names each entry by its path relative to `dir`. Entries are deduplicated by
 * name at the first shape that has it.
 */
export declare function listEntryDocuments(dir: string, strict?: boolean, shapes?: readonly EntryShape[], nested?: boolean): Promise<EntryDocument[]>;
/** Parse full YAML metadata without flattening arrays, mappings, or multiline strings. */
export declare function parseFrontmatterRecord(text: string): Record<string, unknown>;
/** Read one resolved entry; strict runtime snapshots throw on I/O errors other than a vanished file. */
export declare function readEntryDocument(document: EntryDocument, strict?: boolean): Promise<UserEntryFile | undefined>;
/** One parsed Markdown panel entry. */
export interface UserEntryFile {
    /** The document's own name: the file's base name, or the skill directory's name. */
    documentName: string;
    /** The `name` the document declares, else its document name. */
    name: string;
    /** Absolute file path. */
    file: string;
    /** Directory that relative resources inside the document resolve against. */
    directory: string;
    /** How the entry is spelled on disk. */
    shape: EntryShape;
    /** The raw file text, frontmatter included. */
    text: string;
    /** The body after frontmatter removal. */
    body: string;
    /** The shallow frontmatter record (description, hint, disabled, …). */
    meta: Record<string, unknown>;
    /** Additional fields when the entry carried valid skill frontmatter. */
    whenToUse?: string;
    /** The strict-parse description when the frontmatter was valid YAML. */
    description?: string;
    invocation?: {
        modelInvocable: boolean;
        userInvocable: boolean;
    };
}
/** List entries across the served shapes; strict runtime snapshots propagate I/O errors instead of publishing partial inventories. */
export declare function listEntryFiles(dir: string, strict?: boolean, shapes?: readonly EntryShape[], nested?: boolean): Promise<UserEntryFile[]>;
/** Create one panel entry's document from its name: `<name>.md`, or `<name>/SKILL.md` in the directory shape. */
export declare function writeEntryFile(dir: string, name: string, text: string, shape?: EntryShape): Promise<void>;
/** Replace one resolved entry's document in place, wherever it lives. */
export declare function writeEntryDocument(document: EntryDocument, text: string): Promise<void>;
/**
 * Delete one resolved entry's document; a missing file resolves silently. A
 * skill directory belongs to whichever tool authored it, so removal deletes
 * the document it served and the directory only once nothing else is left in
 * it — never the `references/`, `scripts/`, or persona files beside its
 * `SKILL.md`.
 */
export declare function deleteEntryDocument(document: EntryDocument): Promise<void>;
/** Whether an entry document with that name exists in any served shape. */
export declare function entryExists(dir: string, name: string, shapes?: readonly EntryShape[], nested?: boolean): Promise<boolean>;
/** Serialize a frontmatter block from a shallow record (deterministic key order). */
export declare function serializeFrontmatter(meta: Record<string, unknown>): string;
