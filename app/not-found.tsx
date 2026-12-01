import Link from "next/link";
import { ButtonLink, PageHeader } from "@/components/ui/kit";

export default function NotFound() {
  return (
    <div>
      <PageHeader eyebrow="Not found" title="There's nothing here" lead="The link may be mistyped, or the page (or a shared passport) is private or no longer exists." />
      <div className="flex flex-wrap items-center gap-4">
        <ButtonLink href="/dashboard">Go to Home</ButtonLink>
        <Link className="inline-flex min-h-6 items-center underline underline-offset-4" href="/">Meritly start page</Link>
      </div>
    </div>
  );
}
