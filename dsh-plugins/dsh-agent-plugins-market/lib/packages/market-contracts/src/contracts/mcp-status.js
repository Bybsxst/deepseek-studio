/** Browser-safe MCP status records shared by host aggregation and client rendering. */
/**
 * One MCP row's condition in the shared runtime vocabulary the preset manager
 * and the extension inventory render.
 *
 * The two vocabularies differ in one word: an MCP row is `connecting` while its
 * bridge starts, and the shared record calls that moment `starting`.
 * @param state - the MCP row's own state.
 * @returns the same condition in the shared words.
 */
export function mcpRuntimeState(state) {
    return state === 'connecting' ? 'starting' : state;
}
