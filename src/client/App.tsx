import { lazy, Suspense, useEffect, useState } from "react";
import { useRoute } from "wouter";
import { Loader } from "@cloudflare/kumo/components/loader";
import { Sparkle } from "@phosphor-icons/react";
import { fetchCatalog } from "./lib/api";
import { useSynthesis } from "./lib/store";
import { NewSynthesis } from "./components/NewSynthesis";
import { Sidebar } from "./components/Sidebar";
import type { Presets } from "../shared/protocol";

const RunView = lazy(() => import("./components/RunView").then((m) => ({ default: m.RunView })));

export function App() {
  const phase = useSynthesis((s) => s.phase);
  const catalog = useSynthesis((s) => s.catalog);
  const setCatalog = useSynthesis((s) => s.setCatalog);
  const loadHistory = useSynthesis((s) => s.loadHistory);
  const [presets, setPresets] = useState<Presets | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [historyLoaded, setHistoryLoaded] = useState(false);

  // The URL is the source of truth for which run is open: "/" = composer, "/run/:id" = a run.
  const [match, params] = useRoute("/run/:id");
  const routeId = match ? params.id : null;

  useEffect(() => {
    let cancelled = false;
    fetchCatalog()
      .then(({ models, presets }) => {
        if (cancelled) return;
        setPresets(presets);
        setCatalog(models);
      })
      .catch((e) => !cancelled && setError(String(e.message ?? e)));
    void loadHistory().finally(() => !cancelled && setHistoryLoaded(true));
    return () => {
      cancelled = true;
    };
  }, [setCatalog, loadHistory]);

  // URL -> store: load whatever run the path names. Gated on history so openRun can tell a
  // still-running run (resume over WS) from a completed one (load the persisted copy). Covers
  // the initial load, sidebar clicks, and back/forward — all flow through the address bar.
  useEffect(() => {
    if (!historyLoaded) return;
    const s = useSynthesis.getState();
    if (routeId) {
      if (routeId !== s.activeRunId) void s.openRun(routeId);
    } else if (s.activeRunId || s.phase !== "idle") {
      s.reset();
    }
  }, [routeId, historyLoaded]);

  const loading = (
    <div className="flex items-center justify-center gap-3 pt-32 text-kumo-subtle">
      <Loader /> Loading…
    </div>
  );

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 flex h-13 shrink-0 items-center gap-2 border-b border-kumo-line bg-kumo-base/80 px-4 backdrop-blur">
        <Sparkle size={20} weight="fill" className="text-kumo-brand" />
        <span className="font-semibold">Synth</span>
      </header>

      <div className="flex min-h-0 flex-1">
        <Sidebar open={sidebarOpen} onToggle={() => setSidebarOpen((o) => !o)} />

        <main className="min-w-0 flex-1 overflow-y-auto">
          {error && (
            <div className="mx-auto mt-10 max-w-md rounded-xl border border-kumo-line bg-kumo-danger-tint/40 px-4 py-3 text-center text-sm text-kumo-danger">
              Couldn’t load the model catalog: {error}
            </div>
          )}

          {!error && !presets && loading}

          {presets &&
            (phase === "idle" ? (
              <NewSynthesis catalog={catalog} presets={presets} />
            ) : (
              <Suspense fallback={loading}>
                <RunView />
              </Suspense>
            ))}
        </main>
      </div>
    </div>
  );
}
