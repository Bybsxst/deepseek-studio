/** The China-route GitHub prefix proxy, no trailing slash. */
const DEFAULT_GITHUB_PROXY = 'https://gh-proxy.com';
/**
 * Resolve the effective region: an explicit choice wins; `auto` follows the
 * interface language — a Chinese-language user defaults to the China route.
 * @param setting - the persisted `downloadRegion` value.
 * @param localePreference - the Host `locale.preference` value, when known.
 */
export function resolveRegion(setting, localePreference) {
    if (setting === 'global' || setting === 'china')
        return setting;
    return localePreference !== undefined && localePreference.toLowerCase().startsWith('zh') ? 'china' : 'global';
}
/**
 * Route a clone URL for the region. Only github.com-family https URLs are
 * proxied — local paths and third-party hosts go through unchanged, as does
 * everything in the global region.
 * @param region - the effective region for this download.
 * @param url - the clone URL.
 * @param env - environment, carrying the `DSH_MARKET_GITHUB_PROXY` escape hatch.
 */
export function githubCloneUrl(region, url, env = process.env) {
    if (region !== 'china')
        return url;
    let host;
    try {
        host = new URL(url).hostname;
    }
    catch {
        return url;
    }
    if (host !== 'github.com' && host !== 'www.github.com')
        return url;
    const override = env['DSH_MARKET_GITHUB_PROXY'];
    const proxy = override !== undefined && override.trim() !== '' ? override.trim().replace(/\/+$/, '') : DEFAULT_GITHUB_PROXY;
    return `${proxy}/${url}`;
}
