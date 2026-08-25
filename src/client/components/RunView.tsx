import { useState } from "react";
import { useLocation } from "wouter";
import { Badge } from "@cloudflare/kumo/components/badge";
import { Loader } from "@cloudflare/kumo/components/loader";
import {
  Globe,
  Handshake,
  ArrowsLeftRight,
  ListChecks,
  Lightbulb,
  EyeSlash,
  WarningCircle,
} from "@phosphor-icons/react";
import { useSynthesis, type PanelView } from "../lib/store";
import { ModelStatusRow } from "./ModelStatusRow";
import { ResponseSheet } from "./ResponseSheet";
import { AnalysisCard } from "./AnalysisCard";
import { SynthesisCard } from "./SynthesisCard";
import { AvatarStack } from "./Avatars";
import type { RunStep } from "../../shared/protocol";

const STEP_RANK = {
  sources: 1,
  analysis: 2,
  result: 3,
  complete: 3,
  error: 3,
} satisfies Record<RunStep, number>;

function StepHeader({ n, label }: { n: number; label: string }) {
  return (
    <div className="mb-3 mt-8 flex items-center gap-3">
      <Badge variant="secondary">STEP {n}/3</Badge>
      <span className="text-xs font-semibold uppercase tracking-wide text-kumo-subtle">{label}</span>
      <span className="h-px flex-1 bg-kumo-line" />
    </div>
  );
}

function PromptHeader() {
  const config = useSynthesis((s) => s.config);
  const [expanded, setExpanded] = useState(false);
  if (!config) return null;
  const long = config.prompt.length > 240;
  const text = expanded || !long ? config.prompt : config.prompt.slice(0, 240) + "…";
  return (
    <div className="rounded-2xl border border-kumo-line bg-kumo-fill/40 px-4 py-3">
      <div className="mb-1.5 flex items-center gap-2">
        <span className="text-sm font-semibold">Prompt</span>
        <Badge variant="secondary">{config.preset}</Badge>
        {config.webSearch && (
          <Badge variant="info">
            <Globe size={11} className="mr-0.5 inline" /> Web Search
          </Badge>
        )}
      </div>
      <p className="whitespace-pre-wrap text-[15px] leading-6 text-kumo-default">{text}</p>
      {long && (
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="mt-1 text-sm text-kumo-link hover:underline"
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

export function RunView() {
  const { step, order, panels, done, total, analysis, counts, synthesis, synthesiserModel, synthesisStreaming, error, phase } =
    useSynthesis();
  const [, navigate] = useLocation();
  const catalog = useSynthesis((s) => s.catalog);
  const [sheetIndex, setSheetIndex] = useState<number | null>(null);

  const panelList: PanelView[] = order.map((id) => panels[id]).filter((p): p is PanelView => Boolean(p));
  const rank = STEP_RANK[step];

  const showAnalysis = rank >= 2;
  const analysisReady = !!counts;
  const showResult = rank >= 3 || synthesis.length > 0 || !!synthesiserModel;

  const synthesiserModelInfo = catalog.find((m) => m.id === synthesiserModel);
  const synthesiserProvider = synthesiserModelInfo?.provider ?? "";
  const synthesiserLabel = synthesiserModelInfo?.name ?? synthesiserModel ?? "Synthesiser";
  const panelProviders = panelList.map((p) => p.provider);

  const counter = `${done}/${total || panelList.length}`;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-8 pb-28">
      <div className="mb-6 flex items-center justify-between">
        <h2 className="text-lg font-semibold">Synthesis</h2>
        <button
          type="button"
          onClick={() => navigate("/")}
          className="rounded-lg border border-kumo-line px-3 py-1.5 text-sm font-medium hover:bg-kumo-fill"
        >
          + New Run
        </button>
      </div>

      <PromptHeader />

      {error && (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-kumo-line bg-kumo-danger-tint/40 px-4 py-3 text-sm text-kumo-danger">
          <WarningCircle size={18} weight="fill" /> {error}
        </div>
      )}

      {/* Step 1 — Sources */}
      <div className="mt-5 flex items-center justify-between">
        <span className="text-[15px] font-medium">
          {rank === 1 && phase === "running" ? "Generating responses…" : "Responses"}
        </span>
        <span className="text-sm text-kumo-subtle">{counter}</span>
      </div>
      <StepHeader n={1} label="Sources" />
      <div className="flex flex-col gap-2">
        {panelList.map((p, i) => (
          <ModelStatusRow key={p.model} panel={p} onClick={() => setSheetIndex(i)} />
        ))}
      </div>

      {/* Step 2 — Analysis */}
      {showAnalysis && (
        <>
          <StepHeader n={2} label="Analysis" />
          {!analysisReady ? (
            <div className="flex items-center gap-3 rounded-xl border border-kumo-line bg-kumo-base px-4 py-4 text-sm">
              <Loader size="sm" />
              <div>
                <div className="font-medium">Spotting contradictions and trade-offs</div>
                <div className="mt-0.5 text-xs text-kumo-subtle">
                  Comparing every response — this can take a moment.
                </div>
              </div>
              <span className="ml-auto">
                <AvatarStack providers={panelProviders} size={20} />
              </span>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <AnalysisCard
                icon={<Handshake size={18} />}
                title="Agreement"
                count={counts!.agreement}
                preview={analysis?.agreement[0]?.point}
              >
                <ul className="flex flex-col gap-2">
                  {analysis?.agreement.map((a, i) => (
                    <li key={i}>
                      <div>{a.point}</div>
                      {a.models.length > 0 && (
                        <div className="mt-0.5 text-xs text-kumo-subtle">{a.models.join(", ")}</div>
                      )}
                    </li>
                  ))}
                </ul>
              </AnalysisCard>

              <AnalysisCard
                icon={<ArrowsLeftRight size={18} />}
                title="Key Differences"
                count={counts!.keyDifferences}
                preview={analysis?.keyDifferences[0]?.topic}
              >
                <ul className="flex flex-col gap-3">
                  {analysis?.keyDifferences.map((d, i) => (
                    <li key={i}>
                      <div className="font-medium">{d.topic}</div>
                      <ul className="mt-1 flex flex-col gap-1">
                        {d.positions.map((p, j) => (
                          <li key={j} className="text-kumo-subtle">
                            <span className="font-medium text-kumo-default">{p.model}:</span> {p.stance}
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </AnalysisCard>

              <AnalysisCard
                icon={<ListChecks size={18} />}
                title="Partial Coverage"
                count={counts!.partialCoverage}
                preview={analysis?.partialCoverage[0]?.point}
              >
                <ul className="flex flex-col gap-2">
                  {analysis?.partialCoverage.map((p, i) => (
                    <li key={i}>
                      <div>{p.point}</div>
                      {p.coveredBy.length > 0 && (
                        <div className="mt-0.5 text-xs text-kumo-subtle">Covered by {p.coveredBy.join(", ")}</div>
                      )}
                    </li>
                  ))}
                </ul>
              </AnalysisCard>

              <AnalysisCard
                icon={<Lightbulb size={18} />}
                title="Unique Insights"
                count={counts!.uniqueInsights}
                preview={analysis?.uniqueInsights[0]?.insight}
              >
                <ul className="flex flex-col gap-2">
                  {analysis?.uniqueInsights.map((u, i) => (
                    <li key={i}>
                      <div>{u.insight}</div>
                      <div className="mt-0.5 text-xs text-kumo-subtle">{u.model}</div>
                    </li>
                  ))}
                </ul>
              </AnalysisCard>

              <AnalysisCard
                icon={<EyeSlash size={18} />}
                title="Blind Spots"
                count={counts!.blindSpots}
                preview={analysis?.blindSpots[0]?.gap}
              >
                <ul className="flex flex-col gap-2">
                  {analysis?.blindSpots.map((b, i) => (
                    <li key={i}>{b.gap}</li>
                  ))}
                </ul>
              </AnalysisCard>
            </div>
          )}
        </>
      )}

      {/* Step 3 — Result */}
      {showResult && (
        <>
          <StepHeader n={3} label="Result" />
          <SynthesisCard
            synthesiserLabel={synthesiserLabel}
            synthesiserProvider={synthesiserProvider}
            panelProviders={panelProviders}
            text={synthesis}
            streaming={synthesisStreaming}
          />
        </>
      )}

      {sheetIndex !== null && (
        <ResponseSheet
          panels={panelList}
          index={sheetIndex}
          onIndex={setSheetIndex}
          onClose={() => setSheetIndex(null)}
        />
      )}
    </div>
  );
}
