"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

// The song splitter's status and the uploads tray in the corner of every
// page. They pull in the split queue, the splitter, the MP3 encoder and the
// Studio's store (~200 kB compressed), and they only ever show something to
// a signed-in member who is adding songs or mining. So: nothing at all for
// visitors, and for members only once the page has loaded, so they never
// compete with the page itself for a slow connection (pages took 5 s+ to
// show on phones while this downloaded first). Pages that use these modules
// themselves (/upload, /studio) already have them and lose nothing.
const SplitterStatus = dynamic(() => import("./SplitterStatus"), { ssr: false });
const BackgroundActivity = dynamic(() => import("./UploadActivity").then((m) => m.BackgroundActivity), { ssr: false });

/**
 * True once the page has loaded and the browser had a moment to breathe — or
 * 4 s after it showed, whichever comes first: where Google's ad host never
 * answers (Iran without a VPN) the page's load event doesn't come for minutes.
 */
function useAfterLoad(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let idleId: number | null = null;
    const fallback = window.setTimeout(() => setReady(true), 4_000);
    const go = () => {
      const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 200));
      idleId = idle(() => setReady(true), { timeout: 3_000 });
    };
    if (document.readyState === "complete") go();
    else window.addEventListener("load", go, { once: true });
    return () => {
      window.removeEventListener("load", go);
      window.clearTimeout(fallback);
      if (idleId === null) return;
      if (window.cancelIdleCallback) window.cancelIdleCallback(idleId);
      else window.clearTimeout(idleId);
    };
  }, []);
  return ready;
}

/** Pages whose own code already includes the uploads and the splitter: no reason to wait there. */
const HAS_IT = /^\/(upload|studio|library|dj)(\/|$)/;

export default function LazyActivity({ signedIn, userId }: { signedIn: boolean; userId: string | null }) {
  const loaded = useAfterLoad();
  const pathname = usePathname() ?? "";
  // On /upload a song picked in the first second must already be kept for this account (crash recovery).
  const ready = loaded || HAS_IT.test(pathname);
  if (!signedIn || !ready) return null;
  return (
    <>
      <SplitterStatus signedIn={signedIn} />
      <BackgroundActivity signedIn={signedIn} userId={userId} />
    </>
  );
}
