// Unified model client over the Workers AI binding (`env.AI`).
//
// All model egress goes through `env.AI.run(...)` — an in-process binding that routes both
// `@cf/*` (Workers AI pricing) and third-party `author/model` (Unified Billing) requests through
// AI Gateway, authenticated by the account itself. No API token, no account id, no REST hop.
// (To attach a named AI Gateway for per-run observability, pass a `gateway: { id, metadata }`
// option to `env.AI.run` below — omitted here to keep the config zero-setup.)
//
// `returnRawResponse: true` gives us the raw streaming `Response` so we keep our own SSE parser.
// The universal `/ai/run` path normalises providers, so we no longer special-case Anthropic's
// endpoint; the SSE parser just accepts both the OpenAI (`choices[].delta.content`) and Anthropic
// (`content_block_delta`) chunk shapes. The token-param quirks below are kept defensively.
//   - google/*             -> omit the token cap (Gemini errors when it is present).
//   - openai/gpt-5*, o*    -> use `max_completion_tokens` instead of `max_tokens`.
//   - everything else      -> `max_tokens`.
//   - Streaming may emit non-string delta content -> always coerce to string.

import { z } from "zod";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface GenOptions {
  maxTokens?: number;
  temperature?: number;
  /** Ask the model for a JSON object (OpenAI-compat response_format). */
  json?: boolean;
  signal?: AbortSignal;
}

/** Just the bindings this client needs. `AI` is the Workers AI binding (env.AI). */
export interface GatewayEnv {
  AI: Ai;
}

const DEFAULT_MAX_TOKENS = 4096;

function isGoogle(model: string) {
  return model.startsWith("google/");
}
function isAnthropic(model: string) {
  return model.startsWith("anthropic/");
}
const COMPLETION_TOKENS_MODELS = /^openai\/(gpt-5|o\d)/;
/** OpenAI reasoning / GPT-5 family reject `max_tokens` and need `max_completion_tokens`. */
function needsCompletionTokens(model: string) {
  return COMPLETION_TOKENS_MODELS.test(model);
}

type ChatInputs = {
  stream: true;
  messages: ChatMessage[];
  system?: string;
  max_tokens?: number;
  max_completion_tokens?: number;
  temperature?: number;
  response_format?: { type: "json_object" };
};

/** Build the chat-completions input body with provider-correct token params. */
function buildInputs(model: string, messages: ChatMessage[], opts: GenOptions): ChatInputs {
  const inputs: ChatInputs = { stream: true, messages };
  if (isAnthropic(model)) {
    // Anthropic rejects a `system` role in messages — pass the system prompt separately.
    const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    inputs.messages = messages.filter((m) => m.role !== "system");
    if (system) inputs.system = system;
  }
  const budget = opts.maxTokens ?? DEFAULT_MAX_TOKENS;
  if (isGoogle(model)) {
    // omit token cap — Gemini errors if it is present
  } else if (needsCompletionTokens(model)) {
    inputs.max_completion_tokens = budget;
  } else {
    inputs.max_tokens = budget;
  }
  if (opts.temperature !== undefined && !needsCompletionTokens(model)) {
    inputs.temperature = opts.temperature;
  }
  if (opts.json) inputs.response_format = { type: "json_object" };
  return inputs;
}

const WithMessage = z.object({ message: z.string() }).partial();
// The /ai/run envelope ({ error: [{ message }] } or { errors: [...] }) and the OpenAI shape ({ error: { message } }).
const ErrorEnvelope = z
  .object({
    error: z.union([z.array(WithMessage), WithMessage]),
    errors: z.array(WithMessage),
    message: z.string(),
  })
  .partial();

function envelopeMessage(txt: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(txt);
  } catch {
    return undefined;
  }
  const env = ErrorEnvelope.safeParse(parsed);
  if (!env.success) return undefined;
  const { error, errors, message } = env.data;
  return (Array.isArray(error) ? error[0]?.message : error?.message) ?? errors?.[0]?.message ?? message;
}

async function readError(res: Response): Promise<string> {
  try {
    const txt = await res.text();
    return envelopeMessage(txt) || txt.slice(0, 300) || `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

// Reasoning models (DeepSeek R1, QwQ, …) emit their chain-of-thought inside <think>…</think>
// in the content stream. Strip it so it never reaches the UI, the judge, or persistence.
// Stateful so it works even when a tag is split across stream chunks.
const THINK_TAGS = ["<think>", "<thinking>", "</think>", "</thinking>"];
const OPEN_THINK = /<think(?:ing)?>/i;
const CLOSE_THINK = /<\/think(?:ing)?>/i;

/** How many trailing chars of `buf` could be the start of a (possibly partial) think tag. */
function thinkHoldback(buf: string): number {
  const max = Math.min(buf.length, 11); // len("</thinking>")
  for (let len = max; len > 0; len--) {
    const suf = buf.slice(buf.length - len).toLowerCase();
    if (THINK_TAGS.some((t) => t.startsWith(suf))) return len;
  }
  return 0;
}

function makeThinkStripper() {
  let inThink = false;
  let buf = "";
  function process(): string {
    let out = "";
    for (;;) {
      if (!inThink) {
        const m = buf.match(OPEN_THINK);
        if (m && m.index !== undefined) {
          out += buf.slice(0, m.index);
          buf = buf.slice(m.index + m[0].length);
          inThink = true;
          continue;
        }
        const hold = thinkHoldback(buf);
        out += buf.slice(0, buf.length - hold);
        buf = buf.slice(buf.length - hold);
        return out;
      }
      const m = buf.match(CLOSE_THINK);
      if (m && m.index !== undefined) {
        buf = buf.slice(m.index + m[0].length);
        inThink = false;
        continue;
      }
      buf = buf.slice(buf.length - thinkHoldback(buf)); // drop think content, keep a possible partial close tag
      return out;
    }
  }
  return {
    push(chunk: string): string {
      buf += chunk;
      return process();
    },
    flush(): string {
      const out = inThink ? "" : buf; // if the stream ended mid-think, drop the remainder
      buf = "";
      return out;
    },
  };
}

// OpenAI-compat chunks carry { choices: [{ delta: { content } }] }; Anthropic-native ones carry
// { type: "content_block_delta", delta: { type: "text_delta", text } }. Delta content may be non-string.
const SseChunk = z
  .object({
    choices: z.array(z.object({ delta: z.object({ content: z.unknown() }).partial().optional() })),
    type: z.string(),
    delta: z.object({ type: z.string(), text: z.unknown() }).partial(),
  })
  .partial();
type SseChunk = z.infer<typeof SseChunk>;

function deltaText(chunk: SseChunk): string {
  const compat = chunk.choices?.[0]?.delta?.content;
  if (compat !== undefined && compat !== null && compat !== "") return String(compat);
  if (chunk.type === "content_block_delta" && chunk.delta?.type === "text_delta" && chunk.delta.text) {
    return String(chunk.delta.text);
  }
  return "";
}

/**
 * Stream a chat completion as text deltas via the env.AI binding. Yields incremental text chunks.
 * `returnRawResponse` gives the raw SSE Response; we parse both OpenAI- and Anthropic-shaped chunks.
 * Reasoning <think>…</think> blocks are stripped from the stream.
 */
export async function* streamChat(
  env: GatewayEnv,
  model: string,
  messages: ChatMessage[],
  opts: GenOptions = {},
): AsyncGenerator<string, void, unknown> {
  const res: unknown = await env.AI.run(model, buildInputs(model, messages, opts), {
    returnRawResponse: true,
    signal: opts.signal,
  });
  if (!(res instanceof Response)) throw new Error("AI binding did not return a raw Response");

  if (!res.ok || !res.body) {
    throw new Error(await readError(res));
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const stripper = makeThinkStripper();
  let buf = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      const tail = stripper.flush();
      if (tail) yield tail;
      break;
    }
    buf += decoder.decode(value, { stream: true });

    // SSE frames are newline-separated; events may span chunks.
    let nl: number;
    while ((nl = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let frame: unknown;
      try {
        frame = JSON.parse(data);
      } catch {
        continue;
      }
      const chunk = SseChunk.safeParse(frame);
      if (!chunk.success) continue;
      const text = deltaText(chunk.data);
      if (text) {
        const emit = stripper.push(text);
        if (emit) yield emit;
      }
    }
  }
}

/** Collect a full streamed completion into one string. */
export async function completeChat(
  env: GatewayEnv,
  model: string,
  messages: ChatMessage[],
  opts: GenOptions = {},
): Promise<string> {
  let out = "";
  for await (const chunk of streamChat(env, model, messages, opts)) {
    out += chunk;
  }
  return out;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function errorMessage(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  if (cause instanceof Object && "message" in cause) return String(cause.message);
  return String(cause);
}

export function isTransient(cause: unknown): boolean {
  const msg = errorMessage(cause).toLowerCase();
  if (/\bnot found\b|deprecated|invalid|unsupported|required value|moderation|too long|context length|\b40[0-46]\b/.test(msg)) {
    return false;
  }
  if (/\b(408|409|425|429|5\d\d)\b/.test(msg)) return true;
  return /internal server error|temporar|overload|timeout|timed out|econn|socket|network|fetch failed|unavailable|capacity|rate.?limit|too many requests|try again|aierror/.test(
    msg,
  );
}

/** Run `fn`, retrying transient failures with small backoff. */
export async function withRetry<T>(fn: () => Promise<T>, retries = 1): Promise<T> {
  let last: unknown;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (!isTransient(e) || i === retries) throw e;
      await sleep(300 * (i + 1));
    }
  }
  throw last;
}
