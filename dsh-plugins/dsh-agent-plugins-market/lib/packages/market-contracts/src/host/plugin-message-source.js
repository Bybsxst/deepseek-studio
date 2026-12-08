/** Build the source for one follow-up message; fresh per message, no shared state. */
export function pluginMarketSource() {
    return { kind: 'plugin-market', form: 'instructions' };
}
/**
 * Build the source for one connection-health notice.
 * @param summary - the one-line account the reader sees without expanding the row.
 * @returns a fresh source value; no shared state.
 */
export function pluginMarketHealthSource(summary) {
    return { kind: 'plugin-market-mcp', form: 'notice', summary };
}
