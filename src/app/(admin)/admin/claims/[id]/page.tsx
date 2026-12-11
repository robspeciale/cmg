import Link from "next/link";
import { randomUUID } from "node:crypto";
import { Panel, PanelBody } from "@/components/admin/admin-shell";
import { Fact, FactList } from "@/components/admin/data-table";
import { ESignPanel } from "@/components/admin/esign-panel";
import { PolicyForm } from "@/components/admin/policy-form";
import { ReassignForm } from "@/components/admin/reassign-form";
import { StatusAdvance } from "@/components/admin/status-advance";
import { loadAdjusters, loadClaimContext } from "@/lib/claims/queries";
import { legalTransitions, transitionBlocks } from "@/lib/claims/transitions";
import {
  formatDateOnly,
  formatTimeOnly,
  formatTimestamp,
  humanizeEnum,
} from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { esignCapabilities } from "@/lib/esign";

export const dynamic = "force-dynamic";

export default async function ClaimOverviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { claim, can } = await loadClaimContext(id);
  const esign = esignCapabilities();

  const supabase = await createClient();
  const letterFee = can.canManage && (claim.status === "under_review" || claim.status === "lor_sent")
    ? await supabase.from("claim_financials").select("fee_percent").eq("claim_id", id).maybeSingle()
    : null;
  if (letterFee?.error) throw new Error("Unable to verify the letter fee.");
  const allowed = await legalTransitions(supabase, claim.status);
  const [blocked, adjusters] = await Promise.all([
    transitionBlocks(supabase, id, allowed),
    can.canManage ? loadAdjusters() : Promise.resolve([]),
  ]);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
      <div className="grid gap-4">
        <Panel title="Where this claim stands">
          <PanelBody>
            {claim.status === "new_intake" ? (
              <Link className="tap-block text-accent underline" href={`/admin/intake?claim=${id}`}>
                Review this submission in Intake
              </Link>
            ) : (
              <StatusAdvance
                claimId={id}
                current={claim.status}
                allowed={allowed.filter((status) => status !== "lor_sent")}
                blocked={blocked}
                canManage={can.canManage}
              />
            )}
          </PanelBody>
        </Panel>

        <Panel title="The loss">
          <PanelBody>
            <FactList columns={2}>
              {/* The time is dropped rather than dashed when it is absent. A
                  partner referral asks for the date only, and "14 Aug 2026 · —"
                  reads as a missing value in a pair; the date on its own reads
                  as the whole answer, which it is. */}
              <Fact
                label={claim.lossTime ? "Date and time of loss" : "Date of loss"}
              >
                <span className="tabular-nums">{formatDateOnly(claim.lossDate)}</span>
                {claim.lossTime ? (
                  <span className="text-ink/55">
                    {" "}
                    · {formatTimeOnly(claim.lossTime)}
                  </span>
                ) : null}
              </Fact>
              <Fact label="Cause">{humanizeEnum(claim.cause)}</Fact>
              <Fact label="What happened" wide>
                <span className="block max-w-[80ch] whitespace-pre-line text-[13.5px] leading-[1.7] text-ink/72">
                  {claim.description}
                </span>
              </Fact>
            </FactList>
          </PanelBody>
        </Panel>

        <Panel title="Policy and carrier">
          <PanelBody>
            {/* Editable, because these three are what the `lor_sent` gate reads
                and a partner referral arrives without them — and until now no
                screen could supply them once the claim had left the intake
                queue. */}
            <PolicyForm
              claimId={id}
              carrier={claim.carrier}
              policyNumber={claim.policyNumber}
              carrierTenure={claim.carrierTenure}
              lorContractType={claim.lorContractType}
              canManage={can.canManage}
            />

            {/* What the panel states rather than takes: a carrier claim number
                is issued by the carrier, and the prior-claim answer and the
                address came from the intake and are not edited here. */}
            <div className="mt-[18px] border-t border-ink/9 pt-[18px]">
              <FactList columns={2}>
                <Fact label="Carrier claim number">
                  {claim.claimNumber ? (
                    <span className="tabular-nums">{claim.claimNumber}</span>
                  ) : (
                    <span className="text-ink/58">Not issued yet</span>
                  )}
                </Fact>
                <Fact label="Prior roof claim">
                  {claim.priorRoofClaim
                    ? humanizeEnum(claim.priorOutcome)
                    : "None reported"}
                </Fact>
                <Fact label="Property">
                  {claim.propertyStreet}
                  {claim.propertyStreet2 ? `, ${claim.propertyStreet2}` : ""}
                  <span className="block text-[13px] text-ink/55">
                    {claim.propertyCity}, {claim.propertyState}{" "}
                    <span className="tabular-nums">{claim.propertyZip}</span>
                  </span>
                </Fact>
              </FactList>
            </div>
          </PanelBody>
        </Panel>
      </div>

      <div className="grid gap-4">
        <Panel title="Letter of representation">
          <PanelBody>
            {letterFee ? (
              <p className="mb-3 text-sm">
                {letterFee.data?.fee_percent == null ? "No fee saved." : `Letter fee from Financials is ${letterFee.data.fee_percent}%.`}{" "}
                <Link href={`/admin/claims/${id}/financials`} className="text-accent underline">Check the fee</Link>{" "}
                and <Link href={`/admin/claims/${id}/claimants`} className="text-accent underline">confirm signer contact details</Link> before sending.
              </p>
            ) : null}
            <ESignPanel
              claimId={id}
              requestId={randomUUID()}
              claimStatus={claim.status}
              esignStatus={claim.esignStatus}
              providerDocumentId={claim.pandaDocDocumentId}
              canManage={can.canManage}
              providerMode={esign.mode}
              electronicReady={esign.canSendElectronically && esign.ready}
              electronicBlocker={
                esign.canSendElectronically
                  ? esign.blocker
                  : "PandaDoc is not configured; manual signing remains available."
              }
            />
          </PanelBody>
        </Panel>

        <Panel title="Assignment">
          <PanelBody>
            <ReassignForm
              claimId={id}
              currentAdjusterId={claim.assignedAdjusterId}
              adjusters={adjusters}
              canManage={can.canManage}
              isOwnCaseload={can.isAssignedAdjuster}
            />
          </PanelBody>
        </Panel>

        {(claim.contractorName || claim.contractorCompany || claim.contractorPhone || claim.contractorEmail) ? (
          <Panel title="Contractor information">
            <PanelBody>
              <FactList columns={1}>
                <Fact label="Name">{claim.contractorName ?? "—"}</Fact>
                <Fact label="Company">{claim.contractorCompany ?? "—"}</Fact>
                <Fact label="Phone">{claim.contractorPhone ?? "—"}</Fact>
                <Fact label="Email">{claim.contractorEmail ?? "—"}</Fact>
              </FactList>
            </PanelBody>
          </Panel>
        ) : null}

        <Panel title="Referral">
          <PanelBody>
            <FactList columns={1}>
              <Fact label="Vendor intake link">{claim.intakeReferralVendor ?? "Direct intake"}</Fact>
              <Fact label="Company">
                {claim.partnerName ?? (
                  <span className="text-ink/55">Direct — no referring company</span>
                )}
              </Fact>
              {claim.referrerName ? (
                <Fact label="Named on the intake">
                  {claim.referrerName}
                  {claim.referrerEmail ? (
                    <span className="block text-[13px] text-ink/58">
                      {claim.referrerEmail}
                    </span>
                  ) : null}
                </Fact>
              ) : null}
            </FactList>
          </PanelBody>
        </Panel>

        <Panel title="Milestones">
          <PanelBody>
            <FactList columns={1}>
              <Fact label="Intake received">{formatTimestamp(claim.createdAt)}</Fact>
              <Fact label="Representation signed">
                {claim.lorSignedAt ? (
                  formatTimestamp(claim.lorSignedAt)
                ) : (
                  <span className="text-ink/38">—</span>
                )}
              </Fact>
              <Fact label="Filed with carrier">
                {claim.filedAt ? (
                  formatTimestamp(claim.filedAt)
                ) : (
                  <span className="text-ink/38">—</span>
                )}
              </Fact>
              {claim.deniedAt ? (
                <Fact label="Denied">{formatTimestamp(claim.deniedAt)}</Fact>
              ) : null}
              <Fact label="Settled">
                {claim.settledAt ? (
                  formatTimestamp(claim.settledAt)
                ) : (
                  <span className="text-ink/38">—</span>
                )}
              </Fact>
            </FactList>
          </PanelBody>
        </Panel>
      </div>
    </div>
  );
}
