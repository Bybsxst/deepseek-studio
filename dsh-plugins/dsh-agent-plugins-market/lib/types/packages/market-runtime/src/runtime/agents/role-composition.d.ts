import type { Context } from '@deepseek-ai/cordis';
import { type Agent } from '@deepseek-ai/dsh-agent';
import { SessionId } from '@deepseek-ai/dsh-session';
import { type SystemPrompt } from '@deepseek-ai/dsh-system-prompt';
import { z } from 'zod';
/** Plugin-owned message source that makes one role child's instructions replayable. */
export declare const ROLE_CHILD_SOURCE = "agent-role-child-binding";
/**
 * How long a refusal waits for the child it releases.
 *
 * The release is a courtesy on a path that has already failed, so it must never
 * decide when the caller learns about the failure. A host drain that has not
 * released one child within this bound is treated as the host's own parent
 * teardown problem, and the caller gets its refusal immediately after.
 */
export declare const ROLE_ABANDON_DEADLINE_MS = 5000;
declare const durableBindingSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    roleId: z.ZodString;
    persona: z.ZodString;
    childId: z.ZodString;
}, z.core.$strict>;
type DurableBinding = z.infer<typeof durableBindingSchema>;
declare module '@deepseek-ai/dsh-llm' {
    interface MessageSourceMap {
        /** The known user/message envelope keeps this plugin-owned role snapshot replayable. */
        'agent-role-child-binding': {
            kind: 'agent-role-child-binding';
            form: 'context';
            binding: DurableBinding;
        };
    }
}
/** One plugin-created child reserved before the host start call. */
export interface PendingRoleChild {
    readonly roleId: string;
    /** Callable role name the call used; diagnostics only, never a durable field. */
    readonly role: string;
    readonly persona: string;
}
/** The role composition the role tool mount installs and the executor writes to. */
export interface RoleChildComposition {
    /**
     * Refuse a role call before a child exists when its instructions could not be persisted.
     * @param role - role name used in the diagnostic.
     */
    requirePersistence(role: string): void;
    /**
     * Reserve one child identity before the host start call.
     * @param childId - the identity the start input carries.
     * @param input - durable role identity, callable role name, and the card body.
     */
    reserve(childId: string, input: PendingRoleChild): void;
    /**
     * Drop a reservation whose start never produced a child.
     * @param childId - the reserved identity.
     */
    release(childId: string): void;
    /**
     * Release a child the host published under an identity this plugin could not compose.
     * @param childId - the identity the host published.
     * @param handle - the start handle's release, when the host returned one.
     */
    abandon(childId: string, handle?: () => Promise<void>): Promise<void>;
}
/** Add the role card body as the child's own persona section. */
export declare function installPersonaSection(prompt: SystemPrompt, persona: string): () => void;
/** Route fields a live Agent exposes; the host type marks them readonly while the object stays writable. */
interface WritableRoute {
    provider?: string;
    model?: string;
    reasoningEffort?: string;
}
/**
 * Record the role route on the child's own `AgentOptions`.
 *
 * The host Team creation request carries no per-member route, so the child
 * Agent starts with the Lead's route. Host surfaces read this object rather
 * than the model selection: the Team roster shows it, the image-input gate
 * checks it, and the member's own delegation inherits it. A host that freezes
 * the object is reported and keeps the model selection, which still routes
 * every request.
 * @param agent - the member's live Agent.
 * @param route - the validated route from the creation snapshot.
 * @param diagnose - diagnostic sink for a host that refuses the write.
 * @returns the disposer that restores the inherited values.
 */
export declare function applyRoleRoute(agent: Agent, route: WritableRoute, diagnose: (message: string) => void): () => void;
/** Mint the durable identity one role child runs under. */
export declare function mintRoleChildId(): SessionId;
/**
 * One named refusal for a role child that could not receive its instructions.
 * @param role - role name the refusal names.
 * @param cause - the failure the refusal wraps, when there is one.
 * @returns the error to throw.
 */
export declare function roleInstructionsError(role: string, cause?: unknown): Error;
/**
 * Prove the host published the child identity this call reserved.
 *
 * The durable binding and the in-flight reservation are both keyed by the
 * reserved id. A host that accepts the spec and publishes another identity would
 * leave the child uncomposed while the call reported success, so a mismatch is
 * a named refusal instead.
 * @param role - role name the refusal names.
 * @param reserved - the identity this call reserved.
 * @param returned - the identity the host published.
 * @throws when the two differ.
 */
export declare function requireReservedChild(role: string, reserved: string, returned: string): void;
/** Compose role children from the durable binding or the in-flight reservation. */
export declare class RoleComposition implements RoleChildComposition {
    private readonly ctx;
    private readonly pending;
    private readonly compositions;
    private disposal?;
    constructor(ctx: Context);
    /**
     * Subscribe to child creation; the returned disposer releases every composition.
     * @returns the mount disposer.
     */
    install(): () => void;
    requirePersistence(role: string): void;
    reserve(childId: string, input: PendingRoleChild): void;
    release(childId: string): void;
    /**
     * Release one child the host published under an identity this plugin could not compose.
     *
     * A host that ignores the reserved id leaves a live child with no role
     * instructions. The caller raises the refusal; this method releases exactly that
     * child so it does not stay resident until the parent tears down. The activation
     * line releases through the start handle the caller already holds; the older
     * line keeps the per-child drain member, addressed by the child's own recorded
     * parent. A host that offers neither, or a child with no live parent, is
     * reported and then left to the host's own parent teardown, which still owns it.
     * @param childId - the identity the host published.
     * @param handle - the start handle's release, when the host returned one.
     */
    abandon(childId: string, handle?: () => Promise<void>): Promise<void>;
    private compose;
    /** Compose one child and persist its binding before the host delivers the first prompt. */
    private composeFresh;
    /**
     * Install the section for one child and keep its disposer on the composition map.
     *
     * A child created on the 0.2.0 line carries a descriptor persona the host
     * re-applies into this same layer when it resumes the child on 0.2.1, so the
     * registration collides. Refusing would break exactly the upgrade path this fix
     * targets, so a colliding slot that holds the same instructions counts as
     * already applied: the plugin owns nothing and the child keeps running. A slot
     * that holds different instructions still refuses, because the child would
     * otherwise run under someone else's persona.
     */
    private composeSection;
    /**
     * The section this child's own scope already renders for the persona slot.
     *
     * The interpolate flag travels with the text because the two are one decision: the
     * same raw text means different instructions depending on whether it is rendered
     * literally.
     * @param agent - the live child whose own scope is read.
     * @returns the occupying section, or undefined when the slot is free or unreadable.
     */
    private appliedPersona;
}
export {};
