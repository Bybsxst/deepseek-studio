/**
 * Suite output styles: the Markdown files every enabled suite ships.
 *
 * Claude Code delivers a plugin style as a file under `output-styles/`, so the page
 * reads the same text a session would. Nothing runs here: a suite that injects
 * persona text from a SessionStart hook is a hook, and this list never sees it.
 * @module application/output-styles-suites
 */
import type { Suite } from '../../../market-contracts/src/model/types.js';
import type { OutputStyleSuitePort } from '../../../market-runtime/src/index.js';
/** The catalog slice this module reads. */
export interface OutputStyleSuiteCatalog {
    enabledUserSuites(): Promise<Suite[]>;
}
/** What the port needs from the composition root. */
export interface OutputStyleSuiteWiring {
    catalog: OutputStyleSuiteCatalog;
}
/**
 * Build the port the output-style service reads suites through.
 * @param wiring - the catalog that lists the enabled suites.
 * @returns the port.
 */
export declare function createOutputStyleSuitePort(wiring: OutputStyleSuiteWiring): OutputStyleSuitePort;
