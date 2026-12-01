"use client";
import Link from "next/link";
import { Button, PageHeader } from "@/components/ui/kit";

/**
 * Route-level error boundary in Meritly's own design. Shows what happened in plain words and how to
 * recover; never a stack trace. Work already submitted is stored server-side, so retrying is safe.
 */
export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div>
      <PageHeader eyebrow="Something went wrong" title="This page didn't load" lead="It's a problem on our side, not something you did. Anything you already submitted is saved." />
      <div className="flex flex-wrap items-center gap-4">
        <Button onClick={reset}>Try again</Button>
        <Link className="inline-flex min-h-6 items-center underline underline-offset-4" href="/dashboard">Go to Home</Link>
      </div>
      {error.digest && <p className="mono mt-6 text-xs text-ink-soft">Reference {error.digest}</p>}
    </div>
  );
}
