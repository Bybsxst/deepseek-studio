import { join } from 'node:path';
import { readJsonFile, writeJsonDocument } from '../../../../market-catalog/src/index.js';
export function lspServerStatePath(dataRoot) {
    return join(dataRoot, 'lsp-server-state.json');
}
export async function loadDisabledLspServers(dataRoot) {
    try {
        const value = (await readJsonFile(lspServerStatePath(dataRoot)));
        return new Set(Array.isArray(value?.disabled) ? value.disabled.filter((id) => typeof id === 'string') : []);
    }
    catch {
        return new Set();
    }
}
export async function saveDisabledLspServers(dataRoot, disabled) {
    await writeJsonDocument(lspServerStatePath(dataRoot), { disabled: [...new Set(disabled)].sort() });
}
