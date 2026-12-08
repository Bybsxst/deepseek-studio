/** Claude Code-specific keys this integration intentionally ignores. */
const CC_ONLY_KEYS = new Set(['startupTimeout']);
/** Keys accepted by the normalized spec; anything else is reported as ignored. */
const KNOWN_KEYS = new Set(['command', 'args', 'extensionToLanguage', 'env', 'initializationOptions', 'configuration', ...CC_ONLY_KEYS]);
/** Parse one inline `lspServers` table into normalized specs plus diagnostics. */
export function parseLspServers(raw, errors) {
    if (typeof raw !== 'object' || raw === null) {
        if (raw !== undefined)
            errors.push('lspServers: not an object');
        return {};
    }
    const specs = {};
    for (const [key, value] of Object.entries(raw)) {
        const spec = parseOneServer(key, value, errors);
        if (spec !== undefined)
            specs[key] = spec;
    }
    return specs;
}
function parseOneServer(key, raw, errors) {
    if (typeof raw !== 'object' || raw === null) {
        errors.push(`lspServers.${key}: server entry is not an object`);
        return undefined;
    }
    const record = raw;
    for (const field of Object.keys(record)) {
        if (!KNOWN_KEYS.has(field))
            errors.push(`lspServers.${key}: ignoring unknown field "${field}"`);
    }
    const command = record['command'];
    if (typeof command !== 'string' || command.trim() === '') {
        errors.push(`lspServers.${key}: "command" must be a non-empty string`);
        return undefined;
    }
    const args = record['args'];
    if (args !== undefined && (!Array.isArray(args) || args.some(entry => typeof entry !== 'string'))) {
        errors.push(`lspServers.${key}: "args" must be an array of strings`);
        return undefined;
    }
    const mapping = parseExtensionToLanguage(key, record['extensionToLanguage'], errors);
    if (mapping === undefined)
        return undefined;
    const env = record['env'];
    if (env !== undefined && (typeof env !== 'object' || env === null || Array.isArray(env) || Object.values(env).some(value => typeof value !== 'string'))) {
        errors.push(`lspServers.${key}: "env" must be an object of strings`);
        return undefined;
    }
    return {
        key,
        command,
        args: Array.isArray(args) ? args : [],
        extensionToLanguage: mapping,
        ...(typeof env === 'object' && env !== null && !Array.isArray(env) ? { env: env } : {}),
        ...(record['initializationOptions'] !== undefined ? { initializationOptions: record['initializationOptions'] } : {}),
        ...(record['configuration'] !== undefined ? { configuration: record['configuration'] } : {})
    };
}
/** Normalize and validate `extensionToLanguage`: lowercase leading-dot keys, non-empty ids. */
function parseExtensionToLanguage(key, raw, errors) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        errors.push(`lspServers.${key}: "extensionToLanguage" must be a non-empty object`);
        return undefined;
    }
    const mapping = {};
    for (const [rawExt, languageId] of Object.entries(raw)) {
        const ext = rawExt.toLowerCase();
        const normalized = ext.startsWith('.') ? ext : `.${ext}`;
        if (!/^\.[^.\\/]+$/.test(normalized)) {
            errors.push(`lspServers.${key}: invalid extension "${rawExt}"`);
            return undefined;
        }
        if (typeof languageId !== 'string' || languageId.trim() === '') {
            errors.push(`lspServers.${key}: extension "${normalized}" maps to an empty language id`);
            return undefined;
        }
        // Case-variant spellings of one extension (clangd's `.c`/`.C`) collapse
        // silently: normalization makes them the same key, and the first id wins.
        if (mapping[normalized] !== undefined)
            continue;
        mapping[normalized] = languageId;
    }
    if (Object.keys(mapping).length === 0) {
        errors.push(`lspServers.${key}: "extensionToLanguage" must not be empty`);
        return undefined;
    }
    return mapping;
}
