import { CaretLeft, CaretRight, X } from "@phosphor-icons/react";
import type { PanelView } from "../lib/store";
import { ProviderDot } from "./Avatars";
import { Markdown } from "./Markdown";

interface Props {
  panels: PanelView[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}

// Slide-over showing one panel response in full, with prev/next paging (matches the screenshots).
export function ResponseSheet({ panels, index, onIndex, onClose }: Props) {
  const panel = panels[index];
  if (!panel) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} aria-hidden />
      <div className="relative flex h-full w-full max-w-xl flex-col bg-kumo-base shadow-2xl">
        <div className="flex items-center gap-3 border-b border-kumo-line px-4 py-3">
          <ProviderDot provider={panel.provider} size={22} />
          <div className="flex-1 truncate font-semibold">{panel.label}</div>
          <div className="flex items-center gap-1 text-sm text-kumo-subtle">
            <button
              type="button"
              className="rounded p-1 hover:bg-kumo-fill disabled:opacity-30"
              disabled={index === 0}
              onClick={() => onIndex(index - 1)}
              aria-label="Previous response"
            >
              <CaretLeft size={16} />
            </button>
            <span>
              {index + 1}/{panels.length}
            </span>
            <button
              type="button"
              className="rounded p-1 hover:bg-kumo-fill disabled:opacity-30"
              disabled={index === panels.length - 1}
              onClick={() => onIndex(index + 1)}
              aria-label="Next response"
            >
              <CaretRight size={16} />
            </button>
          </div>
          <button type="button" className="rounded p-1 hover:bg-kumo-fill" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 text-[15px]">
          {panel.error && (
            <div className="mb-3 rounded-lg bg-kumo-danger-tint/50 px-3 py-2 text-sm text-kumo-danger">
              {panel.error}
            </div>
          )}
          <Markdown>{panel.text || "_Waiting for output…_"}</Markdown>
        </div>
      </div>
    </div>
  );
}
