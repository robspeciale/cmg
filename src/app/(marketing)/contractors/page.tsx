import type { Metadata } from "next";
import { Hero } from "@/components/hero";
import { ClosingCta } from "@/components/marketing/closing-cta";
import { PageGlow } from "@/components/marketing/page-glow";
import { StepList } from "@/components/marketing/step-list";
import { Button } from "@/components/ui/button";
import { Card, CardGrid } from "@/components/ui/card-grid";
import { Section } from "@/components/ui/section";
import { claimHref, contractorInquiryHref } from "@/lib/nav";
import { site } from "@/lib/site";

const DESCRIPTION =
  "Ask CMG about a contractor partnership or refer a homeowner. Licensed Florida public adjusters document, file and negotiate the claim.";

export const metadata: Metadata = {
  title: "For Contractors",
  description: DESCRIPTION,
  alternates: { canonical: "/contractors" },
  openGraph: {
    type: "website",
    locale: "en_US",
    siteName: site.name,
    url: "/contractors",
    title: `For Contractors — ${site.name}`,
    description: DESCRIPTION,
  },
};

const BENEFITS = [
  {
    eyebrow: "01",
    title: "Documented repairs",
    body: "We document the damage and explain the proposed repairs to the insurance company.",
  },
  {
    eyebrow: "02",
    title: "More time to sell",
    body: "We manage the entire claims process, so your sales reps aren't chasing adjusters and paperwork. They spend their time where it pays — selling the next job.",
  },
  {
    eyebrow: "03",
    title: "Less risk",
    body: "Negotiating claims without a license can cost a contractor their business. With CMG on the file, the adjusting is done by licensed public adjusters — your company stays clear of it.",
  },
  {
    eyebrow: "04",
    title: "Claim updates",
    body: "Invited partners can see summaries and milestones for their referrals. The homeowner’s private documents stay private.",
  },
] as const;

const REFERRAL_STEPS = [
  {
    label: "Step 1",
    title: "You refer",
    body: "Your rep spots covered damage and introduces us. One call or a form — we take it from there.",
  },
  {
    label: "Step 2",
    title: "We adjust",
    body: "We document, file and negotiate the homeowner's claim, keeping you and the client informed throughout.",
  },
  {
    label: "Step 3",
    title: "You build",
    body: "You and the homeowner agree on the repairs and schedule the work.",
  },
] as const;

export default function ContractorsPage() {
  return (
    <>
      <PageGlow />

      <Hero
        variant="compact"
        scale="lg"
        kicker="For roofing & restoration contractors"
        headline={
          <>
            We handle the claim.{" "}
            <span className="text-accent-300">You handle the roof.</span>
          </>
        }
        body="Ask about working with CMG or refer a claim with the homeowner. Our licensed public adjusters represent homeowners while you focus on repairs."
        actions={
          <>
            <Button href={contractorInquiryHref}>Become a referral partner</Button>
            <Button href={claimHref} variant="secondary">Refer a claim</Button>
          </>
        }
      />

      <Section space="none" containerClassName="pb-[clamp(56px,7vw,96px)]">
        <CardGrid track="md">
          {BENEFITS.map((benefit) => (
            <Card
              key={benefit.title}
              size="lg"
              titleAs="h2"
              eyebrow={benefit.eyebrow}
              title={benefit.title}
            >
              {benefit.body}
            </Card>
          ))}
        </CardGrid>
      </Section>

      <Section tone="section" space="lg" aria-label="How the referral works">
        <h2 className="mb-[clamp(40px,5vw,64px)] max-w-[18ch] text-display-6 font-medium leading-[1.12] tracking-[-0.03em]">
          How the referral works.
        </h2>
        <StepList steps={REFERRAL_STEPS} />
      </Section>

      <Section space="xl">
        <ClosingCta
          measure="md"
          heading="Add claims expertise to your crew."
          intro="Tell us about your company and the areas you serve. We’ll explain how the partnership works."
          actions={
            <>
              <Button href={contractorInquiryHref}>Become a partner</Button>
              <Button href={claimHref} variant="secondary">Refer a claim</Button>
            </>
          }
        />
      </Section>
    </>
  );
}
