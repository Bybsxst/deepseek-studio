import { PROJECT_LAYOUTS } from '../model/layouts.js';
export const EXTENSION_TRANSFER_FORMAT = 'dsh-agent-extension-preset';
export const EXTENSION_TRANSFER_MAX_BYTES = 64 * 1024;
const MAX_ENTRIES = 4096;
const ENTRY_ID = /^(market|skills|commands|agents|mcp|lsp|hooks|instructions|outputStyles):.{1,1023}$/u;
export const HOOK_EVENT_HOST_SUPPORT = {
    SessionStart: 'supported',
    UserPromptSubmit: 'supported',
    PreToolUse: 'supported',
    PostToolUse: 'supported',
    PostToolUseFailure: 'supported',
    Stop: 'supported',
    SubagentStart: 'supported',
    SubagentStop: 'supported',
    PreCompact: 'supported-partial',
    SessionEnd: 'supported',
    Notification: 'registered-only',
    PermissionRequest: 'registered-only'
};
const hasControlCharacters = (value) => Array.from(value).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
/**
 * One command hook's individual resource id.
 *
 * A hook is addressed by its declaration position: the event name and the index
 * of the command hook inside that event, counted across matcher groups in
 * declaration order. One definition keeps the inventory row, the session
 * projection and the runtime authorization on the same identity.
 * @param sourceId - the suite's source.
 * @param suiteId - the suite's own id.
 * @param event - the hook event name the declaration groups under.
 * @param index - the hook's zero-based position inside that event's declaration.
 * @returns the preset resource id naming exactly that hook.
 */
export function hookResourceId(sourceId, suiteId, event, index) {
    return 'hooks:' + sourceId + '/' + suiteId + '/' + event + '/' + index;
}
/** Validate and canonicalize a complete selection. Empty means no extension capabilities. */
export function parseExtensionIds(value) {
    if (!Array.isArray(value) || value.length > MAX_ENTRIES || value.some(id => typeof id !== 'string' || !ENTRY_ID.test(id) || hasControlCharacters(id))) {
        throw new Error('invalid extension resource ids');
    }
    return [...new Set(value)].sort();
}
/**
 * Resource ids of suites that are local configuration, never a market offering
 * (the user hooks root and every project native layout). Their parent id is
 * derived from child selection at read time, so it must not persist in a preset
 * or a session selection: a parent id a card cannot render must never be
 * something a caller can select or a copy can carry.
 *
 * The native ids mirror the scanner's naming in market-catalog's native-project
 * scanner (sanitizeId(dirName + '-native') under sourceId 'native'); the
 * sanitizer's rules are restated here because contracts imports nothing outside
 * this package.
 */
export const CONFIGURATION_PARENT_IDS = new Set([
    'market:@user-hooks/user-hooks',
    ...PROJECT_LAYOUTS.map(layout => {
        const raw = layout.dirName.toLowerCase() + '-native';
        return ('market:native/' +
            raw
                .replace(/[^a-z0-9_-]+/g, '-')
                .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '')
                .replace(/-{2,}/g, '-'));
    })
]);
/** Drop configuration-parent ids a copy or a persisted preset must never carry. */
export function stripConfigurationParentIds(ids) {
    return ids.filter(id => !CONFIGURATION_PARENT_IDS.has(id));
}
/** Validate a display name without using it as a filesystem key. */
export function parseExtensionName(value) {
    if (typeof value !== 'string' || value.trim() === '' || value.length > 80 || hasControlCharacters(value)) {
        throw new Error('invalid extension preset name');
    }
    return value.trim();
}
/**
 * Capture once; later preset edits and newly installed resources do not change
 * this selection. Configuration parents are stripped here: the selection a
 * capture publishes is the same data a preset stores and a copy serializes, and
 * a parent no card renders must never enter it.
 */
export function captureExtensionSelection(preset, globalEnabledIds) {
    return {
        presetId: preset?.id ?? null,
        presetName: preset?.name ?? null,
        presetRevision: preset?.revision ?? null,
        modified: false,
        enabledIds: stripConfigurationParentIds(parseExtensionIds(preset?.enabledIds ?? [...globalEnabledIds]))
    };
}
/** Missing state preserves legacy availability. Explicit selections cannot override global unavailability. */
export function selectionAllows(selection, entryId, available = true) {
    return available && (selection === undefined || selection.enabledIds.includes(entryId));
}
/** Serialize a copyable preset; identifiers, revisions, arbitrary object properties and configuration parents are not exported. */
export function serializeExtensionPresetTransfer(preset) {
    const text = JSON.stringify({ format: EXTENSION_TRANSFER_FORMAT, version: 1, name: parseExtensionName(preset.name), enabledIds: stripConfigurationParentIds(parseExtensionIds(preset.enabledIds)) }, null, 2);
    if (new TextEncoder().encode(text).byteLength > EXTENSION_TRANSFER_MAX_BYTES)
        throw new Error('extension preset is too large to copy');
    return text;
}
/** Reject malformed, oversized or future-format clipboard data. Unknown valid ids are retained for import diagnostics. */
export function parseExtensionPresetTransfer(text) {
    if (new TextEncoder().encode(text).byteLength > EXTENSION_TRANSFER_MAX_BYTES)
        throw new Error('extension preset is too large to paste');
    const value = JSON.parse(text);
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        throw new Error('invalid extension preset transfer');
    const record = value;
    if (record.format !== EXTENSION_TRANSFER_FORMAT || record.version !== 1 || Object.keys(record).some(key => !['format', 'version', 'name', 'enabledIds'].includes(key))) {
        throw new Error('unsupported extension preset transfer');
    }
    return { name: parseExtensionName(record.name), enabledIds: stripConfigurationParentIds(parseExtensionIds(record.enabledIds)) };
}
/** Whether a face is one a preset can switch on and off. */
export const TOGGLEABLE_FACES = ['market', 'skills', 'commands', 'agents', 'mcp', 'lsp', 'hooks', 'outputStyles'];
/**
 * The session projection key that carries the committed selection to the client.
 *
 * The composer chip renders from this value, the way the host's own composer chips
 * render from their projections, so the label never waits for a route: it is seeded
 * by the session snapshot and advanced by projection frames.
 */
export const EXTENSION_SELECTION_PROJECTION_KEY = 'marketExtensionSelection';
export const EXTENSION_ROUTES = {
    window: '/api/agent-plugins/extension-presets',
    hooksOverview: '/api/agent-plugins/extension-presets/hooks',
    hookRun: '/api/agent-plugins/extension-presets/hook-run',
    create: '/api/agent-plugins/extension-presets/create',
    update: '/api/agent-plugins/extension-presets/update',
    delete: '/api/agent-plugins/extension-presets/delete',
    default: '/api/agent-plugins/extension-presets/default',
    select: '/api/agent-plugins/extension-presets/select',
    recover: '/api/agent-plugins/extension-presets/recover'
};
