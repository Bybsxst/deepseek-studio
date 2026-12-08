/** Agent-owned extension registrations; pending targets prepare data, committed policy authorizes effects. */
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { CatalogPort as Catalog } from '../../catalog-port.js';
import { type ExtensionSelection } from '../../../../market-contracts/src/contracts/extension-presets.js';
import type { Suite } from '../../../../market-contracts/src/model/types.js';
import type { ShellSeam } from '../surfaces/dynamic-context.js';
import { type UserPanelStore } from '../panels/user-panels.js';
import { type HostTranslate } from './host-locale.js';
import type { McpMountFactory } from '../../adapter-contracts.js';
import type { ExtensionMcpTool } from './extension-tool-gates.js';
import type { MenuRowRegistration } from './menu-row-identities.js';
export interface ScopedContributorPorts {
    dataRoot: string;
    catalog: Catalog;
    /** Validated selected projections; may read pending selection during registration, never grants execution. */
    suites?(agent: Agent): Promise<Suite[]>;
    shell: () => ShellSeam | undefined;
    allows(agent: Agent, resourceId: string, suiteId?: string): boolean;
    registrationAllows?(agent: Agent, resourceId: string): boolean;
    /**
     * Creates one MCP mount over the context it is given. The composition root
     * supplies the adapter, so this module never imports a transport package; the
     * agent-scoped mount and the workspace-pooled host bridge both come from it.
     */
    mcpMounts: McpMountFactory;
    /** Production supplies panels; omission supports a skill-provider-only consumer. */
    panels?: {
        commands: UserPanelStore;
        skills?: UserPanelStore;
    };
    t?: HostTranslate;
    /** Plugin-owned root context for workspace-pooled host-compatibility MCP. */
    hostContext?: Context;
}
/**
 * Render the suite instructions as an attributed system prompt section.
 *
 * A system prompt section is already system weight, so it carries no
 * `<system-reminder>` frame: the frame is for content injected as a user turn.
 * It opens with a `##` heading naming the section, then the precedence sentence,
 * then one labelled block per contribution. The label names the suite and what it
 * contributed, so two suites that disagree stay separable and a reader can tell
 * instructions from a startup skill.
 *
 * A suite that contributes both a system prompt and a startup skill renders two
 * blocks rather than one merged body, because the label has to be true of
 * everything beneath it.
 * @param rows - the permitted instruction rows, in registration order.
 * @returns the section text, or an empty string when no suite contributed one.
 */
export declare function agentInstructionSection(rows: ReadonlyArray<{
    parent: string;
    label: string;
    kind: string;
    text: string;
}>): string;
export declare class ScopedExtensionContributors {
    private readonly ports;
    private readonly mounted;
    private readonly hostMcp;
    private readonly hostQueues;
    constructor(ports: ScopedContributorPorts);
    private registrationAllows;
    private registerSkills;
    private attach;
    /** Called inside the session maintenance transaction, before its committed record. */
    reconcile(agent: Agent, selection: ExtensionSelection): Promise<void>;
    private hostOperation;
    private reconcileHostMcp;
    private releaseHostMcp;
    committed(agent: Agent): void;
    /** Invalidate cached summaries and run startup hooks only after the session is durably ready. */
    ready(agent: Agent, source?: string): Promise<void>;
    invalidateAll(): void;
    toolOwnership(agent: Agent): ExtensionMcpTool[];
    registrations(): MenuRowRegistration[];
    dispose(agent: Agent): Promise<void>;
    disposeAll(): Promise<void>;
}
