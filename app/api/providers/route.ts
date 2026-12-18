import { COMMUNITY_MODEL_PREFIX } from "@/lib/models";
import { describeLiveCommunityModel } from "@/lib/community-model-catalog";
import { getAvailableCommunityModels } from "@/lib/provider-registry";
import { withBrowserCors } from "@/lib/browser-cors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Aveiro's public catalogue is open-weight/community-compute only.
 * Proprietary APIs and arbitrary custom endpoints are intentionally not
 * surfaced as selectable providers.
 */
async function getProviders() {
  let modelIds: string[] = [];
  let registryAvailable = false;
  try {
    modelIds = await getAvailableCommunityModels();
    registryAvailable = true;
  } catch {
    // An unavailable registry means no models are currently selectable.
  }

  const models = modelIds.map((modelId) => {
    const described = describeLiveCommunityModel(modelId);
    return {
      ...described,
      id: COMMUNITY_MODEL_PREFIX + modelId,
      configured: true
    };
  });

  return Response.json({
    inferencePolicy: "open-weights-community-only",
    providers: [{
      id: "community",
      name: "Aveiro Community Compute",
      configured: registryAvailable && models.length > 0,
      models: models.length
    }],
    models
  }, {
    headers: { "Cache-Control": "no-store" }
  });
}

export const GET = withBrowserCors(getProviders);
export const OPTIONS = withBrowserCors(async () => new Response(null, { status: 204 }));
