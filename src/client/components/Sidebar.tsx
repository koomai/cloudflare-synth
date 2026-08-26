import { memo, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { SidebarSimple, Plus, DotsThree, PencilSimple, Trash } from "@phosphor-icons/react";
import { Dialog } from "@cloudflare/kumo/components/dialog";
import { Button } from "@cloudflare/kumo/components/button";
import { useSynthesis } from "../lib/store";
import { pathForRun } from "../lib/route";
import type { RunSummary } from "../../shared/protocol";

const RunRow = memo(function RunRow({ run }: { run: RunSummary }) {
  const active = useSynthesis((s) => s.activeRunId === run.id);
  const [, navigate] = useLocation();
  const renameRun = useSynthesis((s) => s.renameRun);
  const deleteRun = useSynthesis((s) => s.deleteRun);

  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);

  const label = run.title || run.promptPreview || "Untitled run";

  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (rowRef.current && e.target instanceof Node && !rowRef.current.contains(e.target)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [menuOpen]);

  function commitRename(value: string) {
    setEditing(false);
    if (value.trim() && value.trim() !== label) void renameRun(run.id, value.trim());
  }

  if (editing) {
    return (
      <div ref={rowRef} className="px-2 py-1">
        <input
          autoFocus
          defaultValue={run.title || run.promptPreview}
          onBlur={(e) => commitRename(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitRename(e.currentTarget.value);
            if (e.key === "Escape") setEditing(false);
          }}
          className="w-full rounded-lg border border-kumo-line bg-kumo-base px-2 py-1.5 text-sm outline-none focus:border-kumo-link"
        />
      </div>
    );
  }

  return (
    <div ref={rowRef} className="group/row relative">
      <button
        type="button"
        onClick={() => navigate(pathForRun(run.id))}
        title={label}
        className={`flex w-full items-center rounded-lg py-2 pl-2 pr-7 text-left text-sm hover:bg-kumo-fill ${
          active ? "bg-kumo-fill font-medium" : "text-kumo-default"
        }`}
      >
        <span className="truncate">{label}</span>
      </button>

      <button
        type="button"
        aria-label="Run options"
        onClick={(e) => {
          e.stopPropagation();
          setMenuOpen((o) => !o);
        }}
        className={`absolute right-1 top-1/2 -translate-y-1/2 rounded-md p-1 text-kumo-subtle hover:bg-kumo-base hover:text-kumo-default ${
          menuOpen ? "opacity-100" : "opacity-0 group-hover/row:opacity-100"
        }`}
      >
        <DotsThree size={18} weight="bold" />
      </button>

      {menuOpen && (
        <div className="absolute right-1 top-9 z-50 w-36 overflow-hidden rounded-lg border border-kumo-line bg-kumo-base py-1 shadow-lg">
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              setEditing(true);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-kumo-fill"
          >
            <PencilSimple size={15} /> Rename
          </button>
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              setConfirmOpen(true);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-kumo-danger hover:bg-kumo-danger-tint/40"
          >
            <Trash size={15} /> Delete
          </button>
        </div>
      )}

      {confirmOpen && (
        <Dialog.Root role="alertdialog" open onOpenChange={setConfirmOpen}>
        <Dialog className="p-6">
          <Dialog.Title className="text-lg font-semibold text-kumo-default">Delete this run?</Dialog.Title>
          <Dialog.Description className="mt-2 text-sm/6 text-kumo-subtle">
            <span className="font-medium text-kumo-default">“{label}”</span> and its responses will be
            permanently deleted. This can’t be undone.
          </Dialog.Description>
          <div className="mt-6 flex justify-end gap-2">
            <Dialog.Close render={(p) => <Button variant="secondary" {...p}>Cancel</Button>} />
            <Button variant="destructive" onClick={() => { setConfirmOpen(false); void deleteRun(run.id); }}>
              Delete
            </Button>
          </div>
        </Dialog>
        </Dialog.Root>
      )}
    </div>
  );
});

export function Sidebar({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const history = useSynthesis((s) => s.history);
  const [, navigate] = useLocation();

  if (!open) {
    return (
      <div className="flex shrink-0 flex-col items-center border-r border-kumo-line py-3">
        <button
          type="button"
          onClick={onToggle}
          aria-label="Open sidebar"
          className="rounded-lg p-1.5 text-kumo-subtle hover:bg-kumo-fill hover:text-kumo-default"
        >
          <SidebarSimple size={20} />
        </button>
      </div>
    );
  }

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-kumo-line">
      <div className="flex items-center gap-2 p-3">
        <button
          type="button"
          onClick={onToggle}
          aria-label="Collapse sidebar"
          className="rounded-lg p-1.5 text-kumo-subtle hover:bg-kumo-fill hover:text-kumo-default"
        >
          <SidebarSimple size={20} />
        </button>
        <button
          type="button"
          onClick={() => navigate("/")}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-kumo-line px-3 py-1.5 text-sm font-medium hover:bg-kumo-fill"
        >
          <Plus size={15} weight="bold" /> New Run
        </button>
      </div>

      <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-3">
        {history.length === 0 ? (
          <p className="px-2 py-3 text-sm text-kumo-subtle">No runs yet.</p>
        ) : (
          history.map((r) => <RunRow key={r.id} run={r} />)
        )}
      </nav>
    </aside>
  );
}
