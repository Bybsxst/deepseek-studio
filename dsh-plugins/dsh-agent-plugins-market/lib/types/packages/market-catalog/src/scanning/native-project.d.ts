import type { DiscoveredSuite, SuiteDimension } from '../../../market-contracts/src/model/types.js';
import { type ProjectLayout } from '../../../market-contracts/src/model/layouts.js';
/**
 * Project-local directory conventions, in precedence order. Each entry maps
 * one agent convention onto the content subdirectories it owns.
 */
export declare const NATIVE_PROJECT_DIRS: readonly NativeProjectDir[];
export type NativeProjectDir = ProjectLayout;
/**
 * Discover native project-layout suites under a project root. Each
 * convention directory that carries content becomes one synthetic suite;
 * empty or absent directories contribute nothing.
 */
export declare function discoverNativeProjectSuites(projectRoot: string, dimension: SuiteDimension): Promise<DiscoveredSuite[]>;
