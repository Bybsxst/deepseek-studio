/** Source id the preset record registers under. */
export const PRESET_SOURCE_ID = 'dsh-agent-plugins';
/** Repository the preset record points at. */
export const PRESET_SOURCE_URL = 'https://github.com/Sivan757/dsh-agent-plugins.git';
/** The preset registration, as the market stores it. */
export function presetSourceRef() {
    return { id: PRESET_SOURCE_ID, url: PRESET_SOURCE_URL, kind: 'git' };
}
