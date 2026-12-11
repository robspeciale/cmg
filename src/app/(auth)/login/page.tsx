import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { signOut } from "@/lib/actions/auth";
import { landingPathFor, safeNextPath } from "@/lib/auth/roles";
import { getSession, requireOpenPath } from "@/lib/authz";
import { site, telHref } from "@/lib/site";
import { LoginForm } from "./login-form";

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
};

const NOTICES: Record<string, string> = {
  /* Reached when the address already had an account — whose password the
     invitation never changes — and also when a brand-new account was created
     but the automatic sign-in failed. The wording holds for both. The new
     password typed on the invitation page is the one people try first, so the
     way back is named: the "Forgot password?" link the login form always
     shows under the password box. */
  "invite-accepted":
    "Your invitation is accepted. Please sign in. If you already had a CMG account with this email, use the password you already had. It did not change. Forgot it? Click “Forgot password?” under the password box to get a reset link.",
  /* The invitation asked for one kind of access and the address already held
     another — a contractor with a partner login who has also filed a claim of
     his own, most often. His account is not rewritten to match the invitation,
     so what he needs to know is that nothing about his sign-in has changed and
     the new claim is attached to it. */
  "invite-linked":
    "Your invitation is accepted and attached to the account you already have. Nothing about your sign-in has changed — use your existing password.",
  "password-reset":
    "Your password changed. Sign in with your new password. Other devices must sign in again when their current access expires.",
  "password-changed":
    "Your password changed. Sign in with your new password. Other devices must sign in again when their current access expires.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  requireOpenPath("/login");
  const params = await searchParams;
  const rawNext = Array.isArray(params.next) ? params.next[0] : params.next;
  const next = safeNextPath(rawNext);
  const noticeKey = Array.isArray(params.notice) ? params.notice[0] : params.notice;

  // A failed sign-out can leave a valid session. Show the retry before the session redirect.
  if (noticeKey === "sign-out-failed" || noticeKey === "reset-sign-out-failed") {
    return (
      <AuthShell
        kicker="Account access"
        heading="Check your sign-out."
        intro={
          <span role="alert">
            {noticeKey === "reset-sign-out-failed" ? "Your password changed. " : null}
            We could not confirm that all devices signed out. Try again before leaving this device.
          </span>
        }
        footer={
          <a href={telHref} className="text-accent underline underline-offset-4">
            Call CMG at {site.phone} for help
          </a>
        }
      >
        <form action={signOut}>
          <Button type="submit" className="w-full">Try signing out again</Button>
        </form>
      </AuthShell>
    );
  }

  const session = await getSession();
  if (session) redirect(next ?? landingPathFor(session.role));

  /* `Object.hasOwn`, not a bare index — the same bug already fixed once in
     src/lib/claims/status.ts, reintroduced here when `invite-linked` extended
     the map without anyone revisiting the lookup.

     `NOTICES[noticeKey]` walks the prototype chain, so `?notice=toString`,
     `?notice=constructor` and `?notice=hasOwnProperty` each resolved to a
     *function*, which was then handed to JSX as a child. React refuses to render
     a function and throws, and this is an unauthenticated route: a hand-typed
     query string turned the sign-in page into a 500. Verified: `?notice=toString`
     returned 500 before this line changed and 200 after.

     Read once into a local rather than indexed twice, so the guard and the value
     cannot drift apart later. */
  const notice =
    noticeKey && Object.hasOwn(NOTICES, noticeKey) ? NOTICES[noticeKey] : undefined;

  return (
    <AuthShell
      kicker="Client & partner access"
      heading="Sign in to your claim."
      intro={
        notice ? (
          <span className="text-ink/85">{notice}</span>
        ) : (
          "Accounts are issued by invitation. If you filed a claim with us and have not had an invitation yet, we will send one when your claim is accepted."
        )
      }
      footer={
        <>
          Trouble signing in? Call{" "}
          <a href={telHref} className="text-accent underline underline-offset-4">
            {site.phone}
          </a>{" "}
          and we will sort it out with you.
        </>
      }
    >
      <LoginForm next={next} />
    </AuthShell>
  );
}
