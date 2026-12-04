"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import RemixtMark from "@/components/RemixtMark";
import { reportProblem } from "@/lib/client/problems";
import { isConnectionError } from "@/lib/client/connection";

/** How many times this page has already retried by itself in this tab (so a page that keeps failing stops). */
function retriesSoFar(path: string): number {
  try {
    return Number(sessionStorage.getItem(`page-retry:${path}`) ?? 0);
  } catch {
    return 0;
  }
}
function noteRetry(path: string, n: number) {
  try {
    sessionStorage.setItem(`page-retry:${path}`, String(n));
  } catch {
    // Private mode: one retry is still tried.
  }
}

/** Shown instead of a blank page when something on a page throws. */
export default function Error({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const connection = isConnectionError(error);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const path = location.pathname;
    const tries = retriesSoFar(path);
    // A dropped connection: ask again by itself, once now and again when the device is back online.
    // Only a page that still fails after that is the owner's to hear about.
    if (connection && tries < 2) {
      if (!navigator.onLine) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- reflects the device's state once
        setOffline(true);
        const back = () => {
          noteRetry(path, tries + 1);
          retry();
        };
        addEventListener("online", back, { once: true });
        return () => removeEventListener("online", back);
      }
      const timer = setTimeout(() => {
        noteRetry(path, tries + 1);
        retry();
      }, 1_500);
      return () => clearTimeout(timer);
    }
    // An error caught here never reaches the window's error handler: the owner hears of it from here.
    reportProblem({
      kind: "error",
      message: `Page crashed: ${error?.name ?? "Error"}: ${error?.message ?? ""}`,
      path,
      detail: [connection && `still failing after ${tries} automatic retries`, error?.digest && `digest ${error.digest}`, error?.stack?.split("\n").slice(0, 6).join("\n")]
        .filter(Boolean)
        .join("\n"),
    });
  }, [error, connection, retry]);

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4 py-16 text-center">
      <RemixtMark variant="bars" className="h-16 w-16 opacity-80" />
      <h1 className="mt-6 text-2xl font-bold">{connection ? "The connection dropped" : "Something went off-beat"}</h1>
      <p className="mt-2 max-w-md text-sm text-muted">
        {connection
          ? offline
            ? "You're offline. This page comes back by itself when you're connected again."
            : "The page didn't arrive in one piece. Trying again…"
          : "This page hit an error. Try again — if it keeps happening, head back to the library."}
      </p>
      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <button
          // A code piece that didn't arrive is fetched again only by a full reload.
          onClick={() => (connection ? location.reload() : retry())}
          className="rounded-xl bg-brand px-5 py-3 text-sm font-semibold text-white hover:bg-brand-strong"
        >
          Try again
        </button>
        <Link
          href="/library"
          className="rounded-xl border border-border bg-surface px-5 py-3 text-sm font-semibold hover:bg-surface-hover"
        >
          Go to the library
        </Link>
      </div>
      <a href="#feedback" className="mt-6 text-sm text-brand-strong hover:underline">
        Tell us what you were doing →
      </a>
    </div>
  );
}
