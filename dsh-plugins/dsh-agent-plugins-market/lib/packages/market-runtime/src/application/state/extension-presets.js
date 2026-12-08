/** Workspace-owned extension presets. Reads do not cache; writers serialize across local host processes. */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize } from 'node:path';
import { withFileLock } from '@deepseek-ai/dsh-atomic-write';
import { writeJsonDocument } from '../../../../market-catalog/src/index.js';
import { parseExtensionIds, parseExtensionName, stripConfigurationParentIds } from '../../../../market-contracts/src/contracts/extension-presets.js';
export class ExtensionPresetError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.code = code;
        this.name = 'ExtensionPresetError';
    }
}
function workspaceKey(workspace) {
    if (!isAbsolute(workspace))
        throw new Error('extension presets require an absolute workspace');
    return normalize(workspace);
}
/** The workspace path is validated and hashed; names and clipboard data never determine a path. */
export function extensionPresetLibraryPath(dataRoot, workspace) {
    return join(dataRoot, 'extension-presets', createHash('sha256').update(workspaceKey(workspace)).digest('hex') + '.json');
}
function record(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        throw new ExtensionPresetError('preset-state-invalid', 'invalid extension preset state');
    return value;
}
function revision(value) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value === Number.MAX_SAFE_INTEGER) {
        throw new ExtensionPresetError('preset-state-invalid', 'invalid extension preset revision');
    }
    return value;
}
function parsePreset(value) {
    const row = record(value);
    if (typeof row.id !== 'string' || row.id === '' || row.id.length > 128 || row.revision === 0) {
        throw new ExtensionPresetError('preset-state-invalid', 'invalid extension preset identity');
    }
    return { id: row.id, revision: revision(row.revision), name: parseExtensionName(row.name), enabledIds: parseExtensionIds(row.enabledIds) };
}
function parseLibrary(value, workspace) {
    if (value === undefined)
        return { revision: 0, defaultPresetId: null, presets: [] };
    const document = record(value);
    if (document.version !== 1 || document.workspace !== workspaceKey(workspace) || !Array.isArray(document.presets) || document.presets.length > 256) {
        throw new ExtensionPresetError('preset-state-invalid', 'invalid workspace extension preset library');
    }
    const presets = document.presets.map(parsePreset);
    if (new Set(presets.map(preset => preset.id)).size !== presets.length || new Set(presets.map(preset => preset.name)).size !== presets.length) {
        throw new ExtensionPresetError('preset-state-invalid', 'duplicate extension preset identity or name');
    }
    const defaultId = document.defaultPresetId;
    if (defaultId !== null && (typeof defaultId !== 'string' || !presets.some(preset => preset.id === defaultId))) {
        throw new ExtensionPresetError('preset-state-invalid', 'extension default refers to a missing preset');
    }
    return { revision: revision(document.revision), defaultPresetId: defaultId, presets };
}
export class ExtensionPresetStore {
    dataRoot;
    constructor(dataRoot) {
        this.dataRoot = dataRoot;
    }
    /** Read current disk state; corruption and access failures reject rather than erasing saved choices. */
    async read(workspace) {
        let text;
        try {
            text = await readFile(extensionPresetLibraryPath(this.dataRoot, workspace), 'utf8');
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return parseLibrary(undefined, workspace);
            throw error;
        }
        try {
            return parseLibrary(JSON.parse(text), workspace);
        }
        catch {
            throw new ExtensionPresetError('preset-state-invalid', 'invalid workspace extension preset library');
        }
    }
    /** Create a named preset at the caller's observed library revision; configuration parents never persist. */
    create(workspace, expectedRevision, input) {
        const parsed = { name: parseExtensionName(input.name), enabledIds: stripConfigurationParentIds(parseExtensionIds(input.enabledIds)) };
        return this.mutate(workspace, expectedRevision, library => {
            if (library.presets.length >= 256)
                throw new Error('workspace extension preset limit reached');
            this.assertName(library, parsed.name);
            library.presets.push({ ...parsed, id: randomUUID(), revision: 1 });
        });
    }
    /** Replace one preset and advance its revision; existing session snapshots are not touched. */
    update(workspace, expectedRevision, id, input) {
        const parsed = { name: parseExtensionName(input.name), enabledIds: stripConfigurationParentIds(parseExtensionIds(input.enabledIds)) };
        return this.mutate(workspace, expectedRevision, library => {
            const preset = this.requirePreset(library, id);
            this.assertName(library, parsed.name, id);
            Object.assign(preset, parsed, { revision: revision(preset.revision) + 1 });
        });
    }
    /** Choose only the default for future sessions. Null captures global choices for new sessions. */
    setDefault(workspace, expectedRevision, id) {
        return this.mutate(workspace, expectedRevision, library => {
            if (id !== null)
                this.requirePreset(library, id);
            library.defaultPresetId = id;
        });
    }
    /** Delete a preset and clear its default pointer atomically; sessions retain their copies. */
    delete(workspace, expectedRevision, id) {
        return this.mutate(workspace, expectedRevision, library => {
            this.requirePreset(library, id);
            library.presets = library.presets.filter(preset => preset.id !== id);
            if (library.defaultPresetId === id)
                library.defaultPresetId = null;
        });
    }
    requirePreset(library, id) {
        const preset = library.presets.find(preset => preset.id === id);
        if (preset === undefined)
            throw new ExtensionPresetError('preset-not-found', 'extension preset no longer exists');
        return preset;
    }
    assertName(library, name, exceptId) {
        if (library.presets.some(preset => preset.name === name && preset.id !== exceptId)) {
            throw new ExtensionPresetError('preset-name-conflict', 'an extension preset with this name already exists');
        }
    }
    async mutate(workspace, expectedRevision, change) {
        revision(expectedRevision);
        const path = extensionPresetLibraryPath(this.dataRoot, workspace);
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        return withFileLock(path, async () => {
            const library = await this.read(workspace);
            if (library.revision !== expectedRevision)
                throw new ExtensionPresetError('preset-conflict', 'extension presets changed; reload before saving');
            change(library);
            library.revision++;
            await writeJsonDocument(path, { version: 1, workspace: workspaceKey(workspace), ...library });
            return library;
        });
    }
}
