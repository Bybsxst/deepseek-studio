import type { SuiteRouteSessionResolver } from './routes.js';
import { type InstructionLimits } from './application/instructions.js';
/** What the instruction routes need from the composition root. */
export interface InstructionRouteDeps {
    /** The byte caps the host row is configured with. */
    limits: InstructionLimits;
    /**
     * The live-session lookup, shared with the market routes. Absent means every
     * answer is for the process working directory.
     */
    session?: SuiteRouteSessionResolver;
}
/** Mount the instruction routes; returns the disposer releasing them all. */
export declare function mountInstructionRoutes(hostCtx: unknown, deps: InstructionRouteDeps): () => void;
