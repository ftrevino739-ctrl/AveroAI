/**
 * Prepared proprietary connectors. They are intentionally inert.
 * Activating one requires a future reviewed change plus Aveiro's own written
 * provider contract. An environment variable must not turn these on.
 */
export type ProprietaryConnector = {
  id: "openai" | "anthropic" | "google" | "xai";
  displayName: string;
  status: "disabled";
  reason: string;
};

const CONNECTORS: readonly ProprietaryConnector[] = [
  {
    id: "openai",
    displayName: "GPT / ChatGPT",
    status: "disabled",
    reason: "Aveiro no tiene un contrato comercial de OpenAI que autorice servir GPT a sus usuarios."
  },
  {
    id: "anthropic",
    displayName: "Claude",
    status: "disabled",
    reason: "Aveiro no tiene acceso comercial de Anthropic. Una suscripción personal de Claude no sirve como backend."
  },
  {
    id: "google",
    displayName: "Gemini",
    status: "disabled",
    reason: "Aveiro no tiene un proyecto Gemini API autorizado. Gemma open-weight se evalúa aparte, en nodos comunitarios."
  },
  {
    id: "xai",
    displayName: "Grok",
    status: "disabled",
    reason: "Aveiro no tiene un acuerdo de inferencia con xAI. Grok no se publica como modelo disponible."
  }
];

export function listProprietaryConnectors(): readonly ProprietaryConnector[] {
  return CONNECTORS;
}

export function activeProprietaryRoutes(): readonly ProprietaryConnector[] {
  return [];
}
