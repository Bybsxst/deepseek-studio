import { finalExtension } from '@deepseek-ai/dsh-lsp';
import { scopeChainOf } from '@deepseek-ai/dsh-scope';
/** Keep error-code and identity prefixes stable; suffixes explain recovery without granting permission. */
const DISABLED_SUFFIX = ' — unavailable in this session. Do not retry unchanged; if required, ask the user to check session readiness and enable this resource.';
/**
 * The suffix a session gets while its inventory is merely pending.
 *
 * The capability is not withdrawn, so telling the model to stop retrying and
 * ask the user to enable the resource would be wrong advice: it comes back on
 * its own once the catalog read lands. The stable code rides the text so the
 * two causes are distinguishable wherever the reason is read.
 */
const PENDING_SUFFIX = ' — extension-inventory-pending: this resource is temporarily unavailable while the catalog is re-read. It returns automatically; retry after a moment.';
/**
 * The suffix a session gets while its own selection is still being published.
 *
 * The session has not chosen anything yet, so the capability is not withdrawn:
 * telling the model to ask the user to enable a resource the user already
 * enabled would be wrong advice, and it makes a temporary absence look
 * permanent.
 */
const SELECTION_PENDING_SUFFIX = " — extension-selection-pending: this session's resources are still being prepared. It returns automatically; retry after a moment.";
const INVALID_FILE_PATH_SUFFIX = ' — pass the file_path string of the target file, for example "src/index.ts".';
const NO_PROVIDER_SUFFIX = ' — no mounted LSP provider serves this extension. If required, ask the user to configure one.';
const AMBIGUOUS_PROVIDER_SUFFIX = ' — more than one mounted LSP provider serves this extension. Ask the user to resolve the configuration to exactly one mounted provider before retrying.';
/**
 * Filter inherited extension tools and guard Native/PTC execution using the public rc.2 runtime.
 * Policy errors and unready sessions deny owned capabilities. Project MCP mounts in the agent's
 * own scope must also filter their wanted rows: host restrictions do not hide own-scope tools.
 */
export function attachExtensionToolGates(agent, ownership, policy) {
    const tools = agent.ctx.tools;
    let disposed = false;
    let refreshing = false;
    let deniedNames = '';
    let releaseRestriction;
    const allows = (resource) => {
        try {
            return policy.ready(agent) && policy.allows(agent, resource.resourceId, resource.suiteId);
        }
        catch {
            return false;
        }
    };
    const lspAllowed = () => ownership.lspProviders().some(allows);
    const refresh = () => {
        if (disposed || refreshing)
            return;
        refreshing = true;
        try {
            const ancestors = scopeChainOf(agent).slice(1);
            const deny = new Set(ownership
                .mcpTools()
                .filter(entry => (entry.scope === undefined || ancestors.includes(entry.scope)) && tools.get(entry.name, ancestors[0]) === entry.definition && !allows(entry))
                .map(entry => entry.name));
            if (ownership.ownsLspTool() && tools.get('lsp') !== undefined && !lspAllowed())
                deny.add('lsp');
            const names = [...deny].sort();
            const signature = JSON.stringify(names);
            if (signature === deniedNames)
                return;
            // Publish the signature before restrict/dispose emit unfiltered tools/change notifications.
            deniedNames = signature;
            const previous = releaseRestriction;
            releaseRestriction = names.length === 0 ? undefined : tools.restrict({ deny: names });
            previous?.();
        }
        finally {
            refreshing = false;
        }
    };
    /** Why this session's managed capabilities are denied, when the cause is transient. */
    const denialSuffix = () => {
        let reason;
        try {
            reason = policy.denialReason?.(agent);
        }
        catch {
            reason = undefined;
        }
        if (reason === 'extension-inventory-pending')
            return PENDING_SUFFIX;
        if (reason === 'extension-selection-pending')
            return SELECTION_PENDING_SUFFIX;
        return DISABLED_SUFFIX;
    };
    const releaseGuard = tools.guard(exec => {
        if (exec.agent !== agent)
            return undefined;
        const definition = tools.get(exec.name, agent);
        const owned = ownership.mcpTools().find(entry => entry.definition === definition);
        if (owned !== undefined && !allows(owned))
            return 'extension-resource-disabled: ' + owned.resourceId + denialSuffix();
        if (exec.name !== 'lsp' || !ownership.ownsLspTool() || definition !== tools.get('lsp'))
            return undefined;
        const args = exec.arguments;
        if (typeof args !== 'object' || args === null || !('file_path' in args) || typeof args.file_path !== 'string')
            return 'extension-lsp-route-unavailable: invalid file_path' + INVALID_FILE_PATH_SUFFIX;
        const extension = finalExtension(args.file_path);
        const providers = ownership.lspProviders().filter(provider => provider.extensions.includes(extension));
        if (providers.length === 0)
            return 'extension-lsp-route-unavailable: ' + extension + NO_PROVIDER_SUFFIX;
        if (providers.length > 1)
            return 'extension-lsp-route-unavailable: ' + extension + AMBIGUOUS_PROVIDER_SUFFIX;
        const provider = providers[0];
        return allows(provider) ? undefined : 'extension-resource-disabled: ' + provider.resourceId + denialSuffix();
    });
    const releaseListener = agent.ctx.on('tools/change', refresh);
    try {
        refresh();
    }
    catch (error) {
        releaseListener();
        releaseGuard();
        releaseRestriction?.();
        throw error;
    }
    return {
        refresh,
        dispose() {
            if (disposed)
                return;
            disposed = true;
            releaseListener();
            releaseGuard();
            releaseRestriction?.();
        }
    };
}
