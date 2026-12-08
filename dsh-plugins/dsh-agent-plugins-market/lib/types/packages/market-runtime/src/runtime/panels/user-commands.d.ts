/**
 * User command mounting: every enabled entry of the user commands panel
 * registers as a dsh slash command, so user-authored quick replies behave
 * exactly like suite commands — the body with `$ARGUMENTS` substituted rides
 * one follow-up message on the receiving agent. A nested entry registers
 * under its flattened call name (`git/commit` → `git-commit`) while the panel
 * keeps addressing it by path; when two entries flatten to one call name the
 * later one takes a numeric suffix (`git-commit-1`) and is reported, because a
 * second registration of one name is what makes the host's slash menu drop it.
 * Reconciled on every catalog change, keyed by the entry path.
 * @module runtime/user-commands
 */
import type { Context } from '@deepseek-ai/cordis';
import type { HostTranslate } from '../host/host-locale.js';
import type { UserPanelStore } from './user-panels.js';
import type { MenuRowRegistration } from '../host/menu-row-identities.js';
/** Register/unregister user-panel commands to match the panel's enabled entries. */
export declare class UserCommandMountRegistry {
    private readonly ctx;
    private readonly store;
    private readonly t;
    private readonly fingerprints;
    private readonly live;
    /**
     * The call names this seat holds, and the entry each one was registered for.
     *
     * Occupancy is per layer, which is the unit the host checks: this registry
     * registers into the global layer, so its names must be unique among
     * themselves and against every other registration in that layer.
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
    constructor(ctx: Context, store: UserPanelStore, t: HostTranslate);
    /**
     * Install the per-workspace entry filter read at wanted-row time, keyed by
     * the panel path name the resource window lists (`commands:${entry.name}`).
     */
    setEntryFilter(filter: () => {
        allows(face: 'commands', entryId: string): boolean;
    }): void;
    /** Gate reconcile and execution by the original panel path name; unset allows all. */
    setSelectionPolicy(callback: (name: string) => boolean, registration?: (name: string) => boolean, options?: {
        allowDisabled?: boolean;
    }): void;
    /**
     * Sync the live registrations with the panel's enabled entries.
     *
     * A switched-off commands surface reconciles against no entries at all,
     * which unregisters whatever is live — skipping the pass would leave the
     * previous registrations mounted after the switch went off.
     * @param allow - whether the workspace's commands switch is on.
     */
    reconcile(allow?: boolean): Promise<string[]>;
    /**
     * Every command this seat currently holds: the call name the menu row carries
     * and the panel identity that owns its translation.
     *
     * The registry is the only place that knows a name allocation suffixed, and a
     * user entry's panel identity is the entry name the panel lists.
     * @returns one row per live registration, in registration-key order.
     */
    registrations(): MenuRowRegistration[];
    /** Dispose every registration (plugin teardown). */
    disposeAll(): void;
    /** Free the call name one unmounted entry held, so a later claim can reuse it. */
    private releaseName;
}
