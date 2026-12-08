/**
 * What a secret-shaped value reads as once it crosses a status or editor
 * boundary. The client compares against it to tell a hidden literal from a
 * value it may show, so the placeholder is one shared constant rather than a
 * string literal on each side.
 */
export const REDACTED_VALUE = '[redacted]';
