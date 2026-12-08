/** The private, versioned discovery document; cached declarations pass the same typed boundary after restart. */
import { z } from 'zod';
import type { DiscoveredSuite } from '../../../market-contracts/src/model/types.js';
/**
 * Bump the document version when discovery semantics or the normalized shape
 * changes. Version 2 stopped treating a package nested inside a resolved suite
 * as another installable suite, so a version 1 index can describe one and must
 * be rediscovered instead of reused.
 */
export declare const SOURCE_INDEX_VERSION = 2;
/** Mutable sources persist routing hints only; their declarations are reparsed before use. */
export declare const sourceBindingsSchema: z.ZodObject<{
    version: z.ZodLiteral<2>;
    identity: z.ZodString;
    routingSignature: z.ZodString;
    marketplacePath: z.ZodOptional<z.ZodString>;
    roots: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        root: z.ZodString;
        entryIndex: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type SourceBindingsDocument = z.infer<typeof sourceBindingsSchema>;
export declare const sourceIndexSchema: z.ZodObject<{
    version: z.ZodLiteral<2>;
    identity: z.ZodString;
    revision: z.ZodOptional<z.ZodString>;
    suites: z.ZodArray<z.ZodType<DiscoveredSuite, unknown, z.core.$ZodTypeInternals<DiscoveredSuite, unknown>>>;
    notes: z.ZodArray<z.ZodString>;
}, z.core.$strict>;
