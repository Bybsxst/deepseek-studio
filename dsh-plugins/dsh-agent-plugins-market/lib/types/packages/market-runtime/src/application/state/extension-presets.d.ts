import { type ExtensionPresetInput, type ExtensionPresetLibrary } from '../../../../market-contracts/src/contracts/extension-presets.js';
export declare class ExtensionPresetError extends Error {
    readonly code: 'preset-conflict' | 'preset-not-found' | 'preset-name-conflict' | 'preset-state-invalid';
    constructor(code: 'preset-conflict' | 'preset-not-found' | 'preset-name-conflict' | 'preset-state-invalid', message: string);
}
/** The workspace path is validated and hashed; names and clipboard data never determine a path. */
export declare function extensionPresetLibraryPath(dataRoot: string, workspace: string): string;
export declare class ExtensionPresetStore {
    private readonly dataRoot;
    constructor(dataRoot: string);
    /** Read current disk state; corruption and access failures reject rather than erasing saved choices. */
    read(workspace: string): Promise<ExtensionPresetLibrary>;
    /** Create a named preset at the caller's observed library revision; configuration parents never persist. */
    create(workspace: string, expectedRevision: number, input: ExtensionPresetInput): Promise<ExtensionPresetLibrary>;
    /** Replace one preset and advance its revision; existing session snapshots are not touched. */
    update(workspace: string, expectedRevision: number, id: string, input: ExtensionPresetInput): Promise<ExtensionPresetLibrary>;
    /** Choose only the default for future sessions. Null captures global choices for new sessions. */
    setDefault(workspace: string, expectedRevision: number, id: string | null): Promise<ExtensionPresetLibrary>;
    /** Delete a preset and clear its default pointer atomically; sessions retain their copies. */
    delete(workspace: string, expectedRevision: number, id: string): Promise<ExtensionPresetLibrary>;
    private requirePreset;
    private assertName;
    private mutate;
}
