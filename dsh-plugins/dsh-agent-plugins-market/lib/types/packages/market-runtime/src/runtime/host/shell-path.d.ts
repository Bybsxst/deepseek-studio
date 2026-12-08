/**
 * Probe the user's login shell for the `PATH` it exports, once per process.
 *
 * `-i` is required, not incidental: Homebrew's `shellenv` line lives in
 * `.zshrc`, which a non-interactive `zsh -lc` never reads. The probe prints
 * one marker line and then the value, so a shell that writes banners or
 * prompts to stdout cannot be mistaken for the value. Every failure —
 * non-darwin, no shell, timeout, malformed output — resolves to `undefined`
 * rather than throwing, because a caller must be able to fall back silently
 * to today's behavior.
 *
 * @returns the absolute directories the login shell resolves, or `undefined`
 *   when the probe could not produce a usable `PATH`.
 */
export declare function loginShellPathEntries(): Promise<string[] | undefined>;
/**
 * Read the executable lookup path out of the environment the way the host
 * subprocess provider does: a non-empty `PATH` entry, or the platform
 * default when the variable is absent (as `child_process.spawn` itself
 * resolves it).
 */
export declare function environmentPath(env: Readonly<Record<string, string | undefined>> | undefined): string;
/**
 * Append every directory the login shell has and `basePath` lacks, keeping
 * `basePath`'s order and precedence intact.
 *
 * @returns the merged `PATH` and the appended directories, or `undefined`
 *   when the probe failed or added nothing.
 */
export declare function augmentChildPath(basePath: string): Promise<{
    path: string;
    added: string[];
} | undefined>;
/**
 * Read the host's executable lookup seam from a cordis context, tolerantly.
 * The service is optional — a context without a subprocess runtime resolves
 * nothing and the caller keeps today's behavior.
 */
export declare function subprocessResolver(ctx: unknown): ((command: string, env: Record<string, string>) => Promise<string>) | undefined;
/**
 * How one declared command resolved for a spawn.
 *
 * `path` is the `PATH` a child must carry, present only when the login shell
 * added directories. `diagnostic` is the fact to report — the extension, or
 * the searched `PATH` when resolution still failed; it is absent on the happy
 * path where the base environment resolved the command unchanged.
 */
export interface DeclaredCommandResolution {
    /** `PATH` the child must carry so `command` resolves; absent when the base `PATH` suffices. */
    path?: string;
    /** The resolution fact to report; absent when the base environment resolved the command. */
    diagnostic?: string;
}
/**
 * Resolve one command a suite or the user declared, against the environment a
 * spawn would inherit, extending `PATH` from the login shell only when that
 * environment cannot find the command.
 *
 * The rule the two consumers share: an explicit `env.PATH` is a declaration
 * and is never touched, so the caller gets `undefined` and keeps it verbatim.
 * The plugin never rewrites the command itself — the bare name stays the
 * command, and only the child's `PATH` grows.
 *
 * @param ctx - the cordis context carrying the host subprocess seam.
 * @param command - the declared command, exactly as written.
 * @param declaredEnv - the environment the suite/user declared for the child.
 * @returns the extension to apply and its fact, or `undefined` when there is
 *   nothing to do (no seam, or an explicit `PATH`).
 */
export declare function resolveDeclaredCommand(ctx: unknown, command: string, declaredEnv: Readonly<Record<string, string>>): Promise<DeclaredCommandResolution | undefined>;
