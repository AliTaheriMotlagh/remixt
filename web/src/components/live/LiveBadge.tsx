// A live stream's state as a small badge: Live, Back soon, Upcoming, Ended.
// Its own file so cards (the home page, the live directory) don't pull in the
// whole live room — audio engine, Studio store, stage and DJ decks — with it.

import type { LiveStream } from "@/lib/live";

export function LiveBadge({ status }: { status: LiveStream["status"] | "away" }) {
  if (status === "live")
    return (
      <span className="inline-flex items-center gap-1.5 rounded bg-danger px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">
        <span className="live-dot h-1.5 w-1.5 rounded-full bg-white" /> Live
      </span>
    );
  if (status === "away")
    return <span className="rounded bg-drums/90 px-1.5 py-0.5 text-[11px] font-bold uppercase text-black">Back soon</span>;
  return (
    <span className="rounded bg-surface-raised px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-muted">
      {status === "scheduled" ? "Upcoming" : "Ended"}
    </span>
  );
}
