// End-to-end smoke test: drives a full synthesis run over the WebSocket protocol and prints progress.
const BASE = "http://localhost:5173";

const config = {
  prompt:
    "What are the 3 most important factors when choosing a database for a new SaaS product? Be concise.",
  panelModels: ["openai/gpt-4.1", "google/gemini-3-flash", "anthropic/claude-sonnet-4.6"],
  judgeModel: "openai/gpt-5.5",
  synthesiserModel: "anthropic/claude-opus-4.8",
  webSearch: false,
  preset: "quality",
};

const { runId } = await (await fetch(`${BASE}/api/runs`, { method: "POST" })).json();
console.log("runId:", runId);

const ws = new WebSocket(`ws://localhost:5173/ws/${runId}`);
let synthesis = "";
const panelText = {};
let lastStep = "";

const done = new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error("timeout after 180s")), 180000);
  ws.addEventListener("open", () => {
    console.log("WS open → start");
    ws.send(JSON.stringify({ t: "start", config }));
  });
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    switch (m.t) {
      case "run.step":
        if (m.step !== lastStep) { lastStep = m.step; console.log(`\n━━ STEP: ${m.step} ━━`); }
        if (m.step === "complete" || m.step === "error") { clearTimeout(timeout); resolve(); }
        break;
      case "panel.status":
        console.log(`  [panel] ${m.model} → ${m.state} (${m.done}/${m.total})`);
        break;
      case "panel.delta":
        panelText[m.model] = (panelText[m.model] ?? "") + m.text;
        break;
      case "panel.complete":
        console.log(`  [done] ${m.model} ${m.latencyMs}ms, ${panelText[m.model]?.length ?? 0} chars`);
        break;
      case "panel.failed":
        console.log(`  [FAIL] ${m.model}: ${m.error}`);
        break;
      case "analysis.ready":
        console.log("  [analysis counts]", JSON.stringify(m.counts));
        break;
      case "synthesis.delta":
        synthesis += m.text;
        break;
      case "run.complete":
        console.log(`  [synthesis by] ${m.synthesiserModel}`);
        break;
      case "run.error":
        console.log("  [RUN ERROR]", m.error);
        clearTimeout(timeout); resolve();
        break;
    }
  });
  ws.addEventListener("error", (e) => { clearTimeout(timeout); reject(new Error("ws error")); });
});

await done;
console.log(`\n━━ FUSED OUTPUT (${synthesis.length} chars) ━━\n`);
console.log(synthesis.slice(0, 1200));
ws.close();
process.exit(0);
