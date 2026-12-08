/**
 * The chain of messages below one error, outermost first, redacted and
 * de-duplicated. A repeated link ends the walk, so a chain that points back at
 * itself cannot loop.
 */
export declare function causeMessages(error: unknown): string[];
