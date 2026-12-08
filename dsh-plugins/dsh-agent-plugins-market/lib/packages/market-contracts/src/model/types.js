/**
 * Shared shapes for the dsh-agent-plugins-market Agent Plugins manager.
 *
 * A suite is the portable Agent Plugins package defined by the
 * agent-plugins.org v1.0.0 specification, plus the two dialect layouts this
 * manager normalizes as inputs (Claude Code `.claude-plugin/plugin.json` and
 * Codex `.codex-plugin/plugin.json`). Discovery maps every layout onto this
 * internal shape; runtime injection consumes only the internal shape.
 */
/**
 * Archive URL suffixes with the payload kind each names, longest suffix first
 * so `.tar.gz` wins over `.tar`. Source-kind inference, source-id derivation,
 * and archive extraction all read this one table.
 */
export const ARCHIVE_SUFFIXES = [
    ['.tar.gz', 'targz'],
    ['.tgz', 'targz'],
    ['.zip', 'zip'],
    ['.tar', 'tar']
];
/** The archive suffix `url` ends with, or undefined when it names no known payload. */
function matchArchiveSuffix(url) {
    const clean = url.trim().toLowerCase();
    return ARCHIVE_SUFFIXES.find(([suffix]) => clean.endsWith(suffix));
}
/** Classify an archive URL by extension; undefined when unsupported. */
export function archiveFormatOf(url) {
    return matchArchiveSuffix(url)?.[1];
}
/** Whether a URL points at a downloadable archive. */
export function isArchiveUrl(url) {
    return matchArchiveSuffix(url) !== undefined;
}
/** Drop a trailing archive suffix (`plugin-0.1.zip` → `plugin-0.1`); other values pass through. */
export function stripArchiveSuffix(value) {
    const suffix = matchArchiveSuffix(value)?.[0];
    return suffix === undefined ? value : value.slice(0, -suffix.length);
}
/**
 * Effective acquisition kind of a source: the explicit `kind` wins, the
 * legacy `local` flag maps to `'local'`, archive-shaped URLs infer
 * `'archive'`, and everything else stays `'git'`.
 */
export function resolveSourceKind(source) {
    if (source.local === true || source.kind === 'local')
        return 'local';
    if (source.kind === 'git' || source.kind === 'archive')
        return source.kind;
    return isArchiveUrl(source.url) ? 'archive' : 'git';
}
/** The full set of toggleable surfaces, in display order. */
export const SUITE_SURFACE_KEYS = ['skills', 'mcp', 'hooks', 'commands', 'agents', 'lsp'];
/** Merge user overrides over the enabled default into the effective surface set. */
export function effectiveSurfaces(overrides) {
    return {
        skills: overrides?.skills !== false,
        mcp: overrides?.mcp !== false,
        hooks: overrides?.hooks !== false,
        commands: overrides?.commands !== false,
        agents: overrides?.agents !== false,
        lsp: overrides?.lsp !== false
    };
}
