import { DurableObject } from "cloudflare:workers";
import { z } from "zod";
import type { Env } from "../env";
import {
  type ClientMessage,
  type ServerMessage,
  type RunConfig,
  type RunId,
  type RunStep,
  type AnalysisData,
  type AnalysisCounts,
  type SnapshotPanel,
  type LiveSnapshot,
  MIN_PANELISTS,
  MAX_PANELISTS,
  MAX_PROMPT_CHARS,
  isRunId,
} from "../../shared/protocol";
import { streamChat, completeChat, withRetry, isTransient, errorMessage } from "../lib/gateway";
import { displayName } from "../lib/models";
import { panelMessages, judgeMessages, synthesiserMessages, type PanelResult } from "../lib/prompts";
import { parseAnalysis, countsOf, EMPTY_ANALYSIS } from "../lib/schema";
import { persistRun, persistRunStart, discardRun } from "../lib/persist";

// Fast, always-available Workers AI model for generating the short sidebar title.
// Independent of the run's preset so budget runs never need a slow/rate-limited judge for this.
const TITLE_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

/**
 * Validate + normalise a client-sent run config before any model egress. Each panelist is a billed
 * model call, so this is the cost/abuse rail: it caps the fan-out, requires a real prompt and
 * judge/synthesiser, and dedupes panel ids. Throws a user-facing Error on anything unusable.
 */
function validateConfig(raw: RunConfig): RunConfig {
  const prompt = raw.prompt.trim();
  if (!prompt) throw new Error("Prompt is required.");

  const panelModels = [...new Set(raw.panelModels.filter((m) => m.length > 0))];
  if (panelModels.length < MIN_PANELISTS) {
    throw new Error(`Select at least ${MIN_PANELISTS} panel models.`);
  }
  if (panelModels.length > MAX_PANELISTS) {
    throw new Error(`Too many panel models (max ${MAX_PANELISTS}).`);
  }

  const { judgeModel, synthesiserModel, webSearch, preset } = raw;
  if (!judgeModel || !synthesiserModel) {
    throw new Error("Judge and synthesiser models are required.");
  }

  return {
    prompt: prompt.slice(0, MAX_PROMPT_CHARS),
    panelModels,
    judgeModel,
    synthesiserModel,
    webSearch,
    preset,
  };
}

// Wire-shape decoding only; each field falls back to its empty value so validateConfig owns the
// user-facing error messages.
const RunConfigSchema = z.object({
  prompt: z.string().catch(""),
  panelModels: z.array(z.string().catch("")).catch([]),
  judgeModel: z.string().catch(""),
  synthesiserModel: z.string().catch(""),
  webSearch: z.boolean().catch(false),
  preset: z.enum(["quality", "budget", "custom"]).catch("custom"),
}) satisfies z.ZodType<RunConfig>;

const ClientMessageSchema = z.discriminatedUnion("t", [
  z.object({ t: z.literal("start"), config: RunConfigSchema }),
  z.object({ t: z.literal("subscribe") }),
  z.object({ t: z.literal("ping") }),
]) satisfies z.ZodType<ClientMessage>;

// Survives hibernation, unlike instance fields: the run id rides on the socket itself.
const SocketAttachment = z.object({ runId: z.string().refine(isRunId) });

/**
 * One Durable Object per synthesis run. Owns the live state, the WebSocket hub (hibernatable),
 * and drives the fan-out -> judge -> synthesise pipeline, broadcasting progress as it goes.
 *
 * The DO keeps a folded snapshot of the whole run in memory (it stays alive while the pipeline
 * promise is in-flight), so a client that navigates away and reconnects mid-run gets the current
 * state replayed and then continues receiving live deltas.
 */
export class SynthesisRun extends DurableObject<Env> {
  private started = false;
  private done = 0;
  private total = 0;
  // The client-minted run id (the DO's idFromName key). Used for persistence + metadata so the
  // stored id matches what the client uses to reconnect — NOT ctx.id (the hashed DO id).
  private clientRunId?: RunId;

  // ---- Live snapshot state (for reconnecting clients) ----
  private liveConfig?: RunConfig;
  private step: RunStep = "sources";
  private phase: "running" | "complete" | "error" = "running";
  private panels = new Map<string, SnapshotPanel>();
  private order: string[] = [];
  private analysis?: AnalysisData;
  private counts?: AnalysisCounts;
  private synthesisText = "";
  private synthesiserModel?: string;
  private errorMsg?: string;

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    // The run id is the last path segment (/ws/:runId) — the name used in idFromName.
    const seg = decodeURIComponent(new URL(request.url).pathname.split("/").pop() ?? "");
    if (!isRunId(seg)) return new Response("Bad run id", { status: 400 });
    this.clientRunId = seg;
    const pair = new WebSocketPair();
    // Hibernatable: the in-flight pipeline fetch keeps the DO awake during a run; once the run
    // is done the DO can hibernate while the user keeps the tab open.
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ runId: seg });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    let frame: unknown;
    try {
      frame = JSON.parse(raw instanceof ArrayBuffer ? new TextDecoder().decode(raw) : raw);
    } catch {
      return;
    }
    const decoded = ClientMessageSchema.safeParse(frame);
    if (!decoded.success) {
      this.send(ws, { t: "run.error", error: "Malformed message." });
      return;
    }
    const msg: ClientMessage = decoded.data;
    const attachment = SocketAttachment.safeParse(ws.deserializeAttachment());
    const runId = this.clientRunId ?? (attachment.success ? attachment.data.runId : undefined);
    this.clientRunId = runId;
    if (msg.t === "start") {
      if (!this.started) {
        if (!runId) {
          this.send(ws, { t: "run.error", error: "Run id missing." });
          return;
        }
        let config: RunConfig;
        try {
          config = validateConfig(msg.config);
        } catch (e) {
          // Reject before anything is started or billed; the run never goes live.
          this.send(ws, { t: "run.error", error: errorMessage(e) });
          return;
        }
        this.started = true;
        // waitUntil keeps the DO (and its in-memory snapshot) alive for the whole run even after
        // every WebSocket disconnects — so the run keeps going and a reconnecting client can resume.
        this.ctx.waitUntil(this.runSynthesis(runId, config).catch((e) => this.fail(errorMessage(e))));
      } else {
        // A second "start" on an already-running DO is treated as a resubscribe.
        this.sendSnapshot(ws);
      }
    } else if (msg.t === "subscribe") {
      if (this.started) this.sendSnapshot(ws);
      else this.send(ws, { t: "run.notlive" });
    } else if (msg.t === "ping") {
      // keep-alive
    } else {
      // Exhaustiveness: adding a ClientMessage variant without handling it is a compile error.
      const _exhaustive: never = msg;
      return _exhaustive;
    }
  }

  // ---- WebSocket helpers ----
  private send(ws: WebSocket, m: ServerMessage) {
    try {
      ws.send(JSON.stringify(m));
    } catch {
      /* socket gone */
    }
  }

  private broadcast(m: ServerMessage) {
    const s = JSON.stringify(m);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(s);
      } catch {
        /* socket gone */
      }
    }
  }

  private snapshot(config: RunConfig): LiveSnapshot {
    return {
      config,
      step: this.step,
      phase: this.phase,
      panels: this.order.flatMap((id) => {
        const panel = this.panels.get(id);
        return panel ? [panel] : [];
      }),
      done: this.done,
      total: this.total,
      analysis: this.analysis,
      counts: this.counts,
      synthesis: this.synthesisText,
      synthesiserModel: this.synthesiserModel,
      error: this.errorMsg,
    };
  }

  private sendSnapshot(ws: WebSocket) {
    const config = this.liveConfig;
    if (!config) {
      this.send(ws, { t: "run.notlive" });
      return;
    }
    this.send(ws, { t: "run.snapshot", snapshot: this.snapshot(config) });
  }

  private setStep(step: RunStep) {
    this.step = step;
    this.broadcast({ t: "run.step", step });
  }

  private setPanel(model: string, patch: Partial<SnapshotPanel>) {
    const existing: SnapshotPanel = this.panels.get(model) ?? {
      model,
      label: displayName(model),
      state: "waiting",
      text: "",
      preview: "",
    };
    const next = { ...existing, ...patch };
    this.panels.set(model, next);
    if (!this.order.includes(model)) this.order.push(model);
    return next;
  }

  private fail(error: string) {
    this.phase = "error";
    this.errorMsg = error;
    this.broadcast({ t: "run.error", error });
    this.setStep("error");
    if (this.clientRunId) void discardRun(this.env, this.clientRunId);
  }

  private async runSynthesis(runId: RunId, config: RunConfig) {
    const startedAt = Date.now();
    this.liveConfig = config;
    this.total = config.panelModels.length;
    this.done = 0;
    this.phase = "running";

    // Record a placeholder row so the run shows in the history sidebar while in-flight.
    await persistRunStart(this.env, runId, config, startedAt);

    // ---- Stage 1: parallel fan-out ----
    this.setStep("sources");
    for (const model of config.panelModels) {
      this.setPanel(model, { state: "waiting" });
      this.broadcast({ t: "panel.status", model, state: "waiting", done: 0, total: this.total });
    }

    const settled = await Promise.allSettled(
      config.panelModels.map((m) => this.runPanel(m, config.prompt)),
    );
    const ok: PanelResult[] = settled
      .filter((r): r is PromiseFulfilledResult<PanelResult> => r.status === "fulfilled")
      .map((r) => r.value);

    if (ok.length < MIN_PANELISTS) {
      this.fail(`Only ${ok.length} of ${this.total} models succeeded (need at least ${MIN_PANELISTS}).`);
      return;
    }

    // ---- Stage 2: judge (structured, non-streamed) ----
    this.setStep("analysis");
    const analysis = await this.runJudge(config, ok);
    this.analysis = analysis;
    this.counts = countsOf(analysis);
    this.broadcast({ t: "analysis.ready", counts: this.counts, analysis });

    // ---- Stage 3: synthesiser (streamed, retried on transient failures — same model, no swap) ----
    this.setStep("result");
    // Generate the short title in parallel; it's hidden behind the synthesiser's latency.
    const titlePromise = this.makeTitle(config);
    const msgs = synthesiserMessages(config.prompt, ok, JSON.stringify(analysis));
    const model = config.synthesiserModel;
    this.synthesiserModel = model;
    const MAX_ATTEMPTS = 3;
    let synthesis = "";
    let succeeded = false;
    let lastErr: unknown;

    for (let attemptN = 0; attemptN < MAX_ATTEMPTS; attemptN++) {
      synthesis = "";
      this.synthesisText = "";
      // Re-broadcasting synthesis.start resets the result card if a retry restarts the stream.
      this.broadcast({ t: "synthesis.start", model });
      try {
        for await (const chunk of streamChat(this.env, model, msgs, { maxTokens: 8192 })) {
          synthesis += chunk;
          this.synthesisText = synthesis;
          this.broadcast({ t: "synthesis.delta", text: chunk });
        }
        succeeded = true;
        break;
      } catch (e) {
        lastErr = e;
        // Permanent error (bad request) or out of retries → give up; never swap the chosen model.
        if (!isTransient(e) || attemptN === MAX_ATTEMPTS - 1) break;
        await new Promise((r) => setTimeout(r, 300 * (attemptN + 1)));
      }
    }

    if (!succeeded) {
      this.fail(`Synthesiser failed: ${errorMessage(lastErr)}`);
      return;
    }

    const title = await titlePromise;
    const saved = await persistRun(this.env, runId, config, ok, analysis, synthesis, startedAt, title);
    if (!saved) {
      // The result already streamed to any live client, but it isn't in history. Drop the
      // placeholder row from persistRunStart so it doesn't linger in the sidebar as "running".
      console.error("persistRun failed; discarding stale run row", runId);
      void discardRun(this.env, runId);
    }
    this.phase = "complete";
    this.broadcast({ t: "run.complete", synthesiserModel: model });
    this.setStep("complete");
  }

  /** Ask a fast model for a 2–5 word sidebar title. Best-effort; empty on failure. */
  private async makeTitle(config: RunConfig): Promise<string> {
    try {
      const raw = await completeChat(
        this.env,
        TITLE_MODEL,
        [
          { role: "system", content: "You write extremely short, descriptive titles." },
          {
            role: "user",
            content:
              "In 2 to 5 words, write a concise Title Case topic label for this request. " +
              "Reply with ONLY the title — no quotes, no trailing punctuation.\n\n" +
              config.prompt,
          },
        ],
        { maxTokens: 24 },
      );
      return raw
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l.length > 0)
        ?.replace(/^["'`]+|["'`.]+$/g, "")
        .slice(0, 60)
        .trim() ?? "";
    } catch {
      return "";
    }
  }

  private async runPanel(model: string, prompt: string): Promise<PanelResult> {
    const label = displayName(model);
    const t0 = Date.now();
    this.setPanel(model, { state: "thinking" });
    this.broadcast({ t: "panel.status", model, state: "thinking", done: this.done, total: this.total });

    let text = "";
    let first = true;
    try {
      for await (const chunk of streamChat(this.env, model, panelMessages(prompt), { maxTokens: 4096 })) {
        if (first) {
          first = false;
          this.setPanel(model, { state: "generating" });
          this.broadcast({ t: "panel.status", model, state: "generating", done: this.done, total: this.total });
        }
        text += chunk;
        this.setPanel(model, { text });
        this.broadcast({ t: "panel.delta", model, text: chunk });
      }
    } catch (e) {
      const error = errorMessage(e);
      this.setPanel(model, { state: "failed", error });
      this.broadcast({ t: "panel.failed", model, error });
      throw e;
    }

    if (!text.trim()) {
      this.setPanel(model, { state: "failed", error: "Empty response" });
      this.broadcast({ t: "panel.failed", model, error: "Empty response" });
      throw new Error("empty response");
    }

    this.done++;
    const latencyMs = Date.now() - t0;
    const preview = text.slice(0, 240);
    this.setPanel(model, { state: "complete", preview, latencyMs });
    this.broadcast({ t: "panel.status", model, state: "complete", done: this.done, total: this.total });
    this.broadcast({ t: "panel.complete", model, preview, latencyMs });
    return { model, label, text };
  }

  private async runJudge(config: RunConfig, panel: PanelResult[]): Promise<AnalysisData> {
    const msgs = judgeMessages(config.prompt, panel);
    const model = config.judgeModel;
    // response_format json_object is reliable on OpenAI unified models; rely on the prompt elsewhere.
    const json = model.startsWith("openai/");
    try {
      // Retry the chosen judge on transient failures (no model swap). Generous token budget:
      // the analysis JSON is long, and a verbose judge (e.g. kimi) truncates at 4096 → unparseable.
      const raw = await withRetry(() => completeChat(this.env, model, msgs, { maxTokens: 8192, json }), 2);
      let parsed = parseAnalysis(raw);
      if (!parsed) {
        // One repair retry on the same model.
        const repaired = await completeChat(
          this.env,
          model,
          [
            ...msgs,
            { role: "assistant", content: raw.slice(0, 2000) },
            { role: "user", content: "That was not valid JSON. Reply with ONLY the JSON object, nothing else." },
          ],
          { maxTokens: 8192, json },
        );
        parsed = parseAnalysis(repaired);
      }
      if (parsed) return parsed;
    } catch (e) {
      console.error("judge failed", e);
    }
    // Degrade gracefully — the synthesiser still runs, just without structured analysis cards.
    return EMPTY_ANALYSIS;
  }
}
