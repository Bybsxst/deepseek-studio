import type { OverviewPayload } from '../../../market-contracts/src/contracts/market.js';
import type { SurfaceToggles } from '../../../market-contracts/src/contracts/surface-toggles.js';
/** One configured source as a report reader needs it. */
export interface DiagnosticSource {
    id: string;
    /** The repository a reader recognizes, when the id alone does not say it. */
    display?: string;
    kind: string;
    url: string;
    /** Suites the scan found, and how many of them were installed. */
    suites: number;
    installed: number;
    /** Scanner diagnostics for this source, when it produced any. */
    notes: string[];
}
/** One redacted, machine-readable snapshot of the deployment. */
export interface DiagnosticSnapshot {
    capturedAt: string;
    plugin: {
        version: string;
        userRoot: string;
        dataRoot: string;
    };
    host: {
        node: string;
        platform: string;
        arch: string;
    };
    totals: {
        suites: number;
        installed: number;
        enabled: number;
    };
    surfaces: SurfaceToggles;
    sources: DiagnosticSource[];
    /** Scan notes and source errors, flattened for a reader who wants one list. */
    problems: string[];
}
/** What the snapshot is read from; every member is already needed by the bundle. */
export interface DiagnosticInput {
    version: string;
    userRoot: string;
    dataRoot: string;
    overview(): Promise<OverviewPayload>;
    toggles(): SurfaceToggles;
    now?(): number;
}
/**
 * Read one deployment snapshot.
 * @param input - the live reads the snapshot is built from.
 * @returns the snapshot, with a timestamp in UTC.
 */
export declare function collectDiagnostics(input: DiagnosticInput): Promise<DiagnosticSnapshot>;
/** Render one snapshot as the issue body's deployment section. */
export declare function renderDiagnosticsSection(snapshot: DiagnosticSnapshot | undefined): string;
/** One saved bundle: the report the person wrote plus the state it happened in. */
export interface DiagnosticBundle {
    directory: string;
    reportPath: string;
}
/**
 * Write one report and its snapshot under `<dataRoot>/feedback/<stamp>/`.
 *
 * The directory is per report so a second report never overwrites the evidence
 * of the first, and the two files are separate because a person reads the
 * markdown while a tool reads the JSON.
 * @param dataRoot - the plugin's data root.
 * @param report - the composed report.
 * @param snapshot - the deployment snapshot, when it could be collected.
 * @param now - the capture time used in the directory name.
 * @returns the bundle's directory and report path.
 */
export declare function writeDiagnosticBundle(dataRoot: string, report: {
    title: string;
    description: string;
    expected?: string;
    actual?: string;
}, snapshot: DiagnosticSnapshot | undefined, now?: number): Promise<DiagnosticBundle>;
/**
 * The running artifact's own version.
 *
 * The bundle is one published package whose entry sits at the repository root,
 * while this module lives five directories down in the emitted layout. Reading
 * the nearest `package.json` whose name is this plugin is the one spelling that
 * works from both the source tree and `lib/`.
 * @returns the package version, or `unknown` when no manifest can be read.
 */
export declare function pluginVersion(): string;
