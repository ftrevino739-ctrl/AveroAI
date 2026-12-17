import catalogJson from "@/community-worker/catalog.json";

export type CommunityCatalogModel = (typeof catalogJson.models)[number];

const byId = new Map(catalogJson.models.map((model) => [model.id, model]));

export function listCommunityCatalog(): readonly CommunityCatalogModel[] {
  return catalogJson.models;
}

export function findCommunityCatalogModel(modelId: string): CommunityCatalogModel | undefined {
  return byId.get(modelId);
}

export function describeLiveCommunityModel(modelId: string) {
  const known = byId.get(modelId);
  if (!known) {
    return {
      id: modelId,
      name: modelId,
      provider: "Aveiro Community Compute",
      providerId: "community" as const,
      description: "Checkpoint aprobado en el registro. Aveiro no tiene una ficha ampliada para este ID.",
      category: "Open" as const,
      context: "Depende del nodo",
      privacy: "El operador del nodo puede ver el prompt y la respuesta.",
      execution: "single-node",
      license: "Revisada fuera de este catálogo"
    };
  }
  return {
    id: known.id,
    name: known.name,
    provider: "Aveiro Community Compute",
    providerId: "community" as const,
    description: known.description,
    category: "Open" as const,
    context: `${Math.round(known.recommendedContextTokens / 1024)}K recomendado`,
    privacy: known.privacy,
    execution: known.execution,
    license: known.license
  };
}
