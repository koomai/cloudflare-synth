// Stable color per provider for the avatar dots / chips.
const COLORS = new Map([
  ["OpenAI", "#10a37f"],
  ["Anthropic", "#d97757"],
  ["Google", "#4285f4"],
  ["Meta", "#0866ff"],
  ["xAI", "#111827"],
  ["DeepSeek", "#4d6bfe"],
  ["Qwen", "#6f42c1"],
  ["Alibaba", "#ff6a00"],
  ["Mistral", "#fa5310"],
  ["Moonshot", "#16a085"],
  ["Z.AI", "#0ea5e9"],
  ["NVIDIA", "#76b900"],
  ["IBM", "#1f70c1"],
  ["MiniMax", "#e11d48"],
]);

export function providerColor(provider: string): string {
  return COLORS.get(provider) ?? "#6b7280";
}

export function initialsOf(provider: string): string {
  return (provider || "?").slice(0, 1).toUpperCase();
}
