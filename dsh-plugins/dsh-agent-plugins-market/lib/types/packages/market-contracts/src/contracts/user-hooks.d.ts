/** The routes this contract owns. */
export declare const USER_HOOKS_ROUTES: {
    /** Append one hook entry to the user's hook document. POST. */
    readonly save: "/api/agent-plugins/user-hooks/save";
};
/** The events a hook can attach to, most useful first. */
export declare const USER_HOOK_EVENTS: readonly ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "Stop", "SubagentStart", "SubagentStop", "PreCompact", "SessionEnd"];
/** One event a hook can attach to. */
export type UserHookEvent = (typeof USER_HOOK_EVENTS)[number];
/** One hook entry to append. */
export interface UserHookSaveRequest {
    event: UserHookEvent;
    /** The command the hook runs, exactly as it will be executed. */
    command: string;
    /** Narrow the event to matching tool names, when the event supports it. */
    matcher?: string;
}
/** Bounds one hook request is measured against. */
export declare const USER_HOOK_LIMITS: {
    /** Characters of command one entry may carry. */
    readonly commandChars: 500;
    /** Characters of matcher one entry may carry. */
    readonly matcherChars: 200;
};
