"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/kit";

export function DefendButton({ submissionId, readOnly, primary }: { submissionId: string; readOnly: boolean; primary?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col">
      <Button variant={primary ? "primary" : "outline"} size={primary ? "lg" : "md"} disabled={busy || readOnly} onClick={async () => {
        setBusy(true);
        const r = await fetch("/api/viva/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ submissionId }) }).then((x) => x.json()).catch(() => ({ ok: false, error: "Network error" }));
        if (!r.ok) { setBusy(false); return setErr(r.error); }
        router.push(`/viva/${submissionId}?v=${r.vivaId}`);
      }}>{busy ? "Preparing…" : "Defend this work"}</Button>
      {err && <span role="alert" className="mt-1 text-sm text-orange-ink">{err}</span>}
    </span>
  );
}
