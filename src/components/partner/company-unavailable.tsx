import { PortalShell } from "@/components/auth/portal-shell";
import { site, telHref } from "@/lib/site";

export function CompanyUnavailable({ identity }: { identity: { name: string; role: string } }) {
  return (
    <PortalShell surface="Partner portal" heading="Company access is unavailable." identity={identity}>
      <p>We could not find an active company for this account. You cannot view or send referrals yet.</p>
      <p className="mt-4">
        <a className="text-accent underline" href={telHref}>Call CMG at {site.phone}</a> to check your access.
      </p>
    </PortalShell>
  );
}
