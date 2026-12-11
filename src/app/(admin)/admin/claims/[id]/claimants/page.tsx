import type { Metadata } from "next";
import { EmptyState, Panel } from "@/components/admin/admin-shell";
import { ClaimantInvite } from "@/components/admin/claimant-invite";
import { ListPager, listMeta } from "@/components/admin/list-pager";
import {
  clampPage,
  firstParam,
  offsetBounds,
  parsePageNumber,
} from "@/lib/admin/paging";
import { loadClaimContext } from "@/lib/claims/queries";
import { claimantContacts } from "@/lib/claims/claimant-contacts";
import { formatTimestamp } from "@/lib/format";
import { isSurfaceOpen } from "@/lib/site-mode";
import { createClient } from "@/lib/supabase/server";
import { collectPostgrestPages } from "@/lib/supabase/collect-pages";

export const dynamic = "force-dynamic";

/* Its own title, so the six tabs of one claim are six distinct tabs in a
   strip rather than six copies of the reference. */
export const metadata: Metadata = { title: "Claimants" };

/**
 * Twenty-five, and paged by offset rather than by cursor.
 *
 * Offset is the wrong tool for a feed, because a row arriving at the top shifts
 * every later row down by one and the row on the page boundary is skipped. This
 * list is the opposite shape: it opens with the primary claimant and then runs
 * *oldest first*, so a new claimant appends to the end and nothing already on
 * screen moves. The failure offset is avoided for cannot occur here, and the
 * alternative would be a three-part `(is_primary, created_at, id)` cursor to buy
 * a property the ordering already has.
 *
 * The count is still a real `count: "exact"` — the same one the tab-strip badge
 * reads — because that is what the header was getting wrong.
 */
const PAGE_SIZE = 25;

export default async function ClaimantsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { claim, can } = await loadClaimContext(id);
  const raw = await searchParams;
  const supabase = await createClient();
  const inviteOpen = isSurfaceOpen("/invite");

  const { count: total, error: countError } = await supabase
    .from("claimants")
    .select("id", { count: "exact", head: true })
    .eq("claim_id", id);

  if (countError || total === null) throw new Error("Unable to load claimants.");
  const page = clampPage(parsePageNumber(firstParam(raw, "page")), total, PAGE_SIZE);
  const { from, to } = offsetBounds(page, PAGE_SIZE);

  const [claimants, invites] = await Promise.all([
    supabase
      .from("claimants")
      .select("id, first_name, last_name, email, phone, initials, is_primary, user_id, created_at")
      .eq("claim_id", id)
      .order("is_primary", { ascending: false })
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
    can.canManage
      ? collectPostgrestPages((rangeFrom, rangeTo) =>
          supabase
            .rpc("pending_homeowner_invites", { p_claim_ids: [id] })
            .order("email", { ascending: true })
            .range(rangeFrom, rangeTo),
        )
      : Promise.resolve([]),
  ]);

  const pending = new Map(invites.map((row) => [row.email.toLowerCase(), row]));
  if (claimants.error || !claimants.data) throw new Error("Unable to load claimants.");
  const rows = (await claimantContacts(supabase, claimants.data)).map((row) => ({
    ...row,
    invitation: pending.get(row.email.toLowerCase()),
  }));
  const count = total;

  const base = `/admin/claims/${id}/claimants`;
  const pageHref = (target: number) =>
    target <= 1 ? base : `${base}?page=${target}`;

  return (
    <Panel
      title="Claimants"
      meta={`${listMeta(rows.length, count, "claimant", "claimants")} on ${claim.claimRef}`}
    >
      {rows.length === 0 ? (
        <EmptyState headline="No claimants on this claim.">
          A claim created from the public intake form always carries at least the
          homeowner who submitted it.
        </EmptyState>
      ) : (
        <>
        <ul className="divide-y divide-ink/8">
          {rows.map((person) => (
            <li
              key={person.id}
              className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-[clamp(14px,1.6vw,20px)] py-[15px]"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h3 className="text-[14px] font-medium leading-[1.35] tracking-[-0.01em]">
                    {`${person.first_name} ${person.last_name}`.trim()}
                  </h3>
                  {person.is_primary ? (
                    <span className="rounded-full border border-accent/35 px-[8px] py-[2px] text-[10.5px] uppercase leading-[1.4] tracking-[0.11em] text-accent/85">
                      Primary
                    </span>
                  ) : null}
                </div>

                <p className="mt-[5px] flex flex-wrap gap-x-4 text-[12.5px] leading-[1.5]">
                  <a
                    href={`mailto:${person.email}`}
                    className="tap-block text-ink/72 no-underline transition-colors duration-150 hover:text-accent"
                  >
                    {person.email}
                  </a>
                  {person.phone ? (
                    <a
                      href={`tel:${person.phone.replace(/[^\d+]/g, "")}`}
                      className="tap-block tabular-nums text-ink/72 no-underline transition-colors duration-150 hover:text-accent"
                    >
                      {person.phone}
                    </a>
                  ) : person.emailOnly ? <span>Email only</span> : null}
                </p>

                <p className="mt-[5px] text-[12px] leading-[1.45] text-ink/58">
                  {person.user_id
                    ? "Linked to an account"
                    : !can.canManage
                      ? "No linked account"
                      : person.invitation
                        ? `Invitation expires ${formatTimestamp(person.invitation.expires_at)}`
                        : "No invitation outstanding"}
                  <span className="text-ink/55">
                    {" "}
                    · added {formatTimestamp(person.created_at)}
                  </span>
                </p>
              </div>

              <ClaimantInvite
                claimantId={person.id}
                hasAccount={Boolean(person.user_id)}
                portalActive={person.portalActive}
                isOwner={can.isOwner}
                hasPendingInvite={Boolean(person.invitation)}
                acceptanceInProgress={Boolean(person.invitation?.acceptance_in_progress)}
                canInvite={can.canManage}
                inviteOpen={inviteOpen}
              />
            </li>
          ))}
        </ul>

        <ListPager
          label="Claimant pages"
          noun="claimant"
          pluralNoun="claimants"
          placement="footer"
          shown={rows.length}
          total={count}
          prevHref={page > 1 ? pageHref(page - 1) : null}
          nextHref={from + rows.length < count ? pageHref(page + 1) : null}
          startHref={page > 1 ? base : null}
        />
        </>
      )}
    </Panel>
  );
}
