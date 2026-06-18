import type { SynthesisRun } from "./do/SynthesisRun";

export interface Env {
  ASSETS: Fetcher;
  SYNTHESIS_RUN: DurableObjectNamespace<SynthesisRun>;
  DB: D1Database;
  BLOBS: R2Bucket;
  // Workers AI binding — routes @cf/* and third-party (Unified Billing) models through AI Gateway.
  AI: Ai;
}
