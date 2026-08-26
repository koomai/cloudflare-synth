// Wire protocol + shared domain types, imported by both the Worker (DO) and the React client.

export type Preset = "quality" | "budget" | "custom";

export type RunId = string & { readonly __brand: "RunId" };

// Run ids are server-minted UUIDs; anything else must not reach R2 keys or the DO name.
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isRunId = (id: string): id is RunId => RUN_ID.test(id);

export type RunStep = "sources" | "analysis" | "result" | "complete" | "error";

export type PanelState =
  | "waiting"
  | "thinking"
  | "generating"
  | "complete"
  | "failed";

/** A model the user can pick from the AI Gateway catalog. */
export interface CatalogModel {
  /** Model id as sent to the gateway, e.g. "openai/gpt-4.1" or "@cf/meta/llama-3.3-70b-instruct-fp8-fast". */
  id: string;
  /** Friendly display name, e.g. "GPT-4.1". */
  name: string;
  /** Provider/author, e.g. "OpenAI", "Google", "Meta". */
  provider: string;
  /** "unified" = third-party billed via Unified Billing; "workers-ai" = @cf/ model. */
  billing: "unified" | "workers-ai";
}

/** Config the client sends to create a run. */
export interface RunConfig {
  prompt: string;
  panelModels: string[];
  judgeModel: string;
  synthesiserModel: string;
  webSearch: boolean;
  preset: Preset;
}

export type PresetConfig = Pick<RunConfig, "panelModels" | "judgeModel" | "synthesiserModel">;

/** Curated model selections offered by the server. */
export type Presets = Record<Exclude<Preset, "custom">, PresetConfig>;

/** Counts that drive the Step-2 analysis cards. Derived from array lengths, never from the model. */
export interface AnalysisCounts {
  agreement: number;
  keyDifferences: number;
  partialCoverage: number;
  uniqueInsights: number;
  blindSpots: number;
}

export interface AnalysisData {
  agreement: { point: string; models: string[] }[];
  keyDifferences: { topic: string; positions: { model: string; stance: string }[] }[];
  partialCoverage: { point: string; coveredBy: string[] }[];
  uniqueInsights: { insight: string; model: string }[];
  blindSpots: { gap: string }[];
}

/** One row in the history sidebar. */
export interface RunSummary {
  id: string;
  /** User-set or auto-generated title; empty if neither. */
  title: string;
  promptPreview: string;
  preset: Preset;
  panelCount: number;
  createdAt: number;
  /** "running" = still in-flight (resume via WebSocket); "complete" = persisted. */
  status: "running" | "complete";
}

/** A panelist's state inside a live snapshot. */
export interface SnapshotPanel {
  model: string;
  label: string;
  state: PanelState;
  text: string;
  preview: string;
  latencyMs?: number;
  error?: string;
}

/** Full current state of an in-flight run, sent to a socket that reconnects mid-run. */
export interface LiveSnapshot {
  config: RunConfig;
  step: RunStep;
  phase: "running" | "complete" | "error";
  panels: SnapshotPanel[];
  done: number;
  total: number;
  analysis?: AnalysisData;
  counts?: AnalysisCounts;
  synthesis: string;
  synthesiserModel?: string;
  error?: string;
}

/** Full saved run, used to rehydrate the results view from a sidebar click. */
export interface RunSnapshot {
  runId: string;
  config: RunConfig;
  panels: { model: string; label: string; text: string; preview: string }[];
  analysis: AnalysisData;
  counts: AnalysisCounts;
  synthesis: string;
}

// ---- Server -> client messages ----
export type ServerMessage =
  | { t: "run.step"; step: RunStep }
  | { t: "panel.status"; model: string; state: PanelState; done: number; total: number }
  | { t: "panel.delta"; model: string; text: string }
  | {
      t: "panel.complete";
      model: string;
      preview: string;
      latencyMs: number;
    }
  | { t: "panel.failed"; model: string; error: string }
  | { t: "analysis.ready"; counts: AnalysisCounts; analysis: AnalysisData }
  | { t: "synthesis.start"; model: string }
  | { t: "synthesis.delta"; text: string }
  | { t: "run.complete"; synthesiserModel: string }
  | { t: "run.error"; error: string }
  // Full current state, sent to a socket that (re)subscribes to an in-flight run.
  | { t: "run.snapshot"; snapshot: LiveSnapshot }
  // The DO has no live run for this id (already finished/evicted) — client should load the persisted copy.
  | { t: "run.notlive" };

// ---- Client -> server messages ----
export type ClientMessage =
  | { t: "start"; config: RunConfig }
  // Reconnect to an already-running run and receive a snapshot + live deltas.
  | { t: "subscribe" }
  | { t: "ping" };

export const MIN_PANELISTS = 2;
/** Safety rail on fan-out: each panelist is a billed model call, so cap how many a run can request. */
export const MAX_PANELISTS = 6;
/** Defensive cap on prompt size sent to every panelist. */
export const MAX_PROMPT_CHARS = 32_000;
