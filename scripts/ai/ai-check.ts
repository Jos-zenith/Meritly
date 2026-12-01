/** pnpm ai:check — one live, uncached AI call to confirm the key and models work. */
import "../lib/env";
import { liveAiCheck, SAMPLE_JD } from "@/lib/llm/live-check";

liveAiCheck(null).then((r) => {
  console.log(`[ai:check] sample JD: ${SAMPLE_JD.split("\n")[0]}`);
  console.log(JSON.stringify(r, null, 2));
  if (!r.ok) process.exit(1);
});
