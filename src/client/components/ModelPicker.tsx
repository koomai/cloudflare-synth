import { useEffect, useRef, useState, useMemo } from "react";
import { Badge } from "@cloudflare/kumo/components/badge";
import { CaretDown, MagnifyingGlass, Check, Plus } from "@phosphor-icons/react";
import type { CatalogModel } from "../../shared/protocol";
import { ProviderDot } from "./Avatars";

interface Props {
  catalog: CatalogModel[];
  /** Currently-selected ids (one for single, many for multi). */
  selected: string[];
  multi?: boolean;
  /** Max selections for multi mode. */
  max?: number;
  triggerLabel: string;
  onChange: (ids: string[]) => void;
}

export function ModelPicker({ catalog, selected, multi, max = 5, triggerLabel, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const groups = useMemo(() => {
    const needle = q.toLowerCase();
    const by = new Map<string, CatalogModel[]>();
    for (const m of catalog) {
      if (
        !m.name.toLowerCase().includes(needle) &&
        !m.provider.toLowerCase().includes(needle) &&
        !m.id.toLowerCase().includes(needle)
      ) {
        continue;
      }
      const group = by.get(m.provider);
      if (group) group.push(m);
      else by.set(m.provider, [m]);
    }
    return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [catalog, q]);

  function toggle(id: string) {
    if (multi) {
      if (selected.includes(id)) onChange(selected.filter((x) => x !== id));
      else if (selected.length < max) onChange([...selected, id]);
    } else {
      onChange([id]);
      setOpen(false);
    }
  }

  return (
    <div className="relative inline-block" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-kumo-line px-2.5 py-1.5 text-sm font-medium text-kumo-default hover:bg-kumo-fill transition-colors"
      >
        {multi ? <Plus size={14} weight="bold" /> : null}
        {triggerLabel}
        <CaretDown size={12} weight="bold" className="opacity-60" />
      </button>

      {open && (
        <div className="absolute left-0 z-50 mt-1.5 w-80 overflow-hidden rounded-xl border border-kumo-line bg-kumo-base shadow-lg">
          <div className="flex items-center gap-2 border-b border-kumo-line px-3 py-2">
            <MagnifyingGlass size={15} className="opacity-50" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search models…"
              className="w-full bg-transparent text-sm outline-none placeholder:text-kumo-subtle"
            />
          </div>
          <div className="max-h-72 overflow-y-auto py-1">
            {groups.length === 0 && (
              <div className="px-3 py-6 text-center text-sm text-kumo-subtle">No models match.</div>
            )}
            {groups.map(([provider, models]) => (
              <div key={provider}>
                <div className="px-3 pt-2 pb-1 text-xs font-semibold uppercase tracking-wide text-kumo-subtle">
                  {provider}
                </div>
                {models.map((m) => {
                  const isSel = selected.includes(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => toggle(m.id)}
                      className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-sm hover:bg-kumo-fill"
                    >
                      <ProviderDot provider={m.provider} size={18} />
                      <span className="flex-1 truncate">{m.name}</span>
                      {m.billing === "workers-ai" && (
                        <Badge variant="secondary">Workers AI</Badge>
                      )}
                      {isSel && <Check size={15} weight="bold" className="text-kumo-link" />}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
