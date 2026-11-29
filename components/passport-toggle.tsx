"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function PassportToggle({ isPublic }: { isPublic: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(isPublic);
  const [busy, setBusy] = useState(false);
  return (
    <label className="inline-flex cursor-pointer items-center gap-3">
      <span className="font-medium">Share publicly</span>
      <button role="switch" aria-checked={on} disabled={busy} onClick={async () => {
        setBusy(true);
        const r = await fetch("/api/passport/toggle", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ public: !on }) }).then((x) => x.json());
        setBusy(false);
        if (r.ok) { setOn(r.public); router.refresh(); }
      }} className={`relative h-7 w-12 rounded-full transition ${on ? "bg-teal" : "bg-line"}`}>
        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white transition-all ${on ? "left-6" : "left-1"}`} />
      </button>
    </label>
  );
}
