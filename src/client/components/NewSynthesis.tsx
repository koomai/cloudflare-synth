import { useMemo, useState } from "react";
import { Tabs } from "@cloudflare/kumo/components/tabs";
import { Globe, ArrowUp, X } from "@phosphor-icons/react";
import { ModelPicker } from "./ModelPicker";
import { ProviderDot } from "./Avatars";
import { useSynthesis } from "../lib/store";
import type { CatalogModel, Presets, RunConfig } from "../../shared/protocol";

const PRESET_VALUES = ["quality", "budget", "custom"] as const;
type Preset = (typeof PRESET_VALUES)[number];
const isPreset = (value: string): value is Preset => PRESET_VALUES.some((p) => p === value);

interface Selection {
  panel: string[];
  judge: string;
  synthesiser: string;
}

const EMPTY_CUSTOM: Selection = { panel: [], judge: "", synthesiser: "" };

export function NewSynthesis({ catalog, presets }: { catalog: CatalogModel[]; presets: Presets }) {
  const start = useSynthesis((s) => s.start);
  const [preset, setPreset] = useState<Preset>("quality");
  // Custom starts empty and is only filled by editing — clicking the Custom tab never
  // seeds from quality/budget. Once it holds models, switching back to Custom keeps them.
  const [custom, setCustom] = useState<Selection>(EMPTY_CUSTOM);
  const [prompt, setPrompt] = useState("");

  const byId = useMemo(() => new Map(catalog.map((m) => [m.id, m])), [catalog]);
  const nameOf = (id: string) => byId.get(id)?.name ?? id;
  const provOf = (id: string) => byId.get(id)?.provider ?? "";

  // The selection currently shown: a preset's models, or the custom set.
  const view: Selection =
    preset === "custom"
      ? custom
      : {
          panel: presets[preset].panelModels,
          judge: presets[preset].judgeModel,
          synthesiser: presets[preset].synthesiserModel,
        };
  const { panel, judge, synthesiser } = view;

  // Editing any model switches to Custom, seeded from whatever is currently shown.
  function edit(next: Partial<Selection>) {
    setCustom({ ...view, ...next });
    setPreset("custom");
  }

  const canSubmit = prompt.trim().length > 0 && panel.length >= 2 && !!judge && !!synthesiser;

  function submit() {
    if (!canSubmit) return;
    const config: RunConfig = {
      prompt: prompt.trim(),
      panelModels: panel,
      judgeModel: judge,
      synthesiserModel: synthesiser,
      webSearch: false,
      preset,
    };
    void start(config);
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-16 pb-24">
      <div className="mb-7 text-center">
        <h1 className="text-3xl font-semibold tracking-tight">Synth on Cloudflare AI</h1>
        <p className="mt-2 text-kumo-subtle">
          Ask once. Several models answer, a judge compares them, and one synthesises the best into a single response.
        </p>
      </div>

      <div className="rounded-2xl border border-kumo-line bg-kumo-base shadow-sm">
        <div className="border-b border-kumo-line px-4 pt-3 pb-3">
          <Tabs
            variant="segmented"
            size="sm"
            value={preset}
            onValueChange={(p) => {
              if (isPreset(p)) setPreset(p);
            }}
            tabs={[
              { value: "quality", label: "Quality" },
              { value: "budget", label: "Budget (Workers AI)" },
              { value: "custom", label: "Custom" },
            ]}
          />
        </div>

        {/* Panel model chips */}
        <div className="flex flex-wrap items-center gap-2 px-4 pt-3.5">
          {panel.map((id) => (
            <span
              key={id}
              className="inline-flex items-center gap-1.5 rounded-lg border border-kumo-line bg-kumo-fill px-2 py-1 text-sm font-medium"
            >
              <ProviderDot provider={provOf(id)} size={16} />
              {nameOf(id)}
              <button
                type="button"
                className="opacity-50 hover:opacity-100"
                onClick={() => edit({ panel: panel.filter((x) => x !== id) })}
                aria-label={`Remove ${nameOf(id)}`}
              >
                <X size={13} weight="bold" />
              </button>
            </span>
          ))}
          <ModelPicker
            catalog={catalog}
            selected={panel}
            multi
            max={5}
            triggerLabel="Add model"
            onChange={(ids) => edit({ panel: ids })}
          />
        </div>

        {/* Judge + Fuser selectors */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 pt-3 text-sm">
          <div className="flex items-center gap-2">
            <span className="text-kumo-subtle">Judge</span>
            <ModelPicker
              catalog={catalog}
              selected={judge ? [judge] : []}
              triggerLabel={judge ? nameOf(judge) : "Select model"}
              onChange={(ids) => edit({ judge: ids[0] })}
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-kumo-subtle">Synth with</span>
            <ModelPicker
              catalog={catalog}
              selected={synthesiser ? [synthesiser] : []}
              triggerLabel={synthesiser ? nameOf(synthesiser) : "Select model"}
              onChange={(ids) => edit({ synthesiser: ids[0] })}
            />
          </div>
        </div>

        {/* Composer */}
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") submit();
          }}
          placeholder="Ask anything…"
          rows={4}
          className="mt-2 w-full resize-none bg-transparent px-4 py-3 text-[15px] leading-6 outline-none placeholder:text-kumo-subtle"
        />

        {/* Toolbar */}
        <div className="flex items-center justify-between border-t border-kumo-line px-3 py-2.5">
          <button
            type="button"
            disabled
            title="Web search — coming soon"
            className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-kumo-subtle opacity-60"
          >
            <Globe size={16} /> Web Search
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!canSubmit}
            className="inline-flex size-9 items-center justify-center rounded-lg bg-kumo-brand text-white transition-opacity disabled:opacity-40"
            aria-label="Run synthesis"
          >
            <ArrowUp size={18} weight="bold" />
          </button>
        </div>
      </div>

      <p className="mt-3 text-center text-xs text-kumo-subtle">
        {panel.length} panel model{panel.length === 1 ? "" : "s"} · judged by {judge ? nameOf(judge) : "—"} ·
        synthesised by {synthesiser ? nameOf(synthesiser) : "—"} · ⌘↵ to run
      </p>
    </div>
  );
}
