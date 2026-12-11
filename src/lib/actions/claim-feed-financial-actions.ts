"use server";

import { z } from "zod";
import { isUuid } from "@/lib/admin/paging";
import { parseFigure } from "@/lib/claims/money-fields";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/authz";
import { claimCapabilities } from "@/lib/claims/capabilities";
import { notifyCustomerOfReply } from "@/lib/claims/notify";
import { isClaimStatus, type ClaimStatus } from "@/lib/claims/status";
import { createClient } from "@/lib/supabase/server";
import {
  GENERIC_ERROR,
  submittedValues,
  type FormState,
} from "./types";

const NOT_YOURS =
  "That claim is not available to you, or it no longer exists. Ask the owner if you need it reassigned.";

const REFUSED_BY_RLS =
  "You do not hold the authority to change this claim. Status and assignment belong to the owner and to the adjuster the claim is assigned to.";

type ClaimRow = {
  id: string;
  claim_ref: string;
  status: ClaimStatus;
  assigned_adjuster_id: string | null;
};

async function loadClaimForWrite(
  claimId: string,
): Promise<{ claim: ClaimRow } | { error: FormState }> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(claimId)) {
    return { error: { status: "error", message: NOT_YOURS } };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("claims")
    .select("id, claim_ref, status, assigned_adjuster_id")
    .eq("id", claimId)
    .maybeSingle();

  if (error || !data || !isClaimStatus(data.status)) {
    return { error: { status: "error", message: NOT_YOURS } };
  }

  return { claim: { ...data, status: data.status } };
}

function revalidateClaim(claimId: string) {
  revalidatePath(`/admin/claims/${claimId}`, "layout");
  revalidatePath("/admin/claims");
  revalidatePath("/admin");
}

const EVENT_VISIBILITIES = ["internal", "customer", "partner", "shared"] as const;
type EventVisibility = (typeof EVENT_VISIBILITIES)[number];

function isEventVisibility(value: string): value is EventVisibility {
  return (EVENT_VISIBILITIES as readonly string[]).includes(value);
}

export async function postClaimEvent(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const session = await requireStaff("/admin");
  const claimId = String(formData.get("claimId") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();
  const visibility = String(formData.get("visibility") ?? "internal");
  const replyToId = String(formData.get("replyToId") ?? "").trim();
  const typed = submittedValues(formData, ["body"]);

  const loaded = await loadClaimForWrite(claimId);
  if ("error" in loaded) return { ...loaded.error, values: typed };
  const { claim } = loaded;

  if (body.length === 0) {
    return {
      status: "error",
      fieldErrors: { body: "Write something before posting." },
      message: "Check the highlighted field and post again.",
      values: typed,
    };
  }

  if (body.length > 4000) {
    return {
      status: "error",
      fieldErrors: {
        body: "That is longer than a feed entry can hold (4,000 characters).",
      },
      message: "Check the highlighted field and post again.",
      values: typed,
    };
  }

  if (!isEventVisibility(visibility)) {
    return { status: "error", message: "Pick who should see this entry.", values: typed };
  }

  const can = claimCapabilities(
    { userId: session.userId, role: session.role },
    { assignedAdjusterId: claim.assigned_adjuster_id },
  );

  if (!can.canPostShared && (visibility === "partner" || visibility === "shared")) {
    return {
      status: "error",
      message:
        "Entries visible to the referring partner are posted by the owner or the assigned adjuster.",
      values: typed,
    };
  }

  const supabase = await createClient();
  let authorId: string | null | undefined;
  if (replyToId) {
    const unavailable = {
      status: "error" as const,
      message: "Open the homeowner’s question and try again.",
      values: typed,
    };
    if (!isUuid(replyToId) || visibility !== "customer") return unavailable;
    const question = await supabase
      .from("claim_events")
      .select("author_id")
      .eq("id", replyToId)
      .eq("claim_id", claimId)
      .eq("type", "question")
      .eq("visibility", "customer")
      .maybeSingle();
    if (question.error || !question.data) return unavailable;
    authorId = question.data.author_id;
  }

  const { data, error } = await supabase
    .from("claim_events")
    .insert({
      claim_id: claimId,
      type: replyToId ? "reply" : "note",
      reply_to_id: replyToId || null,
      body,
      author_id: session.userId,
      visibility,
    })
    .select("id");

  if (error) {
    console.error("[claims] event insert failed", error.message);
    return { status: "error", message: GENERIC_ERROR, values: typed };
  }

  if ((data?.length ?? 0) === 0) {
    return { status: "error", message: REFUSED_BY_RLS, values: typed };
  }

  const notifyWarning =
    visibility === "customer" || visibility === "shared"
      ? await notifyCustomerOfReply({ claimId, body, authorId })
      : null;

  revalidateClaim(claimId);
  if (replyToId) revalidatePath("/admin/questions");
  return {
    status: "success",
    message: notifyWarning ? `Posted. ${notifyWarning}` : "Posted.",
  };
}

export async function saveClaimFinancials(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const session = await requireStaff("/admin");
  const claimId = String(formData.get("claimId") ?? "").trim();
  const typed = submittedValues(formData, [
    "settlementAmount",
    "feePercent",
    "notes",
  ]);

  const loaded = await loadClaimForWrite(claimId);
  if ("error" in loaded) return { ...loaded.error, values: typed };
  const { claim } = loaded;

  const can = claimCapabilities(session, { assignedAdjusterId: claim.assigned_adjuster_id });
  if (!can.canSeeFinancials) return { status: "error", message: NOT_YOURS, values: typed };

  const version = String(formData.get("updatedAt") ?? "");
  if (version && !z.iso.datetime({ offset: true }).safeParse(version).success) {
    return { status: "error", message: "Reload the figures and try again.", values: typed };
  }
  const parsed = parseMoneyFields(formData);
  if ("error" in parsed) return { ...parsed.error, values: typed };

  const supabase = await createClient();
  const fields = {
    settlement_amount: parsed.settlementAmount,
    fee_percent: parsed.feePercent,
    notes: parsed.notes,
    updated_by: session.userId,
  };
  // A first save must never overwrite a row created since the page loaded.
  const table = supabase.from("claim_financials");
  const mutation = version
    ? table.update(fields).eq("claim_id", claimId).eq("updated_at", version)
    : table.insert({ claim_id: claimId, ...fields });
  const { data, error } = await mutation.select("claim_id");

  if (error?.code === "23505" || (!error && data?.length !== 1)) {
    return {
      status: "error",
      message: "The figures changed or are no longer available. Copy your edits and reload before saving.",
      values: typed,
    };
  }
  if (error) {
    return { status: "error", message: GENERIC_ERROR, values: typed };
  }

  revalidateClaim(claimId);
  return { status: "success", message: `Figures saved for ${claim.claim_ref}.` };
}

type MoneyFields = {
  settlementAmount: number | null;
  feePercent: number | null;
  notes: string | null;
};

function parseMoneyFields(formData: FormData): MoneyFields | { error: FormState } {
  const rawAmount = String(formData.get("settlementAmount") ?? "").trim();
  const rawFee = String(formData.get("feePercent") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim() || null;

  const fieldErrors: Record<string, string> = {};

  const settlementAmount = parseFigure(rawAmount, "amount");
  const feePercent = parseFigure(rawFee, "percent");
  if (settlementAmount === undefined || feePercent === undefined) {
    if (settlementAmount === undefined) {
      fieldErrors.settlementAmount =
        "Enter an amount between $0 and $9,999,999,999.99 with up to two decimal places.";
    }
    if (feePercent === undefined) {
      fieldErrors.feePercent = "Enter a percentage between 0 and 100.";
    }
    const flagged = Object.keys(fieldErrors).length;
    return {
      error: {
        status: "error",
        fieldErrors,
        message:
          flagged === 1
            ? "Check the highlighted field and save again."
            : "Check the highlighted fields and save again.",
      },
    };
  }

  return { settlementAmount, feePercent, notes };
}
