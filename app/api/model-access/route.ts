import { modelAccessCatalog } from "@/lib/model-access-catalog";
import { withBrowserCors } from "@/lib/browser-cors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public, read-only catalogue of model access and deployment policy.
 * This endpoint intentionally does not expose credentials or mark candidates
 * as available for inference. The live chat route remains independent.
 */
async function getModelAccess() {
  return Response.json(
    {
      product: "Aveiro.ai",
      stage: "community-compute-foundation",
      note: "Catalogue metadata only. Candidate models are not connected or available for inference.",
      models: modelAccessCatalog
    },
    {
      headers: {
        "Cache-Control": "public, max-age=300, stale-while-revalidate=600"
      }
    }
  );
}

export const GET = withBrowserCors(getModelAccess);
export const OPTIONS = withBrowserCors(async () => new Response(null, { status: 204 }));
