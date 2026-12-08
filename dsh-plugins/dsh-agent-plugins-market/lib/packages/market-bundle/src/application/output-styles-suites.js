/**
 * Build the port the output-style service reads suites through.
 * @param wiring - the catalog that lists the enabled suites.
 * @returns the port.
 */
export function createOutputStyleSuitePort(wiring) {
    return {
        styleFiles: async () => {
            const entries = [];
            for (const suite of await wiring.catalog.enabledUserSuites()) {
                for (const style of suite.styles ?? []) {
                    entries.push({
                        suiteKey: suite.sourceId + '/' + suite.id,
                        suiteName: suite.manifest.name ?? suite.id,
                        name: style.name,
                        description: style.description,
                        body: style.body,
                        file: style.file
                    });
                }
            }
            return entries;
        }
    };
}
