import { type UserHookEvent, type UserHookSaveRequest } from '../../../market-contracts/src/contracts/user-hooks.js';
/**
 * Append one hook entry.
 * @param agentsRoot - the Agent layout root the document lives under.
 * @param entry - the event, the command, and an optional matcher.
 * @returns the file the entry landed in.
 */
export declare function appendUserHook(agentsRoot: string, entry: UserHookSaveRequest & {
    event: UserHookEvent;
}): Promise<string>;
