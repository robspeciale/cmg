"use client";

import { setClaimSearch } from "@/lib/actions/claim-search";
import { parseClaimSort } from "@/lib/claims/list";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { STATUS_LABEL } from "@/lib/claims/status";
import type { AdjusterOption, PartnerOption } from "@/lib/claims/queries";
import {
  hasActiveFilters,
  parseClaimFilters,
  STATUS_FILTER_OPTIONS,
} from "@/lib/claims/search";
import { cx } from "@/lib/cx";
import { AdminSelect } from "./form-controls";

export function ClaimFilters({
  initialSearch,
  adjusters,
  partners,
  resultCount,
  showAdjusterFilter = true,
}: {
  initialSearch: string;
  adjusters: AdjusterOption[];
  partners: PartnerOption[];
  resultCount: number;
  /**
   * Off for an adjuster, whose every option here is inert. `claims_select`
   * scopes them to `assigned_adjuster_id = auth.uid()`, so "Dana Reyes" is
   * always the same set as "Anyone" and "Unassigned" can never match anything —
   * measured: `/admin/claims` reads 2 total, `?adjuster=unassigned` reads 0 and
   * "Nothing matches those filters". `nav.ts` states the rule: a control that is
   * never usable is not information.
   */
  showAdjusterFilter?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [isPending, startTransition] = useTransition();

  const [term, setTerm] = useState(initialSearch);
  const [failed, setFailed] = useState(false);
  const sort = parseClaimSort(params.get("sort") ?? undefined, params.get("dir") ?? undefined);

  function withParam(key: string, value: string, direction?: string): string {
    const next = new URLSearchParams();
    for (const field of ["status", "adjuster", "partner", "vendor", "sort", "dir", "search"]) {
      const current = params.get(field);
      if (current && (field !== "search" || initialSearch)) next.set(field, current);
    }
    if (value) next.set(key, value);
    else next.delete(key);
    if (direction) next.set("dir", direction);
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  }

  function search(clear = false) {
    setFailed(false);
    startTransition(async () => {
      try {
        const marker = await setClaimSearch(clear ? "" : term);
        if (!marker) setTerm("");
        router.replace(clear ? clearHref : withParam("search", marker), { scroll: false });
      } catch {
        setFailed(true);
      }
    });
  }

  const filters = parseClaimFilters({
    status: params.get("status") ?? undefined,
    adjuster: params.get("adjuster") ?? undefined,
    partner: params.get("partner") ?? undefined,
    vendor: params.get("vendor") ?? undefined,
    q: term,
  });
  const active = Boolean(initialSearch) || hasActiveFilters(filters);
  const formerAdjuster = filters.adjusterId &&
    !["unassigned", "needs-reassignment"].includes(filters.adjusterId) &&
    !adjusters.some((person) => person.id === filters.adjusterId)
    ? filters.adjusterId
    : null;

  // Clearing the filters clears the filters. The chosen ordering is a way of
  // reading the list rather than a restriction on it, so it survives.
  const cleared = new URLSearchParams();
  if (params.get("sort")) cleared.set("sort", params.get("sort") as string);
  if (params.get("dir")) cleared.set("dir", params.get("dir") as string);
  const clearHref = cleared.toString() ? `${pathname}?${cleared}` : pathname;

  return (
    <div className="flex flex-wrap items-end gap-3 pb-[clamp(14px,1.6vw,20px)]">
      <form
        method="post"
        className="min-w-[min(100%,290px)] flex-1 sm:max-w-[410px]"
        onSubmit={(event) => {
          event.preventDefault();
          search();
        }}
      >
        <label
          htmlFor="claim-search"
          className="mb-[5px] block text-[11px] uppercase leading-[1.4] tracking-[0.13em] text-ink/55"
        >
          Search
        </label>
        <div className="flex items-stretch gap-2">
          <input
            id="claim-search"
            autoComplete="off"
            maxLength={80}
            type="search"
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            placeholder="Reference, homeowner, address, carrier"
            className={cx(
              "min-h-[34px] min-w-0 w-full rounded-md border border-ink/15 bg-canvas/70 px-[9px] py-[6px] text-[13px] leading-[1.5] text-ink caret-accent",
              "transition-colors duration-150 placeholder:text-ink/32 hover:border-ink/40 focus-visible:border-accent focus-visible:outline-offset-0",
            )}
          />
          <button
            type="submit"
            disabled={isPending}
            className="rounded-md border border-ink/20 px-3 text-sm text-ink hover:bg-ink/5 disabled:opacity-50"
          >
            Search
          </button>
        </div>
        {failed ? <p role="alert" className="mt-1 text-sm">Search failed. Try again.</p> : null}
      </form>

      <div className="min-w-[150px] xl:hidden">
        <label
          htmlFor="admin-sort"
          className="mb-[5px] block text-[11px] uppercase leading-[1.4] tracking-[0.13em] text-ink/55"
        >
          Sort by
        </label>
        <AdminSelect
          name="sort"
          value={`${sort.key}:${sort.direction}`}
          onChange={(event) => {
            const [key, direction] = event.target.value.split(":");
            startTransition(() => router.replace(withParam("sort", key, direction), { scroll: false }));
          }}
        >
          <option value="updated:desc">Last updated, newest first</option>
          <option value="updated:asc">Last updated, oldest first</option>
          <option value="loss:desc">Loss date, newest first</option>
          <option value="loss:asc">Loss date, oldest first</option>
          <option value="ref:asc">Reference, lowest first</option>
          <option value="ref:desc">Reference, highest first</option>
          <option value="status:asc">Status, earliest stage first</option>
          <option value="status:desc">Status, latest stage first</option>
        </AdminSelect>
      </div>

      <div className="min-w-[150px]">
        <label
          htmlFor="admin-status"
          className="mb-[5px] block text-[11px] uppercase leading-[1.4] tracking-[0.13em] text-ink/55"
        >
          Status
        </label>
        <AdminSelect
          name="status"
          value={params.get("status") ?? ""}
          onChange={(event) =>
            startTransition(() =>
              router.replace(withParam("status", event.target.value), { scroll: false }),
            )
          }
        >
          <option value="">Any status</option>
          {STATUS_FILTER_OPTIONS.map((status) => (
            <option key={status} value={status}>
              {STATUS_LABEL[status]}
            </option>
          ))}
        </AdminSelect>
      </div>

      {showAdjusterFilter ? (
        <div className="min-w-[150px]">
          <label
            htmlFor="admin-adjuster"
            className="mb-[5px] block text-[11px] uppercase leading-[1.4] tracking-[0.13em] text-ink/55"
          >
            Adjuster
          </label>
          <AdminSelect
            name="adjuster"
            value={filters.adjusterId ?? ""}
            onChange={(event) =>
              startTransition(() =>
                router.replace(withParam("adjuster", event.target.value), {
                  scroll: false,
                }),
              )
            }
          >
            <option value="">Anyone</option>
            <option value="unassigned">Unassigned</option>
            <option value="needs-reassignment">Needs reassignment</option>
            {formerAdjuster ? (
              <option value={formerAdjuster}>Selected former adjuster</option>
            ) : null}
            {adjusters.map((adjuster) => (
              <option key={adjuster.id} value={adjuster.id}>
                {adjuster.name}
              </option>
            ))}
          </AdminSelect>
        </div>
      ) : null}

      <div className="min-w-[150px]">
        <label
          htmlFor="admin-partner"
          className="mb-[5px] block text-[11px] uppercase leading-[1.4] tracking-[0.13em] text-ink/55"
        >
          Referred by
        </label>
        <AdminSelect
          name="partner"
          value={params.get("partner") ?? ""}
          onChange={(event) =>
            startTransition(() =>
              router.replace(withParam("partner", event.target.value), { scroll: false }),
            )
          }
        >
          <option value="">Any source</option>
          <option value="none">Direct</option>
          {partners.map((partner) => (
            <option key={partner.id} value={partner.id}>
              {partner.name}
            </option>
          ))}
        </AdminSelect>
      </div>

      {/* Separate from "Referred by" because the two answer different
          questions. Attribution is a decision someone made at triage; the
          vendor link is where the homeowner actually came from, and an owner
          measuring whether a vendor's link is working needs the second one. */}
      <div className="min-w-[150px]">
        <label
          htmlFor="admin-vendor"
          className="mb-[5px] block text-[11px] uppercase leading-[1.4] tracking-[0.13em] text-ink/55"
        >
          Via vendor link
        </label>
        <AdminSelect
          name="vendor"
          value={params.get("vendor") ?? ""}
          onChange={(event) =>
            startTransition(() =>
              router.replace(withParam("vendor", event.target.value), { scroll: false }),
            )
          }
        >
          <option value="">Any link</option>
          <option value="none">No vendor link</option>
          {partners.map((partner) => (
            <option key={partner.id} value={partner.id}>
              {partner.name}
            </option>
          ))}
        </AdminSelect>
      </div>

      <p
        aria-live="polite"
        className={cx(
          "ml-auto pb-[8px] text-[12px] leading-[1.4] transition-opacity duration-150",
          isPending ? "text-ink/30" : "text-ink/55",
        )}
      >
        <span className="tabular-nums">{resultCount}</span>{" "}
        {resultCount === 1 ? "claim" : "claims"}
        {active ? (
          <>
            {" · "}
            <button
              type="button"
              disabled={isPending}
              onClick={() => search(true)}
              className="tap-block text-accent no-underline transition-colors duration-150 hover:text-accent-300"
            >
              Clear
            </button>
          </>
        ) : null}
      </p>
    </div>
  );
}
