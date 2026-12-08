/**
 * The one system-prompt section an output style contributes, per agent.
 *
 * Registration is per agent scope, never global. A selection belongs to a
 * workspace, each agent runs in one workspace, and a child agent can run in a
 * different one, so a global section would hand a child its parent's style.
 *
 * The section's text provider is synchronous because the host assembles a prompt
 * without awaiting disk reads, so the provider reads the service's cache. That
 * cache is refreshed at mount, on every mutation, on every page read, and each
 * time an agent is created, which is the points at which the selection or the
 * suites behind it can have moved.
 * @module runtime/host/output-style-section
 */
import type { Context } from '@deepseek-ai/cordis';
import type { OutputStyleService } from './output-style-service.js';
/**
 * Mount the per-agent output-style section.
 *
 * A workspace-less agent gets no section: it has no selection document to read,
 * and inventing one would apply another workspace's style.
 * @param ctx - the context whose `agent/created` and `agent/disposed` events are observed.
 * @param service - the live selection owner.
 * @returns the disposer releasing the subscription and every registration.
 */
export declare function mountOutputStyleSection(ctx: Context, service: OutputStyleService): () => void;
