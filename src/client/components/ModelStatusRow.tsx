import { memo } from "react";
import { Loader } from "@cloudflare/kumo/components/loader";
import { CaretRight, CheckCircle, WarningCircle } from "@phosphor-icons/react";
import type { PanelView } from "../lib/store";
import { ProviderDot } from "./Avatars";

const STATE_LABEL = {
  waiting: "Processing",
  thinking: "Thinking",
  generating: "Generating",
  complete: "Complete",
  failed: "Failed",
} satisfies Record<PanelView["state"], string>;

export const ModelStatusRow = memo(function ModelStatusRow({
  panel,
  index,
  onOpen,
}: {
  panel: PanelView;
  index: number;
  onOpen: (index: number) => void;
}) {
  const active = panel.state === "waiting" || panel.state === "thinking" || panel.state === "generating";
  const clickable = panel.text.length > 0 || panel.state === "complete";

  return (
    <button
      type="button"
      onClick={clickable ? () => onOpen(index) : undefined}
      className={`flex w-full items-center gap-3 rounded-xl border border-kumo-line bg-kumo-base px-4 py-3 text-left transition-colors ${
        clickable ? "hover:bg-kumo-fill" : "cursor-default"
      }`}
    >
      <ProviderDot provider={panel.provider} size={22} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold">{panel.label}</div>
        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-kumo-subtle">
          {active && <Loader size="sm" />}
          {panel.state === "complete" && <CheckCircle size={14} weight="fill" className="text-kumo-success" />}
          {panel.state === "failed" && <WarningCircle size={14} weight="fill" className="text-kumo-danger" />}
          <span>{panel.state === "failed" && panel.error ? panel.error : STATE_LABEL[panel.state]}</span>
          {panel.state === "complete" && panel.latencyMs != null && (
            <span className="opacity-60">· {(panel.latencyMs / 1000).toFixed(1)}s</span>
          )}
        </div>
      </div>
      {clickable && <CaretRight size={16} className="flex-none opacity-40" />}
    </button>
  );
});
