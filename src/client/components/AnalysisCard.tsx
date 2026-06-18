import { useState, type ReactNode } from "react";
import { Badge } from "@cloudflare/kumo/components/badge";
import { CaretDown } from "@phosphor-icons/react";

export function AnalysisCard({
  icon,
  title,
  count,
  preview,
  children,
}: {
  icon: ReactNode;
  title: string;
  count: number;
  preview?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const empty = count === 0;

  return (
    <div className="rounded-xl border border-kumo-line bg-kumo-base">
      <button
        type="button"
        onClick={() => !empty && setOpen((o) => !o)}
        className={`flex w-full items-center gap-3 px-4 py-3 text-left ${empty ? "cursor-default opacity-60" : "hover:bg-kumo-fill"}`}
      >
        <span className="text-kumo-subtle">{icon}</span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium">{title}</div>
          {!open && preview && <div className="mt-0.5 truncate text-xs text-kumo-subtle">{preview}</div>}
        </div>
        <Badge variant="secondary">{count}</Badge>
        {!empty && (
          <CaretDown size={15} className={`flex-none opacity-50 transition-transform ${open ? "rotate-180" : ""}`} />
        )}
      </button>
      {open && <div className="border-t border-kumo-line px-4 py-3 text-sm">{children}</div>}
    </div>
  );
}
