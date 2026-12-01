"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/kit";

export function SessionPanel({ backend, userId, email, hasProfile }: { backend: "local" | "supabase"; userId: string | null; email: string | null; hasProfile: boolean }) {
  const router = useRouter();
  const [key, setKey] = useState("");
  const [mail, setMail] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const post = (url: string, body?: unknown) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());

  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
      {backend === "local" ? (
        <>
          <div className="rounded-[32px] bg-white p-6">
            <p className="eyebrow mb-2 text-ink">Your recovery key</p>
            <p className="mono break-all text-sm">{hasProfile ? userId : "Create a profile first."}</p>
            <p className="mt-2 text-xs text-ink-soft">Save it. Paste it on any browser to come back to this account after signing out.</p>
            <Button className="mt-4" variant="outline" size="sm" onClick={async () => { await post("/api/session/signout"); router.push("/"); router.refresh(); }}>Sign out</Button>
          </div>
          <div className="rounded-[32px] bg-white p-6">
            <p className="eyebrow mb-2 text-ink">Sign back in</p>
            <input className="soft-input mono text-sm" placeholder="recovery key" value={key} onChange={(e) => setKey(e.target.value.trim())} />
            <Button className="mt-3" size="sm" disabled={!key} onClick={async () => { const r = await post("/api/session/restore", { key }); setMsg(r.ok ? "Signed in." : r.error); if (r.ok) router.refresh(); }}>Restore</Button>
          </div>
        </>
      ) : (
        <>
          <div className="rounded-[32px] bg-white p-6">
            <p className="eyebrow mb-2 text-ink">{email ? `Linked to ${email}` : "Save your progress"}</p>
            {!email && <><input className="soft-input" type="email" placeholder="you@college.edu" value={mail} onChange={(e) => setMail(e.target.value)} />
              <Button className="mt-3" size="sm" disabled={!mail} onClick={async () => { const r = await post("/api/session/email", { email: mail, mode: "link" }); setMsg(r.ok ? "Check your inbox to confirm." : r.error); }}>Email me a link</Button></>}
            <Button className="mt-4" variant="outline" size="sm" onClick={async () => { await post("/api/session/signout"); router.push("/"); router.refresh(); }}>Sign out</Button>
          </div>
          <div className="rounded-[32px] bg-white p-6">
            <p className="eyebrow mb-2 text-ink">Sign in on this device</p>
            <input className="soft-input" type="email" placeholder="you@college.edu" value={mail} onChange={(e) => setMail(e.target.value)} />
            <Button className="mt-3" size="sm" disabled={!mail} onClick={async () => { const r = await post("/api/session/email", { email: mail, mode: "signin" }); setMsg(r.ok ? "Magic link sent." : r.error); }}>Send magic link</Button>
          </div>
        </>
      )}
      {msg && <p className="text-sm text-ink-soft md:col-span-2" role="status">{msg}</p>}
    </div>
  );
}
