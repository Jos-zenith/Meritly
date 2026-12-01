/** Prints aggregated LLM call stats (cost/latency) from the call log, for docs/ARCHITECTURE.md. */
import "../lib/env";
import { llmStats } from "@/lib/services/llm-stats";

llmStats().then((s) => {
  if (!s.length) return console.log("No LLM calls logged yet.");
  console.log("| call type | model | calls | cache hits | p50 latency | avg tokens in/out | est. $/call |\n|---|---|---|---|---|---|---|");
  for (const r of s) console.log(`| ${r.call_type} | ${r.model} | ${r.calls} | ${r.cache_hits} | ${r.p50_ms} ms | ${r.avg_in}/${r.avg_out} | ${r.cost_per_call.toFixed(5)} |`);
});
