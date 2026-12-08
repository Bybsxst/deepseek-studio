/**
 * The host's tool registration contract, named in one place.
 *
 * The bridge hands its tools to the host's registry, so the shapes it hands over are the
 * host's own. This module used to mirror them by hand — the host's `ToolDefinition`,
 * `ToolExecution` and `ToolExecutionResult` written out field by field — and the mirror
 * drifted: the host's result is a discriminated union whose failure variant carries no
 * `value`, and the host's execution context grew the call identity, the parsed arguments
 * and the step admission. A hand-written copy of a discriminated union is exactly what a
 * compiler cannot check, so the drift surfaced only as a cast at the registration seam.
 *
 * The host's shapes are therefore taken from the host — imported TYPE-ONLY, so the market
 * still loads no second copy of the host runtime — and the compiler now checks the
 * bridge's definitions against the host's real contract instead of against a copy of it.
 *
 * What stays written here is the plugin's own side of the seam: the execution facts the
 * bridge reads, and the `ToolHost` it talks to. Both are consumer shapes rather than
 * copies of the host's, and both are checked against the host where it matters: the
 * definition the bridge registers must satisfy the host's `ToolDefinition`.
 *
 * @module runtime/mcp-client/host-contract
 */
export {};
