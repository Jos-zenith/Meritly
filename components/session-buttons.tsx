"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/kit";

async function post(url: string, body?: unknown, method = "POST") {
  const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return r.json().catch(() => ({}));
}

export function ExitDemo() {
  const router = useRouter();
  return (
    <button className="ml-2 inline-flex min-h-6 items-center underline underline-offset-4" onClick={async () => { await post("/api/session/demo", undefined, "DELETE"); router.push("/onboarding"); router.refresh(); }}>
      Exit demo and start your own
    </button>
  );
}

export function TryAsPriya({ className }: { className?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className={className}>
      <Button variant="outline" size="lg" disabled={busy} onClick={async () => {
        setBusy(true);
        const r = await post("/api/session/demo");
        if (r.ok) { router.push("/journey"); router.refresh(); } else { setErr(r.error ?? "Demo not seeded yet: run pnpm seed."); setBusy(false); }
      }}>{busy ? "Opening…" : "Try as Priya"}</Button>
      {err && <p role="alert" className="mt-2 text-sm text-orange-ink">{err}</p>}
    </div>
  );
}
