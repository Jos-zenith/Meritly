"use client";
import { useEffect, useState } from "react";

interface Share { id: string; label: string | null; created_at: string; expires_at: string | null; revoked_at: string | null; view_count: number }

/** Owner-only: create, copy and revoke private passport links. */
export function PassportShares({ enabled }: { enabled: boolean }) {
  const [shares, setShares] = useState<Share[]>([]);
  const [fresh, setFresh] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => fetch("/api/passport/share").then((r) => r.json()).then((r) => r.ok && setShares(r.shares)).catch(() => undefined);
  useEffect(() => { load(); }, []);
  if (!enabled) return <span className="text-sm text-ink-soft">Turn sharing on to create private links.</span>;
  const active = shares.filter((s) => !s.revoked_at && (!s.expires_at || s.expires_at > new Date().toISOString()));
  return (
    <div className="grid gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <button className="tag tone-teal" onClick={async () => {
          setErr(null);
          const r = await fetch("/api/passport/share", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ expiresInDays: 30 }) }).then((x) => x.json());
          if (!r.ok) return setErr(r.error);
          setFresh(`${location.origin}${r.path}`);
          load();
        }}>New private link (30 days)</button>
        <span className="text-ink-soft">{active.length} active link{active.length === 1 ? "" : "s"}</span>
      </div>
      {fresh && <p>Copy it now, it is shown only once: <code className="mono break-all">{fresh}</code></p>}
      {err && <p role="alert" className="text-orange-ink">{err}</p>}
      {active.map((s) => (
        <p key={s.id} className="flex flex-wrap items-center gap-3 text-ink-soft">
          Link created {s.created_at.slice(0, 10)}{s.expires_at ? `, expires ${s.expires_at.slice(0, 10)}` : ""} · {s.view_count} views
          <button className="underline" onClick={async () => {
            await fetch("/api/passport/share", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ shareId: s.id }) });
            load();
          }}>Revoke</button>
        </p>
      ))}
    </div>
  );
}
