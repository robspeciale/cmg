"use server";

import { requireStaff } from "@/lib/authz";
import { writeClaimSearch } from "@/lib/claims/private-search";

export async function setClaimSearch(term: string) {
  const { userId } = await requireStaff("/admin/claims");
  return writeClaimSearch(userId, term);
}
