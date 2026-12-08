import { OUTPUT_STYLE_SECTION_NAME, OUTPUT_STYLE_SECTION_ORDER } from '../../../../market-contracts/src/contracts/output-styles.js';
/**
 * Mount the per-agent output-style section.
 *
 * A workspace-less agent gets no section: it has no selection document to read,
 * and inventing one would apply another workspace's style.
 * @param ctx - the context whose `agent/created` and `agent/disposed` events are observed.
 * @param service - the live selection owner.
 * @returns the disposer releasing the subscription and every registration.
 */
export function mountOutputStyleSection(ctx, service) {
    const sections = new Map();
    const workspaceOf = (agent) => {
        const cwd = agent.session?.header?.cwd;
        return typeof cwd === 'string' && cwd !== '' ? cwd : undefined;
    };
    const install = (agent) => {
        if (sections.has(agent))
            return;
        const workspace = workspaceOf(agent);
        if (workspace === undefined)
            return;
        const prompt = agent.ctx.get?.('systemPrompt');
        if (prompt === undefined || typeof prompt.section !== 'function')
            return;
        // `interpolate: false` because a style is authored text: the host would
        // otherwise resolve `{{...}}` inside it and fail assembly on a name it does
        // not know, which a style quoting a prompt variable would trigger.
        sections.set(agent, prompt.section({
            name: OUTPUT_STYLE_SECTION_NAME,
            order: OUTPUT_STYLE_SECTION_ORDER,
            interpolate: false,
            text: () => service.sectionText(workspace)
        }));
    };
    const offCreated = ctx.on('agent/created', async ({ agent }) => {
        const workspace = workspaceOf(agent);
        if (workspace === undefined)
            return;
        try {
            await service.refresh(workspace);
        }
        catch (error) {
            // A selection that cannot be read leaves the prompt without a style. The
            // page reports the failure; a session must still start.
            ctx.logger?.warn?.('[dsh-agent-plugins-market] output style read failed: ' + (error instanceof Error ? error.message : String(error)));
        }
        install(agent);
    });
    const offDisposed = ctx.on('agent/disposed', ({ agent }) => {
        const disposer = sections.get(agent);
        if (disposer === undefined)
            return;
        sections.delete(agent);
        disposer();
    });
    return () => {
        offCreated();
        offDisposed();
        for (const disposer of sections.values())
            disposer();
        sections.clear();
    };
}
