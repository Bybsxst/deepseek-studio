/** Latest observation per serverName; a later edge for the same server replaces it. */
const observations = new Map();
/** Live subscribers; a set because a reload can attach a newer monitor first. */
const listeners = new Set();
/**
 * Record one supervisor's current phase.
 * @param observation - the phase, attempt count, and last error at this moment.
 */
export function recordMcpConnection(observation) {
    observations.set(observation.serverName, observation);
    for (const listener of [...listeners]) {
        try {
            listener.observed?.(observation);
        }
        catch {
            // Observers run inside the supervisor's publication path. A failing one
            // must not cost the server its connection or the next observer its edge.
        }
    }
}
/**
 * Forget one server's phase, on bridge disposal.
 * @param serverName - the derived serverName whose bridge went away.
 */
export function forgetMcpConnection(serverName) {
    observations.delete(serverName);
    for (const listener of [...listeners]) {
        try {
            listener.forgotten?.(serverName);
        }
        catch {
            // Same containment as record: publication is not a delivery contract.
        }
    }
}
/**
 * Observe every published edge from now on.
 * @param listener - receives observations and disposals until the returned disposer runs.
 * @returns the disposer removing this listener.
 */
export function observeMcpConnections(listener) {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
/**
 * The live phases, for the status payload.
 * @returns one observation per connected, reconnecting, or stopped server.
 */
export function mcpConnectionSnapshot() {
    return [...observations.values()];
}
