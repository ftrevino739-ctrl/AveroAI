export const COMMUNITY_MODEL_PREFIX = "aveiro-community:";

/**
 * Public inference is community-node only. Proprietary connectors stay in
 * lib/proprietary-connectors.ts and are not selectable from this list.
 */
export type ProviderId = "community";
export type ModelInfo = {
  id: string;
  name: string;
  provider: string;
  providerId: ProviderId;
  description: string;
  category: "Frontier" | "Fast" | "Open";
  context: string;
  privacy?: string;
  execution?: string;
  license?: string;
};
export const models: ModelInfo[] = [];
