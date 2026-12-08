/**
 * Claude Code command compatibility: `commands/*.md` of enabled suites
 * register as dsh slash commands.
 *
 * A CC command is a prompt template the model executes (its body carries
 * `$ARGUMENTS`, the `$name` arguments its frontmatter declares, path variables
 * and `` !`cmd` `` dynamic-context placeholders), so the handler maps it onto
 * the harness's follow-up mechanism: the template with those placeholders
 * resolved becomes one durable user-role follow-up message on the receiving
 * agent. A declared argument the invocation left unfilled expands to nothing
 * and the acknowledgement names it, so the gap is never silent.
 *
 * Registrations reconcile on every enable/disable/install/uninstall; a broken
 * command file, a failed injected command, or an unavailable `ctx.commands` is
 * contained per command and reported as a diagnostic.
 */
import type { Context } from '@deepseek-ai/cordis';
import type { Suite } from '../../../../market-contracts/src/model/types.js';
export { readCommands } from '../../application/command-resources.js';
import { type HostTranslate } from '../host/host-locale.js';
import type { MenuRowRegistration } from '../host/menu-row-identities.js';
export interface CommandMountDiagnostic {
    suiteId: string;
    command: string;
    reason: string;
}
export declare class CommandMountRegistry {
    private readonly ctx;
    private readonly t;
    private readonly dataRoot?;
    private readonly fingerprints;
    private readonly live;
    /**
     * The call names this seat holds, and the keys they were registered under.
     *
     * Occupancy is per layer, which is the unit the host checks: this registry
     * instance registers into one layer (an agent's scope on the project path,
     * the global layer on the user path), and a sibling registry in another
     * layer neither sees nor is seen by these names.
     */
    private readonly names;
    private readonly registeredName;
    /** The menu row each live registration produces, with the panel id it translates as. */
    private readonly registered;
    /** Per-workspace entry filter; an absent provider registers everything wanted. */
    private entryFilter;
    private selectionPolicy;
    private registrationPolicy;
    private allowDisabled;
    constructor(ctx: Context, t?: HostTranslate, dataRoot?: string | undefined);
    /**
     * Install the per-workspace entry filter read at wanted-row time. A filtered
     * command never becomes wanted, which unregisters it through the ordinary
     * reconcile pass — the same path a removed command file takes.
     */
    setEntryFilter(filter: () => {
        allows(face: 'commands', entryId: string): boolean;
    }): void;
    /**
     * Gate reconcile and execution by owning suite and authored resource name,
     * before call-name flattening or collision allocation. Unset allows all.
     */
    setSelectionPolicy(callback: (suite: Suite, commandName: string) => boolean, registration?: (suite: Suite, commandName: string) => boolean, options?: {
        allowDisabled?: boolean;
    }): void;
    /** The live shell seam, when the profile has one; dynamic context stays literal without it. */
    private shell;
    /** Register/unregister suite commands to match the enabled suites exactly. */
    reconcile(enabledSuites: Suite[]): Promise<CommandMountDiagnostic[]>;
    /**
     * Every command this layer currently holds: the call name the menu row
     * carries and the panel identity that owns its translation.
     *
     * Two files of one suite can flatten to the same call name, so the
     * registration key (not the name) is what tells those rows apart; each one
     * keeps its own resource name and therefore its own translation id.
     * @returns one row per live registration, in registration-key order.
     */
    registrations(): MenuRowRegistration[];
    /** Dispose every registered command; used at plugin teardown. */
    disposeAll(): void;
    /** Free the call name one unmounted key held, so a later claim can reuse it. */
    private releaseName;
}
