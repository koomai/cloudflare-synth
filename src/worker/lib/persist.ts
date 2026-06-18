// Canonical persistence: small queryable rows in D1, full bodies in R2.
// Persistence is best-effort — a failure here must never abort a run.

import type { Env } from "../env";
import type {
  AnalysisData,
  AnalysisCounts,
  RunConfig,
  RunSnapshot,
  RunSummary,
} from "../../shared/protocol";
import { countsOf, EMPTY_ANALYSIS } from "./schema";
import type { PanelResult } from "./prompts";

async function r2Put(env: Env, key: string, body: string) {
  try {
    await env.BLOBS.put(key, body);
  } catch (e) {
    console.error("r2 put failed", key, e);
  }
  return key;
}

async function r2GetText(env: Env, key: string | null | undefined): Promise<string> {
  if (!key) return "";
  try {
    const obj = await env.BLOBS.get(key);
    return obj ? await obj.text() : "";
  } catch (e) {
    console.error("r2 get failed", key, e);
    return "";
  }
}

/** Insert a placeholder row when a run starts, so it shows in the sidebar as in-flight. */
export async function persistRunStart(env: Env, runId: string, config: RunConfig, startedAt: number) {
  try {
    await env.DB.prepare(
      `INSERT OR REPLACE INTO runs
        (id, prompt_preview, status, web_search, judge_model, fuser_model, preset, panel_count, created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    )
      .bind(
        runId,
        config.prompt.slice(0, 140),
        "running",
        config.webSearch ? 1 : 0,
        config.judgeModel,
        config.synthesiserModel,
        config.preset,
        config.panelModels.length,
        startedAt,
      )
      .run();
  } catch (e) {
    console.error("persistRunStart failed", e);
  }
}

/** Drop a run's row (used when an in-flight run fails before anything useful was saved). */
export async function discardRun(env: Env, runId: string) {
  try {
    await env.DB.prepare(`DELETE FROM runs WHERE id = ?`).bind(runId).run();
  } catch (e) {
    console.error("discardRun failed", e);
  }
}

/** Returns true if the run was fully written to D1; false if the write failed (row left stale). */
export async function persistRun(
  env: Env,
  runId: string,
  config: RunConfig,
  panel: PanelResult[],
  analysis: AnalysisData,
  synthesis: string,
  startedAt: number,
  title: string,
): Promise<boolean> {
  // R2 keys are deterministic (r2Put returns the key it was given), so we can compute them up front.
  const promptKey = `runs/${runId}/prompt.md`;
  const fusedKey = `synthesis/${runId}.md`;
  const panelRows = panel.map((p) => ({ p, key: `panel/${runId}/${encodeURIComponent(p.model)}.md` }));

  try {
    // R2 writes are independent and best-effort — run them concurrently instead of one-at-a-time.
    await Promise.all([
      r2Put(env, promptKey, config.prompt),
      r2Put(env, fusedKey, synthesis),
      r2Put(env, `analysis/${runId}.json`, JSON.stringify(analysis)),
      ...panelRows.map(({ p, key }) => r2Put(env, key, p.text)),
    ]);

    // All D1 writes in a single batch (one round-trip, atomic) rather than N sequential statements.
    await env.DB.batch([
      env.DB.prepare(
        `INSERT OR REPLACE INTO runs
          (id, prompt_r2_key, prompt_preview, title, status, web_search, judge_model, fuser_model, preset,
           panel_count, fused_r2_key, created_at, completed_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).bind(
        runId,
        promptKey,
        config.prompt.slice(0, 140),
        title.trim() || null,
        "complete",
        config.webSearch ? 1 : 0,
        config.judgeModel,
        config.synthesiserModel,
        config.preset,
        panel.length,
        fusedKey,
        startedAt,
        Date.now(),
      ),
      ...panelRows.map(({ p, key }) =>
        env.DB.prepare(
          `INSERT OR REPLACE INTO panel_responses (run_id, model, label, body_r2_key, preview)
           VALUES (?,?,?,?,?)`,
        ).bind(runId, p.model, p.label, key, p.text.slice(0, 500)),
      ),
      env.DB.prepare(
        `INSERT OR REPLACE INTO analyses
          (run_id, agreement_count, differences_count, partial_count, insights_count, blindspots_count)
         VALUES (?,?,?,?,?,?)`,
      ).bind(
        runId,
        analysis.agreement.length,
        analysis.keyDifferences.length,
        analysis.partialCoverage.length,
        analysis.uniqueInsights.length,
        analysis.blindSpots.length,
      ),
    ]);
    return true;
  } catch (e) {
    console.error("persistRun failed", e);
    return false;
  }
}

export async function listRuns(env: Env): Promise<RunSummary[]> {
  try {
    const { results } = await env.DB.prepare(
      `SELECT id, title, prompt_preview, preset, panel_count, created_at, status
         FROM runs
        WHERE status IN ('complete', 'running')
        ORDER BY created_at DESC
        LIMIT 100`,
    ).all<{
      id: string;
      title: string | null;
      prompt_preview: string | null;
      preset: string | null;
      panel_count: number;
      created_at: number | null;
      status: string | null;
    }>();
    return (results ?? []).map((r) => ({
      id: r.id,
      title: r.title ?? "",
      promptPreview: r.prompt_preview ?? "",
      preset: (r.preset as RunSummary["preset"]) ?? "custom",
      panelCount: r.panel_count,
      createdAt: r.created_at ?? 0,
      status: r.status === "running" ? "running" : "complete",
    }));
  } catch (e) {
    console.error("listRuns failed", e);
    return [];
  }
}

/** Reassemble a full saved run from D1 + R2 to rehydrate the results view. */
export async function loadRun(env: Env, runId: string): Promise<RunSnapshot | null> {
  try {
    const row = await env.DB.prepare(
      `SELECT status, prompt_r2_key, web_search, judge_model, fuser_model, preset, fused_r2_key
         FROM runs WHERE id = ?`,
    )
      .bind(runId)
      .first<{
        status: string | null;
        prompt_r2_key: string | null;
        web_search: number;
        judge_model: string | null;
        fuser_model: string | null;
        preset: string | null;
        fused_r2_key: string | null;
      }>();
    // Only complete runs have full persisted bodies. A still-"running" row whose DO died
    // (e.g. dev hot-reload) would otherwise rehydrate as an empty, stuck view.
    if (!row || row.status !== "complete") return null;

    const { results: panelRows } = await env.DB.prepare(
      `SELECT model, label, body_r2_key, preview FROM panel_responses WHERE run_id = ? ORDER BY rowid`,
    )
      .bind(runId)
      .all<{ model: string; label: string | null; body_r2_key: string | null; preview: string | null }>();

    const [prompt, synthesis, analysisRaw, ...panelTexts] = await Promise.all([
      r2GetText(env, row.prompt_r2_key),
      r2GetText(env, row.fused_r2_key),
      r2GetText(env, `analysis/${runId}.json`),
      ...(panelRows ?? []).map((p) => r2GetText(env, p.body_r2_key)),
    ]);

    let analysis: AnalysisData = EMPTY_ANALYSIS;
    try {
      if (analysisRaw) analysis = { ...EMPTY_ANALYSIS, ...(JSON.parse(analysisRaw) as AnalysisData) };
    } catch {
      /* keep empty */
    }

    const panels = (panelRows ?? []).map((p, i) => ({
      model: p.model,
      label: p.label ?? p.model,
      text: panelTexts[i] ?? "",
      preview: p.preview ?? "",
    }));

    const counts: AnalysisCounts = countsOf(analysis);
    const config: RunConfig = {
      prompt,
      panelModels: panels.map((p) => p.model),
      judgeModel: row.judge_model ?? "",
      synthesiserModel: row.fuser_model ?? "",
      webSearch: row.web_search === 1,
      preset: (row.preset as RunConfig["preset"]) ?? "custom",
    };

    return { runId, config, panels, analysis, counts, synthesis };
  } catch (e) {
    console.error("loadRun failed", e);
    return null;
  }
}

/** Set the sidebar title for a run. Empty/blank clears it (falls back to the prompt preview). */
export async function renameRun(env: Env, runId: string, title: string): Promise<void> {
  // Cap length so a client can't store an oversized title (it's just a short sidebar label).
  const clean = title.trim().slice(0, 200) || null;
  await env.DB.prepare(`UPDATE runs SET title = ? WHERE id = ?`).bind(clean, runId).run();
}

/** Delete a run: its D1 rows and all associated R2 bodies. */
export async function deleteRun(env: Env, runId: string): Promise<void> {
  try {
    const row = await env.DB.prepare(
      `SELECT prompt_r2_key, fused_r2_key FROM runs WHERE id = ?`,
    )
      .bind(runId)
      .first<{ prompt_r2_key: string | null; fused_r2_key: string | null }>();
    const { results: panelRows } = await env.DB.prepare(
      `SELECT body_r2_key FROM panel_responses WHERE run_id = ?`,
    )
      .bind(runId)
      .all<{ body_r2_key: string | null }>();

    const keys = [
      row?.prompt_r2_key,
      row?.fused_r2_key,
      `analysis/${runId}.json`,
      ...(panelRows ?? []).map((p) => p.body_r2_key),
    ].filter((k): k is string => !!k);
    if (keys.length) {
      try {
        await env.BLOBS.delete(keys);
      } catch (e) {
        console.error("r2 delete failed", e);
      }
    }

    await env.DB.batch([
      env.DB.prepare(`DELETE FROM panel_responses WHERE run_id = ?`).bind(runId),
      env.DB.prepare(`DELETE FROM analyses WHERE run_id = ?`).bind(runId),
      env.DB.prepare(`DELETE FROM runs WHERE id = ?`).bind(runId),
    ]);
  } catch (e) {
    console.error("deleteRun failed", e);
    throw e;
  }
}
