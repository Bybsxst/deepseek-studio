/**
 * MCP result projection: turn the content blocks an MCP server returns into
 * the host content vocabulary the model sees.
 *
 * Text-like blocks collapse into newline-joined text runs; declared images are
 * decoded, admitted against the live model route, and saved to the durable
 * attachment store. Every refusal — an unsupported media type, a model that
 * does not declare image input, a storage fault — projects the block as text
 * explaining why, and the canonical raw value stays available to programmatic
 * callers in the tool result.
 *
 * Everything here reads an untrusted network payload: the MCP server is an
 * external process and the SDK's declared-required fields may be absent at
 * runtime, so each block is narrowed field by field.
 *
 * @module runtime/mcp-client/projection
 */
import type { ContentBlock } from '@deepseek-ai/dsh-llm';
import type { BridgeExecution, JsonValue, McpResult, ToolHost } from './host-contract.js';
/** Async rich projection staged for one exact execution. */
export interface PreparedProjection {
    /** Canonical MCP value returned by execute before registry materialization. */
    value: McpResult;
    /** Synchronous output.render projection expected before finalization. */
    fallback: ContentBlock[];
    /** Image-enriched or explicit-refusal projection prepared during execute. */
    content: ContentBlock[];
}
/** Whether an untrusted MCP content array contains a declared image block. */
export declare function containsImage(content: JsonValue[]): boolean;
/**
 * Decode, preflight, and durably save one MCP result's ordered image batch.
 * Any refusal projects every image as text while retaining the canonical raw
 * value for programmatic callers.
 */
export declare function prepareImageProjection(host: ToolHost, exec: BridgeExecution, content: JsonValue[], toolName: string): Promise<ContentBlock[]>;
/**
 * Extract text from an MCP content array into a single string.
 * - text blocks: join with '\n'
 * - image/audio/resource blocks: replaced with a placeholder
 *
 * Defensive: fields that the MCP spec declares required (mimeType, text) are
 * guarded with fallbacks because this is a network trust boundary.
 */
export declare function extractText(mcpContent: JsonValue[], toolName: string): string;
