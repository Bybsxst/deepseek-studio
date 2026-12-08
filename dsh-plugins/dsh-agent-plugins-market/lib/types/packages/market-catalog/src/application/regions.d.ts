/**
 * Download regions for GitHub acquisition, modeled on dshmarket's regions.js:
 * one setting answers "where are you" instead of a row of mirror toggles.
 *
 * The China route proxies github.com clones through a public prefix proxy —
 * `git clone https://gh-proxy.com/https://github.com/owner/repo` — rather
 * than rewriting the hostname, which is what lets one prefix cover clone,
 * fetch, and release downloads without a mapping table per service. Public
 * proxies come and go, so the route carries an environment escape hatch
 * (`DSH_MARKET_GITHUB_PROXY`), and the region itself is a setting the user
 * can flip at any time; sources already cloned keep their proxied origin and
 * follow it on refresh.
 *
 * @module application/regions
 */
import type { DownloadRegionSetting } from '../../../market-contracts/src/contracts/settings.js';
/** The route downloads actually take. */
export type EffectiveRegion = 'global' | 'china';
/**
 * Resolve the effective region: an explicit choice wins; `auto` follows the
 * interface language — a Chinese-language user defaults to the China route.
 * @param setting - the persisted `downloadRegion` value.
 * @param localePreference - the Host `locale.preference` value, when known.
 */
export declare function resolveRegion(setting: DownloadRegionSetting, localePreference: string | undefined): EffectiveRegion;
/**
 * Route a clone URL for the region. Only github.com-family https URLs are
 * proxied — local paths and third-party hosts go through unchanged, as does
 * everything in the global region.
 * @param region - the effective region for this download.
 * @param url - the clone URL.
 * @param env - environment, carrying the `DSH_MARKET_GITHUB_PROXY` escape hatch.
 */
export declare function githubCloneUrl(region: EffectiveRegion, url: string, env?: NodeJS.ProcessEnv): string;
