/** Drive one checkout through the filter chain, recording every attempt. */
export async function runScanChain(filters, context) {
    const attempts = [];
    const notes = context.notes;
    const run = async (index) => {
        const filter = filters[index];
        if (filter === undefined) {
            // Terminal: the chain must always answer. A checkout that reaches the
            // end declares nothing this manager understands.
            return { kind: 'resolved', suites: [] };
        }
        const productive = (resolution) => resolution.kind === 'resolved' && resolution.suites.length > 0;
        // A filter that delegates has no answer of its own: recording its
        // delegation as an abstention keeps the attempt trace complete.
        let delegated = false;
        const remaining = {
            next: _ctx => {
                delegated = true;
                return run(index + 1);
            }
        };
        const resolution = await filter.doScan(context, remaining);
        // A delegated resolution was already recorded by the inner filter that
        // produced it: mark this filter's delegation and pass the answer through.
        if (delegated) {
            attempts.push({ filter: filter.name, outcome: 'abstain', detail: 'delegated', suiteIds: [] });
            return resolution;
        }
        const hit = productive(resolution);
        attempts.push({
            filter: filter.name,
            outcome: hit ? 'resolved' : 'abstain',
            detail: hit ? `${resolution.suites.length} suite(s)` : resolution.kind === 'abstain' ? resolution.reason : '0 suite(s)',
            suiteIds: hit ? resolution.suites.map(suite => suite.id) : []
        });
        if (!hit) {
            if (resolution.kind === 'abstain') {
                notes.push(`filter "${filter.name}" abstained: ${resolution.reason}`);
            }
            else {
                notes.push(`filter "${filter.name}" recognized the checkout but produced no suites; falling through`);
            }
            // Recognized but unproductive: later strategies still get their chance.
            return run(index + 1);
        }
        return resolution;
    };
    const resolution = await run(0);
    return {
        suites: resolution.kind === 'resolved' ? resolution.suites : [],
        attempts,
        notes,
        ...(context.marketplacePath === undefined ? {} : { marketplacePath: context.marketplacePath }),
        ...(context.bindings === undefined ? {} : { bindings: context.bindings })
    };
}
