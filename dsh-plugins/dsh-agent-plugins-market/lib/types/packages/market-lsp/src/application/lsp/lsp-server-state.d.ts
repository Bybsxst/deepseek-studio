export declare function lspServerStatePath(dataRoot: string): string;
export declare function loadDisabledLspServers(dataRoot: string): Promise<Set<string>>;
export declare function saveDisabledLspServers(dataRoot: string, disabled: Iterable<string>): Promise<void>;
