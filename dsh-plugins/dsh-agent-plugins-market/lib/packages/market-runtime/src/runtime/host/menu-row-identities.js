/**
 * Pair the installed and user-authored entries this plugin owns with the menu
 * rows they appear as.
 *
 * A command whose registration has no panel entry is skipped rather than
 * guessed at: without the panel's own text there is no id to share and no
 * translation to show. A skill the panel lists contributes whatever translation
 * the panel already resolved for it.
 * @param source - the panels to read and the live command registrations to match.
 * @returns one identity per owned menu row.
 */
export async function collectMenuRowIdentities(source) {
    const [skills, commands] = await Promise.all([source.panels.skills.list(), source.panels.commands.list()]);
    const commandsByPanelId = new Map(commands.map(entry => [entry.id ?? entry.name, entry]));
    const identities = [];
    for (const registration of source.commands) {
        const entry = commandsByPanelId.get(registration.id);
        if (entry === undefined)
            continue;
        identities.push({
            source: 'commands',
            name: registration.name,
            id: registration.id,
            authoredName: entry.name,
            ...(entry.description === '' ? {} : { authoredDescription: entry.description })
        });
    }
    for (const entry of skills) {
        identities.push({
            source: 'skills',
            name: entry.name,
            id: entry.id ?? entry.name,
            authoredName: entry.name,
            ...(entry.description === '' ? {} : { authoredDescription: entry.description })
        });
    }
    return identities;
}
