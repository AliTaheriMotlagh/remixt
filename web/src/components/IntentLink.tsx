"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";
import { loadedAs } from "@/lib/client/navigation";
import { crossesIsolation } from "@/lib/isolation";

/**
 * A link for the menus, tab bar and footer, which are on every page: it
 * fetches the next page when someone shows they're about to go there (a
 * pointer over it, a finger down on it, keyboard focus), not the moment it
 * scrolls into view. In view, the top bar and the footer asked the server
 * for ~15–40 pages on every visit: on a slow phone connection that fought
 * the page itself for bandwidth, and every one of them reached the server
 * (pages being prefetched are never served from the edge cache).
 *
 * Never for a page across the isolation line (Studio, upload, library…):
 * going there is a full page load (IsolationBoundary), so what was fetched
 * would be thrown away.
 */
export default function IntentLink({ href, onPointerEnter, onTouchStart, onFocus, ...rest }: Omit<ComponentProps<typeof Link>, "href" | "prefetch"> & { href: string }) {
  const router = useRouter();
  const warm = () => {
    if (!href.startsWith("/") || href.startsWith("//")) return;
    try {
      if (crossesIsolation(loadedAs(), new URL(href, location.origin).pathname)) return;
      router.prefetch(href);
    } catch {
      // A prefetch is only a head start.
    }
  };
  return (
    <Link
      href={href}
      prefetch={false}
      onPointerEnter={(e) => {
        warm();
        onPointerEnter?.(e);
      }}
      onTouchStart={(e) => {
        warm();
        onTouchStart?.(e);
      }}
      onFocus={(e) => {
        warm();
        onFocus?.(e);
      }}
      {...rest}
    />
  );
}
