import type { ModelCatalogPayload } from '../../../../market-contracts/src/contracts/market.js';
interface ModelCatalogHost {
    get?(name: string): unknown;
}
/** Read providers, model identities, or one exact model's reasoning options with a bounded adapter wait. */
export declare function readModelCatalog(host: ModelCatalogHost, provider?: string, model?: string): Promise<ModelCatalogPayload>;
export {};
