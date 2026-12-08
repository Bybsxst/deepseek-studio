/** Internal IDs stay opaque to callers; only colliding resource names need qualification. */
export declare function namedAgentRoles<T extends {
    name: string;
}>(entries: readonly T[]): Array<T & {
    callName: string;
}>;
