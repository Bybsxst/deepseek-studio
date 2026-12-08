/** Identifies this plugin's bounded waits inside a timeout reason. */
export declare const MARKET_DEADLINE_CODE = "MARKET_DEADLINE";
/**
 * Default how long a switch request waits for the mount pass it scheduled.
 *
 * A switch is durable once its policy write lands, and the pass it triggers
 * mounts and unmounts servers over the network or as child processes. One
 * server that spends its whole startup budget would otherwise hold the switch
 * for that budget. The pass keeps running past this budget, and a value this
 * small still covers a pass over a handful of healthy servers.
 */
export declare const SWITCH_SETTLE_MS = 1000;
/**
 * Resolve a caller's switch budget, the one explicit step from configuration to
 * the value in force.
 *
 * A profile may tune how long it makes someone wait, and `0` is the meaningful
 * extreme: the switch answers as soon as its write lands and never waits for a
 * mount. Anything else must be a finite non-negative number of milliseconds, so
 * a typo fails loud here instead of turning into an accidental endless wait.
 * @param value - the configured budget, or `undefined` to keep the default.
 * @returns the budget in milliseconds, in force for this deployment.
 */
export declare function resolveSwitchSettleMs(value: number | undefined): number;
/**
 * Resolve `true` once `work` settles, or `false` when `deadlineMs` elapses.
 *
 * A rejection counts as settled: this helper only reports timing, so callers
 * that need the failure attach their own handler to `work`.
 *
 * A non-positive wait means "do not wait": the answer is simply whether the
 * work had already settled. That is deliberately not the host primitive's own
 * reading of a non-positive timeout, which is "arm no timer at all" — the floor
 * below keeps the two from collapsing into opposite behaviors.
 * @param work - the work to wait for; it is never cancelled, only stopped being awaited.
 * @param deadlineMs - how long to wait, in milliseconds.
 * @returns whether the work settled before the deadline.
 */
export declare function settlesWithin(work: Promise<unknown>, deadlineMs: number): Promise<boolean>;
