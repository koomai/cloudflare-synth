import { z } from "zod";
import type { AnalysisCounts, AnalysisData } from "../../shared/protocol";

// The judge must return this shape. Arrays default to [] so a partial/sloppy judge response
// still validates; UI counts are derived from array lengths, never a model-emitted number.
export const AnalysisSchema = z.object({
  agreement: z
    .array(z.object({ point: z.string(), models: z.array(z.string()).default([]) }))
    .default([]),
  keyDifferences: z
    .array(
      z.object({
        topic: z.string(),
        positions: z
          .array(z.object({ model: z.string(), stance: z.string() }))
          .default([]),
      }),
    )
    .default([]),
  partialCoverage: z
    .array(z.object({ point: z.string(), coveredBy: z.array(z.string()).default([]) }))
    .default([]),
  uniqueInsights: z
    .array(z.object({ insight: z.string(), model: z.string() }))
    .default([]),
  blindSpots: z.array(z.object({ gap: z.string() })).default([]),
});

export type Analysis = z.infer<typeof AnalysisSchema>;

export function countsOf(a: AnalysisData): AnalysisCounts {
  return {
    agreement: a.agreement.length,
    keyDifferences: a.keyDifferences.length,
    partialCoverage: a.partialCoverage.length,
    uniqueInsights: a.uniqueInsights.length,
    blindSpots: a.blindSpots.length,
  };
}

/** The zeroed analysis — shared fallback for a missing/unparseable judge response. */
export const EMPTY_ANALYSIS: AnalysisData = {
  agreement: [],
  keyDifferences: [],
  partialCoverage: [],
  uniqueInsights: [],
  blindSpots: [],
};

/** Extract the first balanced JSON object from a string (handles ```json fences and prose). */
export function extractJson(text: string): string | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced?.[1] ?? text;
  const start = candidate.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return candidate.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * Salvage a truncated JSON object (e.g. a judge that hit its max_tokens cap mid-output).
 * Walks the text tracking the bracket stack, and for each point where a complete element
 * just closed, tries cutting there and closing the still-open ancestors. Returns the
 * largest valid object it can reconstruct, dropping any trailing partial element.
 */
export function salvageJson(text: string): string | null {
  const start = text.indexOf("{");
  if (start === -1) return null;
  const stack: string[] = [];
  const cuts: { index: number; closers: string }[] = [];
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") stack.push("}");
    else if (ch === "[") stack.push("]");
    else if (ch === "}" || ch === "]") {
      stack.pop();
      // A complete element just closed; if we're still inside an outer structure,
      // cutting here + closing ancestors yields valid JSON.
      if (stack.length > 0) cuts.push({ index: i, closers: [...stack].reverse().join("") });
    }
  }
  for (let k = cuts.length - 1; k >= 0; k--) {
    const cut = cuts[k];
    if (!cut) continue;
    const candidate = text.slice(start, cut.index + 1) + cut.closers;
    try {
      JSON.parse(candidate);
      return candidate;
    } catch {
      /* try an earlier cut */
    }
  }
  return null;
}

/** Parse + validate a judge response into AnalysisData; returns null if unusable. */
export function parseAnalysis(raw: string): AnalysisData | null {
  const json = extractJson(raw) ?? salvageJson(raw);
  if (!json) return null;
  try {
    const parsed = AnalysisSchema.parse(JSON.parse(json));
    return { ...EMPTY_ANALYSIS, ...parsed };
  } catch {
    return null;
  }
}
