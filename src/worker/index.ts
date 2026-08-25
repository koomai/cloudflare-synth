import { Hono } from "hono";
import { z } from "zod";
import type { Env } from "./env";
import { getCatalog, PRESETS } from "./lib/models";
import { listRuns, loadRun, renameRun, deleteRun } from "./lib/persist";

export { SynthesisRun } from "./do/SynthesisRun";

const app = new Hono<{ Bindings: Env }>();

// Run ids are server-minted UUIDs (crypto.randomUUID). Reject anything else so a client can't
// inject arbitrary strings into R2 keys / the DO name via the path.
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRunId = (id: string) => RUN_ID.test(id);

const RenameBody = z.object({ title: z.string().catch("") });

// WebSocket upgrades bypass CORS, so a foreign page could otherwise open one and bill the account.
// Browsers always send Origin; non-browser clients (e.g. the smoke test) omit it and are allowed.
function sameOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

app.get("/api/models", async (c) => {
  const models = await getCatalog(c.env);
  return c.json({ models, presets: PRESETS });
});

app.post("/api/runs", async (c) => {
  const runId = crypto.randomUUID();
  return c.json({ runId });
});

app.get("/api/runs", async (c) => {
  return c.json({ runs: await listRuns(c.env) });
});

app.get("/api/runs/:runId", async (c) => {
  const runId = c.req.param("runId");
  if (!isRunId(runId)) return c.json({ error: "not found" }, 404);
  const snapshot = await loadRun(c.env, runId);
  if (!snapshot) return c.json({ error: "not found" }, 404);
  return c.json(snapshot);
});

app.patch("/api/runs/:runId", async (c) => {
  const runId = c.req.param("runId");
  if (!isRunId(runId)) return c.json({ error: "not found" }, 404);
  const body = RenameBody.safeParse(await c.req.json().catch(() => ({})));
  await renameRun(c.env, runId, body.success ? body.data.title : "");
  return c.json({ ok: true });
});

app.delete("/api/runs/:runId", async (c) => {
  const runId = c.req.param("runId");
  if (!isRunId(runId)) return c.json({ error: "not found" }, 404);
  await deleteRun(c.env, runId);
  return c.json({ ok: true });
});

// WebSocket: forward the upgrade to the per-run Durable Object.
app.get("/ws/:runId", (c) => {
  if (c.req.header("Upgrade") !== "websocket") {
    return c.text("Expected WebSocket", 426);
  }
  if (!sameOrigin(c.req.header("Origin"), c.req.header("Host"))) {
    return c.text("Forbidden", 403);
  }
  const runId = c.req.param("runId");
  if (!isRunId(runId)) return c.text("Bad run id", 400);
  const id = c.env.SYNTHESIS_RUN.idFromName(runId);
  return c.env.SYNTHESIS_RUN.get(id).fetch(c.req.raw);
});

app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
