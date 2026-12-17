export type PipelineShard = {
  nodeId: string;
  modelId: string;
  groupId: string;
  layerStart: number;
  layerEnd: number;
  totalLayers: number;
};

export type PipelinePlan = {
  executable: false;
  reason: string;
  coverageComplete: boolean;
  nodeIds: string[];
};

/**
 * Experimental layer-coverage check. It never dispatches tokens.
 * Petals/hivemind is not integrated: it was not verified for the GGUF
 * checkpoints Aveiro can actually serve, and volunteer NAT nodes are not a
 * substitute for a tested pipeline engine.
 */
export function planPipeline(
  shards: readonly PipelineShard[],
  options: { enabled?: boolean } = {}
): PipelinePlan {
  const enabled = options.enabled ?? process.env.AVEIRO_EXPERIMENTAL_PIPELINE === "enabled";
  if (!enabled) {
    return {
      executable: false,
      coverageComplete: false,
      nodeIds: [],
      reason: "La inferencia distribuida está apagada. Aveiro solo ejecuta modelos completos en un nodo."
    };
  }
  if (shards.length < 2) {
    return {
      executable: false,
      coverageComplete: false,
      nodeIds: shards.map((shard) => shard.nodeId),
      reason: "Un grupo de pipeline necesita al menos dos fragmentos contiguos."
    };
  }
  const modelId = shards[0]?.modelId;
  const groupId = shards[0]?.groupId;
  const totalLayers = shards[0]?.totalLayers ?? 0;
  const sameModel = shards.every((shard) =>
    shard.modelId === modelId &&
    shard.groupId === groupId &&
    shard.totalLayers === totalLayers &&
    Number.isInteger(shard.layerStart) &&
    Number.isInteger(shard.layerEnd) &&
    shard.layerStart >= 0 &&
    shard.layerEnd > shard.layerStart &&
    shard.layerEnd <= totalLayers
  );
  if (!sameModel || totalLayers < 2) {
    return {
      executable: false,
      coverageComplete: false,
      nodeIds: [],
      reason: "Los fragmentos no describen el mismo modelo ni capas contiguas válidas."
    };
  }
  const ordered = [...shards].sort((a, b) => a.layerStart - b.layerStart);
  let cursor = 0;
  for (const shard of ordered) {
    if (shard.layerStart !== cursor) {
      return {
        executable: false,
        coverageComplete: false,
        nodeIds: ordered.map((item) => item.nodeId),
        reason: "La cobertura de capas tiene huecos o solapes."
      };
    }
    cursor = shard.layerEnd;
  }
  const coverageComplete = cursor === totalLayers;
  return {
    executable: false,
    coverageComplete,
    nodeIds: coverageComplete ? ordered.map((item) => item.nodeId) : [],
    reason: coverageComplete
      ? "La cobertura de capas está completa, pero Aveiro no ejecuta pipeline parallelism. Petals no está integrado porque no se verificó con los GGUF aprobados. Usa un nodo que cargue el modelo entero."
      : "La cobertura de capas no llega hasta el final del modelo."
  };
}
