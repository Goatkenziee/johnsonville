/**
 * Provider catalogs: each provider package owns one file here that exports extra
 * models (only served by that provider) and extra routes for existing model ids.
 */
import type { ModelDef, ModelRoute } from "../types";
import { HIGGSFIELD_CATALOG } from "./higgsfield";
import { DIRECT_CATALOG } from "./direct";
import { AUDIO_CATALOG } from "./audio";
import { SELF_HOSTED_CATALOG } from "./self-hosted";

export interface ProviderCatalog {
  models?: ModelDef[];
  routes?: Record<string, ModelRoute[]>;
}

export const PROVIDER_CATALOGS: ProviderCatalog[] = [
  HIGGSFIELD_CATALOG,
  DIRECT_CATALOG,
  AUDIO_CATALOG,
  SELF_HOSTED_CATALOG,
];
