import { create } from "zustand";
import type {
  AnalysisCounts,
  AnalysisData,
  CatalogModel,
  PanelState,
  RunConfig,
  RunStep,
  RunSummary,
  ServerMessage,
} from "../../shared/protocol";
import { navigate } from "wouter/use-browser-location";
import {
  createRun,
  fetchHistory,
  fetchRun,
  renameRun as apiRenameRun,
  deleteRun as apiDeleteRun,
  wsUrl,
} from "./api";
import { pathForRun } from "./route";

export interface PanelView {
  model: string;
  label: string;
  provider: string;
  state: PanelState;
  text: string;
  preview: string;
  latencyMs?: number;
  error?: string;
}

export type Phase = "idle" | "running" | "complete" | "error";

interface SynthesisStore {
  catalog: CatalogModel[];
  phase: Phase;
  step: RunStep;
  config?: RunConfig;
  panels: Record<string, PanelView>;
  order: string[];
  done: number;
  total: number;
  analysis?: AnalysisData;
  counts?: AnalysisCounts;
  synthesis: string;
  synthesiserModel?: string;
  synthesisStreaming: boolean;
  error?: string;

  history: RunSummary[];
  activeRunId?: string;

  setCatalog: (c: CatalogModel[]) => void;
  start: (config: RunConfig) => Promise<void>;
  loadHistory: () => Promise<void>;
  openRun: (id: string) => Promise<void>;
  openPersisted: (id: string) => Promise<void>;
  resumeRun: (id: string) => void;
  renameRun: (id: string, title: string) => Promise<void>;
  deleteRun: (id: string) => Promise<void>;
  reset: () => void;
}

// Buffers for delta batching — flushed at ~60ms to keep markdown reparse off the token hot path.
let panelBuf: Record<string, string> = {};
let synthBuf = "";
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let socket: WebSocket | null = null;

/** Close any live socket and clear the delta buffers/timer (without touching store state). */
function teardownConn() {
  if (socket) {
    try {
      socket.close();
    } catch {
      /* noop */
    }
    socket = null;
  }
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  panelBuf = {};
  synthBuf = "";
}

function labelFor(catalog: CatalogModel[], id: string) {
  const m = catalog.find((x) => x.id === id);
  if (m) return { label: m.name, provider: m.provider };
  const rest = id.replace(/^@cf\//, "");
  const slash = rest.indexOf("/");
  return { label: rest.slice(slash + 1) || id, provider: slash === -1 ? "" : rest.slice(0, slash) };
}

export const useSynthesis = create<SynthesisStore>((set, get) => {
  function scheduleFlush() {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      const panelDeltas = panelBuf;
      const synthDelta = synthBuf;
      panelBuf = {};
      synthBuf = "";
      set((s) => {
        const panels = { ...s.panels };
        for (const [model, text] of Object.entries(panelDeltas)) {
          if (panels[model]) panels[model] = { ...panels[model], text: panels[model].text + text };
        }
        return { panels, synthesis: s.synthesis + synthDelta };
      });
    }, 60);
  }

  function apply(msg: ServerMessage) {
    const { catalog } = get();
    switch (msg.t) {
      case "run.step":
        set({ step: msg.step });
        if (msg.step === "complete") {
          set({ phase: "complete", synthesisStreaming: false });
          void get().loadHistory(); // newly-saved run shows up in the sidebar
        }
        if (msg.step === "error") set({ phase: "error" });
        break;
      case "panel.status": {
        set((s) => {
          const existing = s.panels[msg.model];
          const meta = existing ?? { ...labelFor(catalog, msg.model), text: "", preview: "" };
          const order = s.order.includes(msg.model) ? s.order : [...s.order, msg.model];
          return {
            order,
            done: msg.done,
            total: msg.total,
            panels: {
              ...s.panels,
              [msg.model]: { ...meta, model: msg.model, state: msg.state },
            },
          };
        });
        break;
      }
      case "panel.delta":
        panelBuf[msg.model] = (panelBuf[msg.model] ?? "") + msg.text;
        scheduleFlush();
        break;
      case "panel.complete":
        set((s) => {
          const panel = s.panels[msg.model];
          if (!panel) return s;
          return { panels: { ...s.panels, [msg.model]: { ...panel, preview: msg.preview, latencyMs: msg.latencyMs } } };
        });
        break;
      case "panel.failed":
        set((s) => {
          const panel = s.panels[msg.model];
          if (!panel) return s;
          return { panels: { ...s.panels, [msg.model]: { ...panel, state: "failed", error: msg.error } } };
        });
        break;
      case "analysis.ready":
        set({ analysis: msg.analysis, counts: msg.counts });
        break;
      case "synthesis.start":
        set({ synthesiserModel: msg.model, synthesisStreaming: true, synthesis: "" });
        break;
      case "synthesis.delta":
        synthBuf += msg.text;
        scheduleFlush();
        break;
      case "run.complete":
        set({ synthesiserModel: msg.synthesiserModel });
        break;
      case "run.error":
        set({ error: msg.error, phase: "error" });
        void get().loadHistory(); // reconcile: a failed in-flight run is dropped server-side
        break;
      case "run.snapshot": {
        const snap = msg.snapshot;
        const panels: Record<string, PanelView> = {};
        const order: string[] = [];
        for (const p of snap.panels) {
          const { provider } = labelFor(catalog, p.model);
          panels[p.model] = {
            model: p.model,
            label: p.label,
            provider,
            state: p.state,
            text: p.text,
            preview: p.preview,
            latencyMs: p.latencyMs,
            error: p.error,
          };
          order.push(p.model);
        }
        set({
          config: snap.config,
          step: snap.step,
          phase: snap.phase,
          panels,
          order,
          done: snap.done,
          total: snap.total,
          analysis: snap.analysis,
          counts: snap.counts,
          synthesis: snap.synthesis,
          synthesiserModel: snap.synthesiserModel,
          synthesisStreaming: snap.phase === "running" && snap.step === "result",
          error: snap.error,
        });
        break;
      }
      case "run.notlive": {
        // The DO finished/evicted before we subscribed — load the persisted copy instead.
        const id = get().activeRunId;
        teardownConn();
        if (id) void get().openPersisted(id);
        break;
      }
      default: {
        // Exhaustiveness: adding a ServerMessage variant without handling it is a compile error.
        const _exhaustive: never = msg;
        return _exhaustive;
      }
    }
  }

  return {
    catalog: [],
    phase: "idle",
    step: "sources",
    panels: {},
    order: [],
    done: 0,
    total: 0,
    synthesis: "",
    synthesisStreaming: false,
    history: [],

    setCatalog: (c) => set({ catalog: c }),

    async start(config) {
      get().reset();
      set({ phase: "running", config, step: "sources" });
      const runId = await createRun();
      // Optimistically show the in-flight run at the top of the sidebar straight away.
      set((s) => ({
        activeRunId: runId,
        history: [
          {
            id: runId,
            title: "",
            promptPreview: config.prompt.slice(0, 140),
            preset: config.preset,
            panelCount: config.panelModels.length,
            createdAt: Date.now(),
            status: "running" as const,
          },
          ...s.history.filter((r) => r.id !== runId),
        ],
      }));
      // Reflect the new run in the URL (activeRunId is already set, so the route effect no-ops).
      navigate(pathForRun(runId));
      const ws = new WebSocket(wsUrl(runId));
      socket = ws;
      ws.onopen = () => ws.send(JSON.stringify({ t: "start", config }));
      ws.onmessage = (e) => {
        try {
          // SAFETY: frames come only from our own DO, which serialises ServerMessage in send/broadcast.
          apply(JSON.parse(e.data) as ServerMessage);
        } catch {
          /* ignore malformed frame */
        }
      };
      ws.onerror = () => set((s) => (s.phase === "running" ? { error: "Connection error", phase: "error" } : {}));
    },

    async loadHistory() {
      try {
        set({ history: await fetchHistory() });
      } catch {
        /* sidebar stays as-is */
      }
    },

    async renameRun(id, title) {
      const trimmed = title.trim();
      // Optimistic: update the row immediately.
      set((s) => ({
        history: s.history.map((r) => (r.id === id ? { ...r, title: trimmed } : r)),
      }));
      try {
        await apiRenameRun(id, trimmed);
      } catch {
        void get().loadHistory(); // revert to server truth on failure
      }
    },

    async deleteRun(id) {
      set((s) => ({ history: s.history.filter((r) => r.id !== id) }));
      // If the open run was deleted, navigate home; the route effect resets the view.
      if (get().activeRunId === id) navigate(pathForRun(undefined));
      try {
        await apiDeleteRun(id);
      } catch {
        void get().loadHistory();
      }
    },

    async openRun(id) {
      // In-flight runs reconnect to the live DO; finished runs load the persisted copy.
      const entry = get().history.find((r) => r.id === id);
      if (entry?.status === "running") {
        get().resumeRun(id);
      } else {
        await get().openPersisted(id);
      }
    },

    resumeRun(id) {
      teardownConn();
      set({
        phase: "running",
        step: "sources",
        config: undefined,
        activeRunId: id,
        panels: {},
        order: [],
        done: 0,
        total: 0,
        analysis: undefined,
        counts: undefined,
        synthesis: "",
        synthesiserModel: undefined,
        synthesisStreaming: false,
        error: undefined,
      });
      const ws = new WebSocket(wsUrl(id));
      socket = ws;
      ws.onopen = () => ws.send(JSON.stringify({ t: "subscribe" }));
      ws.onmessage = (e) => {
        try {
          // SAFETY: frames come only from our own DO, which serialises ServerMessage in send/broadcast.
          apply(JSON.parse(e.data) as ServerMessage);
        } catch {
          /* ignore malformed frame */
        }
      };
      ws.onerror = () => set((s) => (s.phase === "running" ? { error: "Connection error", phase: "error" } : {}));
    },

    async openPersisted(id) {
      let snap;
      try {
        snap = await fetchRun(id);
      } catch {
        // No completed record (e.g. the run's DO died before finishing, leaving a stale row).
        teardownConn();
        set({
          phase: "error",
          step: "error",
          activeRunId: id,
          error: "This run didn’t finish — it may have been interrupted. Start a new run.",
          panels: {},
          order: [],
          analysis: undefined,
          counts: undefined,
          synthesis: "",
          synthesisStreaming: false,
        });
        void get().loadHistory();
        return;
      }
      teardownConn(); // tear down any live socket/buffers, then hydrate the completed run

      const panels: Record<string, PanelView> = {};
      const order: string[] = [];
      for (const p of snap.panels) {
        const { provider } = labelFor(get().catalog, p.model);
        panels[p.model] = {
          model: p.model,
          label: p.label,
          provider,
          state: "complete",
          text: p.text,
          preview: p.preview,
        };
        order.push(p.model);
      }

      set({
        phase: "complete",
        step: "complete",
        config: snap.config,
        activeRunId: id,
        panels,
        order,
        done: snap.panels.length,
        total: snap.panels.length,
        analysis: snap.analysis,
        counts: snap.counts,
        synthesis: snap.synthesis,
        synthesiserModel: snap.config.synthesiserModel,
        synthesisStreaming: false,
        error: undefined,
      });
    },

    reset() {
      teardownConn();
      set({
        phase: "idle",
        step: "sources",
        config: undefined,
        panels: {},
        order: [],
        done: 0,
        total: 0,
        analysis: undefined,
        counts: undefined,
        synthesis: "",
        synthesiserModel: undefined,
        synthesisStreaming: false,
        error: undefined,
        activeRunId: undefined,
      });
    },
  };
});
