"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/kit";

export function GenerateProject({ readOnly }: { readOnly: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button disabled={busy || readOnly} onClick={async () => {
        setBusy(true); setErr(null);
        const r = await fetch("/api/project/generate", { method: "POST" }).then((x) => x.json()).catch(() => ({ ok: false, error: "Network error" }));
        if (!r.ok) { setBusy(false); return setErr(r.error); }
        router.push(`/assess/${r.taskId}?project=${r.projectId}`);
      }}>{busy ? "Generating dataset + brief…" : "Generate a project"}</Button>
      {readOnly && <span className="text-sm text-ink-soft">Exit the demo to generate your own.</span>}
      {err && <span role="alert" className="text-sm text-orange-ink">{err}</span>}
    </div>
  );
}
