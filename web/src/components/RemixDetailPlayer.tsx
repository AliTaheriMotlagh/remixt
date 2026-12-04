"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, ChevronDown, ChevronRight } from "lucide-react";
import StudioTransport from "./StudioTransport";
import MixWaveform from "./MixWaveform";
import OriginalsIntro from "./OriginalsIntro";
import StudioShortcuts from "./studio/StudioShortcuts";
import Arrangement from "./studio/Arrangement";
import LaneInspector from "./studio/LaneInspector";
import ContextMenuHost from "./studio/ContextMenu";
import StudioNotice from "./studio/StudioNotice";
import { audioEngine } from "@/lib/client/audioEngine";
import { laneFromApi, projectFromApi, type RemixLaneApi } from "@/lib/client/remixLanes";
import { useStudioStore } from "@/lib/client/studioStore";
import { resetHistory } from "@/lib/client/studioHistory";
import type { User } from "@/lib/auth";
import { setPlayingRemix } from "@/lib/client/mediaSession";
import { listening } from "@/lib/client/listens";

export default function RemixDetailPlayer({
  remixId,
  title,
  artistName,
  cover,
  user,
  isOwner = false,
}: {
  /** It's the signed-in person's own remix: the Studio edits it, and saving updates it. */
  isOwner?: boolean;
  remixId: string;
  title: string;
  artistName: string;
  /** The cover's URL, shown on the lock screen while it plays. */
  cover: string | null;
  user: User | null;
}) {
  const lanes = useStudioStore((s) => s.lanes);
  const loadRemix = useStudioStore((s) => s.loadRemix);
  const [loading, setLoading] = useState(true);
  const [showMixer, setShowMixer] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/remixes/${remixId}`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        loadRemix(
          (data.lanes as RemixLaneApi[]).map(laneFromApi),
          projectFromApi(data.remix),
          { id: remixId, title, ...(isOwner && user ? { ownerId: user.id, published: !!data.remix?.published, tags: Array.isArray(data.remix?.tags) ? data.remix.tags : [] } : {}) }
        );
        resetHistory();
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remixId]);

  // Listening mode: the finished mix keeps playing with the screen locked or in another app (see renderedPlayback.ts).
  useEffect(() => {
    audioEngine.setListening(true);
    return () => {
      audioEngine.stop();
      audioEngine.setListening(false);
    };
  }, []);

  // A listen of this remix: as long as it sounds on its page.
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const duration = useStudioStore((s) => s.duration);
  useEffect(() => {
    listening("remix", { kind: "remix", id: remixId, duration: duration || null }, isPlaying);
  }, [remixId, isPlaying, duration]);
  useEffect(() => () => listening("remix", null, false), [remixId]);

  // On the lock screen, this remix is by its artist (not the stems'
  // artists), with its cover.
  useEffect(() => {
    setPlayingRemix({ artist: artistName, cover });
    return () => setPlayingRemix(null);
  }, [artistName, cover]);

  // The placeholder takes the same space as the player, so nothing below it
  // (the comments) jumps when the audio arrives.
  if (loading) {
    return (
      <div className="mt-6 flex flex-col gap-4" aria-busy="true" aria-label="Loading remix">
        <div className="h-[118px] animate-pulse rounded-xl border border-border bg-surface sm:h-[134px]" />
        <div className="h-[90px] animate-pulse rounded-xl border border-border bg-surface" />
        <div className="h-12 rounded-xl border border-border bg-surface" />
        <div className="h-10" />
      </div>
    );
  }

  return (
    <div className="touch-targets mt-6 flex flex-col gap-4">
      <OriginalsIntro />
      <StudioTransport user={user} remixId={remixId} defaultTitle={title} viewing artistName={artistName} cover={cover} />
      <StudioShortcuts mode="remix" className="-my-2 self-end" />
      <div className="rounded-xl border border-border bg-surface p-3">
        <MixWaveform />
      </div>

      {/* Listeners get the player; the mixer behind it is one tap away. */}
      <div className="rounded-xl border border-border bg-surface">
        <button
          onClick={() => setShowMixer((v) => !v)}
          aria-expanded={showMixer}
          className="flex min-h-12 w-full items-center justify-between gap-3 px-4 text-left text-sm font-medium"
        >
          <span>
            Stems &amp; mixer{" "}
            <span className="text-muted">
              · {lanes.length} stem{lanes.length === 1 ? "" : "s"} — solo, mute, tempo, key, FX
            </span>
          </span>
          <span className="text-muted">{showMixer ? <ChevronDown /> : <ChevronRight />}</span>
        </button>
        {showMixer && (
          <div className="flex flex-col gap-3 border-t border-border p-3">
            <Arrangement />
            <LaneInspector />
          </div>
        )}
      </div>

      <Link
        href={`/studio?remix=${remixId}`}
        className="flex h-10 items-center self-start rounded-lg bg-brand px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-strong"
      >
        {isOwner ? "Edit in the Studio" : "Remix it in the Studio"} <ArrowRight className="ml-1" />
      </Link>
      <ContextMenuHost />
      <StudioNotice />
    </div>
  );
}
