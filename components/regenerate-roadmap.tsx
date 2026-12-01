"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/kit";

export function RegenerateRoadmap({ readOnly }: { readOnly: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="outline" size="sm" disabled={busy || readOnly} onClick={async () => {
        setBusy(true); setErr(null);
        const r = await fetch("/api/roadmap/regenerate", { method: "POST" }).then((x) => x.json()).catch(() => ({ ok: false, error: "Network error" }));
        setBusy(false);
        if (!r.ok) return setErr(r.error);
        router.refresh();
      }}>{busy ? "Re-planning…" : "Regenerate"}</Button>
      <span className="text-xs text-ink-soft">The plan also re-plans itself when new evidence arrives, your hours change, or a market rebuild moves a weight by more than 10 points.</span>
      {err && <span role="alert" className="text-sm text-orange-ink">{err}</span>}
    </div>
  );
}
