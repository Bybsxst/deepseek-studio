/**
 * LSP configuration validation and the persisted per-server override layer.
 *
 * A suite's own `lspServers` declaration stays source-owned and is never
 * rewritten; the user's replacements live in `lsp-overrides.json` under the
 * plugin data root and are applied on read.
 */
import { join } from 'node:path';
import { readJsonFile, writeJsonDocument } from '../../../../market-catalog/src/index.js';
import { parseLspServers } from '../../../../market-catalog/src/index.js';
import { qualifiedSuiteId } from '../../../../market-catalog/src/index.js';
/** Validate one language-server declaration before it is stored. */
export function validateServerLsp(key, config) {
    const errors = [];
    const server = parseLspServers({ [key]: config }, errors)[key];
    if (server === undefined || errors.length > 0)
        throw new Error(`invalid LSP configuration: ${errors.join('; ')}`);
    return server;
}
/** Public configuration excludes the parser's derived identity. */
export function lspConfig(spec) {
    return Object.fromEntries(Object.entries(spec).filter(([key]) => key !== 'key'));
}
export async function loadLspOverrides(root) {
    const raw = await readJsonFile(join(root, 'lsp-overrides.json'));
    if (typeof raw !== 'object' || raw === null)
        return {};
    return Object.fromEntries(Object.entries(raw).map(([id, config]) => [id, validateServerLsp(id.slice(id.lastIndexOf('/') + 1), config)]));
}
export async function saveLspOverride(root, id, config) {
    const overrides = await loadLspOverrides(root);
    overrides[id] = config;
    await writeJsonDocument(join(root, 'lsp-overrides.json'), Object.fromEntries(Object.entries(overrides).map(([key, value]) => [key, lspConfig(value)])));
}
export async function applyLspOverrides(root, suites) {
    const overrides = await loadLspOverrides(root);
    return suites.map(suite => suite.lsp === undefined
        ? suite
        : {
            ...suite,
            lsp: {
                ...suite.lsp,
                servers: Object.fromEntries(Object.entries(suite.lsp.servers).map(([key, spec]) => [key, overrides[`${qualifiedSuiteId(suite.sourceId, suite.id)}/${key}`] ?? spec]))
            }
        });
}
