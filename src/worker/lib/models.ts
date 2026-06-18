// Model catalog. Combines the live Workers AI catalog (fetched from the gateway) with a
// curated list of third-party Unified-Billing models, so the picker shows both @cf/ models
// and external providers (OpenAI, Anthropic, Google, etc.).

import type { CatalogModel, RunConfig } from "../../shared/protocol";
import type { GatewayEnv } from "./gateway";

const PROVIDER_LABELS: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  xai: "xAI",
  deepseek: "DeepSeek",
  minimax: "MiniMax",
  alibaba: "Alibaba",
  meta: "Meta",
  mistral: "Mistral",
  mistralai: "Mistral",
  qwen: "Qwen",
  "deepseek-ai": "DeepSeek",
  moonshotai: "Moonshot",
  "zai-org": "Z.AI",
  nvidia: "NVIDIA",
  ibm: "IBM",
  "ibm-granite": "IBM",
};

/** Curated third-party models available via Unified Billing (verified against the gateway catalog). */
const THIRD_PARTY: CatalogModel[] = [
  { id: "openai/gpt-5.5", name: "GPT-5.5", provider: "OpenAI", billing: "unified" },
  { id: "openai/gpt-5", name: "GPT-5", provider: "OpenAI", billing: "unified" },
  { id: "openai/gpt-5-mini", name: "GPT-5 mini", provider: "OpenAI", billing: "unified" },
  { id: "openai/gpt-4.1", name: "GPT-4.1", provider: "OpenAI", billing: "unified" },
  { id: "openai/gpt-4.1-mini", name: "GPT-4.1 mini", provider: "OpenAI", billing: "unified" },
  { id: "openai/o3", name: "o3", provider: "OpenAI", billing: "unified" },
  { id: "anthropic/claude-opus-4.8", name: "Claude Opus 4.8", provider: "Anthropic", billing: "unified" },
  { id: "anthropic/claude-sonnet-4.6", name: "Claude Sonnet 4.6", provider: "Anthropic", billing: "unified" },
  { id: "anthropic/claude-haiku-4.5", name: "Claude Haiku 4.5", provider: "Anthropic", billing: "unified" },
  { id: "google/gemini-3-flash", name: "Gemini 3 Flash", provider: "Google", billing: "unified" },
  { id: "google/gemini-3.1-pro", name: "Gemini 3.1 Pro", provider: "Google", billing: "unified" },
  { id: "google/gemini-2.5-flash", name: "Gemini 2.5 Flash", provider: "Google", billing: "unified" },
  { id: "xai/grok-4.3", name: "Grok 4.3", provider: "xAI", billing: "unified" },
  { id: "deepseek/deepseek-v4-pro", name: "DeepSeek V4 Pro", provider: "DeepSeek", billing: "unified" },
  { id: "alibaba/qwen3-max", name: "Qwen3 Max", provider: "Alibaba", billing: "unified" },
];

function prettyWorkersAiName(id: string): { name: string; provider: string } {
  // "@cf/meta/llama-3.3-70b-instruct-fp8-fast" -> provider Meta, name "Llama 3.3 70B …"
  const rest = id.replace(/^@cf\//, "");
  const [author = rest, ...modelParts] = rest.split("/");
  const provider = PROVIDER_LABELS[author] ?? author;
  let name = modelParts.join("/");
  name = name
    .replace(/-instruct.*/i, "")
    .replace(/-fp8.*/i, "")
    .replace(/-/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
  return { name: name || rest, provider };
}

// Safety/guard and tiny/lora variants that aren't useful as panelists.
const EXCLUDED_MODELS = /guard|lora|1b|3b-instruct|smart-turn/i;

async function fetchWorkersAiModels(env: GatewayEnv): Promise<CatalogModel[]> {
  try {
    // env.AI.models() lists the live Workers AI catalog via the binding — no token/account needed.
    const models = await env.AI.models({ task: "Text Generation", per_page: 100 });
    return (models ?? [])
      .map((m) => m.name)
      .filter((id): id is string => typeof id === "string" && id.startsWith("@cf/"))
      .filter((id) => !EXCLUDED_MODELS.test(id))
      .map((id) => {
        const { name, provider } = prettyWorkersAiName(id);
        return { id, name, provider, billing: "workers-ai" as const };
      });
  } catch {
    return [];
  }
}

/** Human label for a model id, without any network call (for the DO / judge / UI). */
export function displayName(id: string): string {
  const known = THIRD_PARTY.find((m) => m.id === id);
  if (known) return known.name;
  if (id.startsWith("@cf/")) {
    const { name, provider } = prettyWorkersAiName(id);
    return `${name} (${provider})`;
  }
  const slash = id.indexOf("/");
  return slash === -1 ? id : id.slice(slash + 1);
}

export async function getCatalog(env: GatewayEnv): Promise<CatalogModel[]> {
  const workersAi = await fetchWorkersAiModels(env);
  const seen = new Set<string>();
  const all = [...THIRD_PARTY, ...workersAi].filter((m) => {
    if (seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  });
  // Group by provider, providers alphabetical, unified billing first within mixed list.
  return all.sort((a, b) =>
    a.provider === b.provider
      ? a.name.localeCompare(b.name)
      : a.provider.localeCompare(b.provider),
  );
}

/** Preset model selections. "Quality" leans on frontier external models; "Budget" on Workers AI. */
export const PRESETS: Record<"quality" | "budget", Omit<RunConfig, "prompt" | "webSearch" | "preset">> = {
  quality: {
    panelModels: ["openai/gpt-5.5", "google/gemini-3.1-pro", "anthropic/claude-opus-4.8"],
    judgeModel: "openai/gpt-5.5",
    synthesiserModel: "anthropic/claude-opus-4.8",
  },
  budget: {
    // Workers AI models. NOTE: requested "kimi k2.5" doesn't exist in the live catalog;
    // kimi-k2.6 is the closest available Kimi chat model.
    panelModels: [
      "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      "@cf/zai-org/glm-4.7-flash",
      "@cf/openai/gpt-oss-120b",
    ],
    judgeModel: "@cf/moonshotai/kimi-k2.6",
    synthesiserModel: "@cf/moonshotai/kimi-k2.6",
  },
};
