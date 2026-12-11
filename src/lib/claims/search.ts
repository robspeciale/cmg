import { ALL_STATUSES, isClaimStatus, type ClaimStatus } from "./status";

export type ClaimFilters = {
  status: ClaimStatus | null;
  adjusterId: string | null;
  partnerId: string | null;
  /**
   * The vendor whose public intake link produced the claim, which is a
   * different fact from `partnerId`: attribution at triage says who CMG credits
   * the referral to, and this says which link the homeowner actually arrived
   * through. They disagree often enough to be worth filtering separately.
   */
  vendorId: string | null;
  /** Normalized text for the private search RPC body. */
  search: string;
};

type ClaimQuery<Q> = {
  eq(column: string, value: string): Q;
  is(column: string, value: null): Q;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Keep the existing treatment of punctuation and wildcard characters. */
export function sanitiseSearch(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[,()*."'\\:%_]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

export function parseClaimFilters(params: {
  status?: string;
  adjuster?: string;
  partner?: string;
  vendor?: string;
  q?: string;
}): ClaimFilters {
  return {
    status:
      typeof params.status === "string" && isClaimStatus(params.status)
        ? params.status
        : null,
    adjusterId:
      typeof params.adjuster === "string" && UUID.test(params.adjuster)
        ? params.adjuster
        : params.adjuster === "unassigned" || params.adjuster === "needs-reassignment"
          ? params.adjuster
          : null,
    partnerId:
      typeof params.partner === "string" && UUID.test(params.partner)
        ? params.partner
        : params.partner === "none"
          ? "none"
          : null,
    // Mirrors `partner` exactly, "none" included: a claim that came in without
    // a vendor link is as real a selection as one that came through a named
    // vendor's link.
    vendorId:
      typeof params.vendor === "string" && UUID.test(params.vendor)
        ? params.vendor
        : params.vendor === "none"
          ? "none"
          : null,
    search: sanitiseSearch(params.q),
  };
}

export function hasActiveFilters(filters: ClaimFilters): boolean {
  return Boolean(
    filters.status ||
      filters.adjusterId ||
      filters.partnerId ||
      filters.vendorId ||
      filters.search,
  );
}

export function applyClaimFilters<Q extends ClaimQuery<Q>>(
  query: Q,
  filters: ClaimFilters,
): Q {
  let next = query;
  if (filters.status) next = next.eq("status", filters.status);

  if (filters.adjusterId === "unassigned") {
    next = next.is("assigned_adjuster_id", null);
  } else if (filters.adjusterId && filters.adjusterId !== "needs-reassignment") {
    next = next.eq("assigned_adjuster_id", filters.adjusterId);
  }

  if (filters.partnerId === "none") {
    next = next.is("partner_company_id", null);
  } else if (filters.partnerId) {
    next = next.eq("partner_company_id", filters.partnerId);
  }

  if (filters.vendorId === "none") {
    next = next.is("intake_referral_partner_id", null);
  } else if (filters.vendorId) {
    next = next.eq("intake_referral_partner_id", filters.vendorId);
  }

  return next;
}

export const STATUS_FILTER_OPTIONS = ALL_STATUSES;
