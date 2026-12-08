import { expandHomePath } from '@deepseek-ai/dsh-home-paths';
/** Source checkouts live under `<dimensionRoot>/.sources/<sourceId>/`. */
export declare const SOURCES_DIR_NAME = ".sources";
export declare const STATE_FILE_NAME = "state.json";
/**
 * Expand a leading `~`, `~/`, or `~\` to the OS home; other values pass
 * through. The harness helper owns the platform rules, so a configured path is
 * read back the same way on every host.
 */
export declare const expandHome: typeof expandHomePath;
/**
 * Resolve the harness home (`$DSH_HOME` or `~/.dsh`) through the harness
 * helper: precedence and tilde expansion stay the harness's, and a blank
 * `$DSH_HOME` reads as unset rather than resolving the home to the current
 * working directory.
 */
export declare function resolveDshHome(): string;
/** Resolve the canonical user-dimension root. Legacy overrides are migration inputs only. */
export declare function resolveUserRoot(_configUserRoot?: string): string;
/**
 * Resolve the shared user-level Agent layout root (`$DSH_AGENTS_HOME` or
 * `~/.agents`): where this plugin stores the resources and service
 * declarations the user authors by hand.
 *
 * The harness helper owns the rule, so this plugin reads the root exactly as
 * the harness's own instruction and skill loaders do: precedence, tilde
 * expansion, normalization, and the blank-override-is-unset case.
 */
export declare function resolveAgentsRoot(): string;
/**
 * Resolve the suite data root hosting `${PLUGIN_DATA}` directories and the
 * MCP overrides. Defaults under the user root so the whole plugin persists
 * into one directory. Legacy overrides are migration inputs only.
 */
export declare function resolveDataRoot(_configDataRoot?: string, _configUserRoot?: string): string;
/** Directory entries that identify a project root while walking upward. */
export declare const PROJECT_ROOT_MARKERS: readonly [".git"];
/**
 * Resolve a project root from a workspace cwd: the nearest ancestor holding any
 * project root marker, or the cwd itself when none exists.
 *
 * One owner, here in the lowest package that needs the climb, so the catalog's
 * project dimension and the instructions page cannot start from different
 * directories. A probe that fails for any reason other than absence propagates,
 * so a caller reports the reason instead of inventing a root.
 * @param cwd - the absolute directory to start from.
 * @returns the absolute project root.
 */
export declare function projectRootOf(cwd: string): Promise<string>;
/** Resolve the project-dimension suite root for a workspace cwd. */
export declare function resolveProjectRoot(cwd: string): Promise<string>;
/** Directory holding every source checkout of one dimension root. */
export declare function sourcesDir(dimensionRoot: string): string;
/** Checkout directory of one source inside a dimension root. */
export declare function sourceCheckoutDir(dimensionRoot: string, sourceId: string): string;
/**
 * Suite-qualified key: `${sourceId}/${suiteId}`. Suite ids are unique within a
 * source only (two sources may both ship a suite named "utils"), so every
 * state, override, data-directory, and mount key must be source-scoped — a
 * bare suite id silently collides across sources.
 */
export declare function qualifiedSuiteId(sourceId: string, suiteId: string): string;
/**
 * The data directory `${PLUGIN_DATA}` resolves to for one suite: a
 * source-qualified directory under the plugin storage root, shared by every
 * surface of that suite so MCP servers, skills and commands see one location.
 */
export declare function suiteDataDir(dataRoot: string, sourceId: string, suiteId: string): string;
/** The slice of a `node:path` implementation a containment test needs. */
export interface PathFlavor {
    relative(from: string, to: string): string;
    isAbsolute(path: string): boolean;
    sep: string;
}
/**
 * Whether `candidate` is `root` itself or a path below it, compared on whole
 * path segments by `flavor`'s rules so a sibling whose name merely starts with
 * the root's (`/a/bc` against `/a/b`) does not count as contained.
 *
 * `relative` resolves both operands with those rules before comparing, so the
 * answer never depends on how each side was spelled: a checkout read from
 * configuration as `C:/x/y` and an entry resolved to `C:\x\y\plugins\a` stay
 * contained, Windows compares drive letters and segments case-insensitively,
 * and an unnormalized `..` inside the candidate is resolved rather than
 * trusted as text. On POSIX a backslash stays the ordinary filename character
 * it is — folding separators there would invent containment that does not
 * exist.
 *
 * `flavor` is injectable so the win32 rules stay covered by a POSIX test run.
 */
export declare function isWithinUnder(flavor: PathFlavor, root: string, candidate: string): boolean;
/** Whether `candidate` is `root` itself or a path below it, by the host's path rules. */
export declare function isWithin(root: string, candidate: string): boolean;
/** Sanitize a plugin or server id into `[a-z0-9-]` (lowercased). */
export declare function sanitizeId(raw: string): string;
/**
 * The owner and the repository a remote URL names.
 *
 * The owner is the directory above the repository (`jeecgboot` for
 * `github.com/jeecgboot/skills`); the repository keeps its own name without a
 * `.git` or archive suffix.
 */
export interface RemoteRepository {
    /** The directory the repository sits in. */
    owner: string;
    /** The repository's own name. */
    base: string;
}
/**
 * The owner and the repository a remote URL names, or undefined when the URL
 * is a local path.
 *
 * Both the owner-prefixed source id and the qualified display name read this
 * one parse, so the two cannot drift apart over what a URL says.
 *
 * @param url - a git URL or a local path.
 * @returns the owner and repository, or undefined for a local path.
 */
export declare function parseRemoteRepository(url: string): RemoteRepository | undefined;
/**
 * Derive candidate source ids from a git URL or local path, most preferred
 * first: the sanitized basename, then an owner-prefixed variant (`owner-repo`)
 * for remote URLs so same-named repositories from different owners
 * (`cloudflare/skills`, `mattpocock/skills`) degrade to readable ids instead
 * of numeric suffixes. Local paths yield the basename only.
 */
export declare function deriveSourceIdCandidates(url: string): string[];
