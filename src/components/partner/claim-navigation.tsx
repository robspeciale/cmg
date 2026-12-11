"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ClaimTabs } from "@/components/portal/claim-tabs";
import { parsePageNumber } from "@/lib/paging";
import { PartnerNav } from "./partner-nav";

export function PartnerClaimNavigation({ root, count }: { root: string; count: number }) {
  const page = parsePageNumber(useSearchParams().get("page") ?? undefined);
  const query = page > 1 ? `?page=${page}` : "";
  const list = `/partner${query}`;
  return (
    <>
      <PartnerNav listHref={list} />
      <Link
        href={list}
        className="mb-4 inline-flex min-h-11 items-center text-sm text-accent no-underline hover:text-accent-300"
      >
        ← All referred claims
      </Link>
      <ClaimTabs
        root={root}
        query={query}
        tabs={[
          { href: root, label: "Summary" },
          { href: `${root}/activity`, label: "Activity", count },
        ]}
      />
    </>
  );
}
