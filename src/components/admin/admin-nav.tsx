"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { cx } from "@/lib/cx";
import { isAdminRouteActive, type AdminNavItem } from "./nav";

export type NavCounts = { intake: number | null; leads: number | null };

/** Keep every staff section accessible on a phone without sideways scrolling. */
export function AdminNav({
  items,
  counts,
}: {
  items: AdminNavItem[];
  counts: NavCounts;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const previousPathname = useRef(pathname);
  const rail = useRef<HTMLDivElement>(null);

  // The shared layout persists across navigation, so refresh its queue counts.
  useEffect(() => {
    if (previousPathname.current === pathname) return;
    previousPathname.current = pathname;
    router.refresh();
  }, [pathname, router]);

  // Keep the active link visible when the horizontal menu is constrained.
  useEffect(() => {
    rail.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ inline: "start", block: "nearest" });
  }, [pathname]);

  return (
    <nav
      aria-label="Workspace"
      className="border-b border-ink/10 bg-canvas/82 backdrop-blur-[14px]"
    >
      <label className="flex items-center gap-3 px-4 py-2 text-sm lg:hidden">
        All sections
        <select
          className="min-h-11 min-w-0 flex-1 rounded-md border border-ink/20 bg-canvas px-3 text-base"
          value={items.find((item) => isAdminRouteActive(pathname, item.href))?.href ?? ""}
          onChange={(event) => router.push(event.target.value)}
        >
          {items.map((item) => {
            const count = item.badge ? counts[item.badge] : null;
            return (
              <option key={item.href} value={item.href}>
                {item.label}{count === null ? "" : ` (${count})`}
              </option>
            );
          })}
        </select>
      </label>
      <div
        ref={rail}
        className="scroll-x-edged mx-auto max-lg:hidden w-full max-w-[1440px] px-[clamp(16px,3vw,40px)] [--panel-fill:var(--color-canvas)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <ul className="flex min-w-max items-stretch gap-1">
          {items.map((item) => {
            const active = isAdminRouteActive(pathname, item.href);
            const count = item.badge ? counts[item.badge] : 0;

            return (
              <li key={item.href} className="flex">
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  onFocus={(event) =>
                    event.currentTarget.scrollIntoView({
                      inline: "nearest",
                      block: "nearest",
                    })
                  }
                  className={cx(
                    "relative flex scroll-mx-1 items-center gap-2 whitespace-nowrap px-3 py-[14px] text-[13px] leading-[1.4] no-underline focus-visible:outline-offset-[-2px]",
                    "transition-colors duration-150",
                    "after:absolute after:inset-x-2 after:-bottom-px after:h-[2px] after:content-['']",
                    active
                      ? "text-ink after:bg-accent"
                      : "text-ink/58 after:bg-transparent hover:text-ink/90 hover:after:bg-ink/20",
                  )}
                >
                  {item.label}
                  {item.badge && count !== null ? <NavCount count={count} tone={item.badge} /> : null}
                  <NavPending />
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}

/**
 * The clicked destination, while its page is still being built.
 *
 * `useLinkStatus` reports the pending state of the enclosing `Link`, so the
 * feedback belongs to the item that was actually clicked rather than to a piece
 * of state that has to guess which one it was. It answers the first question a
 * click asks — *did that land?* — while `loading.tsx` answers the second, in
 * the body, about what is arriving. Without it a slow route left the reader
 * looking at the old page with no mark anywhere on the screen.
 *
 * The mark is the same 2px rule the active state uses, drawn in a dimmed accent
 * and travelling: the destination is adopting the marker the current page still
 * holds. Nothing moves in the layout, so the rail cannot reflow under a thumb
 * mid-tap.
 */
function NavPending() {
  const { pending } = useLinkStatus();
  if (!pending) return null;

  return (
    <span
      aria-hidden="true"
      className="absolute inset-x-2 -bottom-px h-[2px] animate-pulse bg-accent/55"
    />
  );
}

/**
 * Zero renders as a hairline dash, not as "0". A queue at zero is the good
 * state and should look quiet; a numeral there competes with the one queue that
 * actually has work in it.
 */
function NavCount({ count, tone }: { count: number; tone: "intake" | "leads" }) {
  if (count === 0) {
    return (
      <span aria-hidden="true" className="text-[11px] leading-none text-ink/25">
        —
      </span>
    );
  }

  return (
    <span
      className={cx(
        "min-w-[18px] rounded-full px-[5px] py-[2px] text-center text-[11px] font-medium leading-[1.3] tabular-nums",
        // Intake is the only queue where an item sitting untouched is a
        // problem, so it is the only one that gets the accent.
        tone === "intake"
          ? "bg-accent/16 text-accent-300"
          : "bg-ink/10 text-ink/65",
      )}
    >
      {count}
      <span className="sr-only"> waiting</span>
    </span>
  );
}
