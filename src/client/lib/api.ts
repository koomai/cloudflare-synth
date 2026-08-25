import type { CatalogModel, Presets, RunSnapshot, RunSummary } from "../../shared/protocol";

export async function fetchCatalog(): Promise<{ models: CatalogModel[]; presets: Presets }> {
  const res = await fetch("/api/models");
  if (!res.ok) throw new Error(`Failed to load models (${res.status})`);
  return res.json();
}

export async function createRun(): Promise<string> {
  const res = await fetch("/api/runs", { method: "POST" });
  if (!res.ok) throw new Error(`Failed to create run (${res.status})`);
  const body: { runId: string } = await res.json();
  return body.runId;
}

export async function fetchHistory(): Promise<RunSummary[]> {
  const res = await fetch("/api/runs");
  if (!res.ok) throw new Error(`Failed to load history (${res.status})`);
  const body: { runs: RunSummary[] } = await res.json();
  return body.runs;
}

export async function fetchRun(runId: string): Promise<RunSnapshot> {
  const res = await fetch(`/api/runs/${runId}`);
  if (!res.ok) throw new Error(`Failed to load run (${res.status})`);
  return res.json();
}

export async function renameRun(runId: string, title: string): Promise<void> {
  const res = await fetch(`/api/runs/${runId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  if (!res.ok) throw new Error(`Failed to rename run (${res.status})`);
}

export async function deleteRun(runId: string): Promise<void> {
  const res = await fetch(`/api/runs/${runId}`, { method: "DELETE" });
  if (!res.ok) throw new Error(`Failed to delete run (${res.status})`);
}

export function wsUrl(runId: string): string {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}/ws/${runId}`;
}
