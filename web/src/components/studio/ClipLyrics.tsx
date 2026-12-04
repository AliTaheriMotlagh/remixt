"use client";

import { useEffect, useState } from "react";
import { Loader2, Repeat2, ScrollText, Sparkles, Timer } from "lucide-react";
import { autoTimeSheet } from "@/lib/client/lyricsSources";
import { activeSheet, useLyrics } from "@/lib/client/lyricsStore";
import { useStudioView } from "@/lib/client/studioView";
import { isSung, isSynced, parseLyrics } from "@/lib/lyrics";
import { FindingBanner } from "./LyricsPanel";
import LyricsPicker from "./LyricsPicker";

// The lyrics on a clip, from inside the clip editor: which ones are on it,
// and — when there are none, or they aren't timed (a video shows each line
// as it's sung, so it needs their times) — adding or timing them right
// there, without leaving the clip.

/** What the clip has for words, and one button to put that right. `inPart`: how many lines are sung in the clip's part. */
export function ClipLyricsCard({ inPart, onFind }: { inPart: number; onFind: () => void }) {
  const sheet = useLyrics(activeSheet);
  const lines = useLyrics((s) => s.lines);
  const finding = useLyrics((s) => s.finding);
  const [timing, setTiming] = useState<string | null>(null);
  const [couldnt, setCouldnt] = useState(false);
  const hasWords = lines.some(isSung);
  const timed = isSynced(lines);

  // Another sheet: a fresh try at timing it.
  const sheetId = sheet?.id ?? null;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset for another sheet
    setCouldnt(false);
  }, [sheetId]);

  if (finding && !sheet) return <FindingBanner />;

  async function timeThem() {
    if (!sheet) return;
    setCouldnt(false);
    setTiming("Listening for where each line is sung…");
    const result = await autoTimeSheet(sheet.text, { title: sheet.title, artist: sheet.artist }, setTiming).catch(() => null);
    setTiming(null);
    const now = useLyrics.getState();
    // Picked another sheet meanwhile: leave it be.
    if (now.activeId !== sheet.id) return;
    if (!result || result.how === "none" || !isSynced(parseLyrics(result.text))) {
      setCouldnt(true);
      return;
    }
    now.setLines(parseLyrics(result.text));
    if (result.aligned) now.markAligned();
    useStudioView.getState().notify(result.note || "Lyrics timed");
  }

  function timeByHand() {
    useStudioView.getState().closeClip();
    useLyrics.getState().openLyrics("sheet");
  }

  const card = "flex flex-col gap-2 rounded-xl border p-3 text-xs";
  const primary = "flex h-10 items-center justify-center gap-1.5 rounded-lg bg-vocals px-3.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50";
  const secondary = "flex h-10 items-center justify-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-muted hover:border-vocals hover:text-foreground";

  if (!sheet || !hasWords) {
    return (
      <div className={`${card} border-dashed border-vocals/50 bg-vocals/5`}>
        <p className="flex items-center gap-2 text-sm font-semibold">
          <ScrollText className="h-4 w-4 shrink-0 text-vocals" /> No lyrics on this clip yet
        </p>
        <p className="text-muted">Add the song&apos;s words and they&apos;re shown on the video, line by line as they&apos;re sung.</p>
        <button onClick={onFind} className={`${primary} self-start`}>
          <ScrollText className="h-4 w-4" /> Add lyrics
        </button>
      </div>
    );
  }

  if (!timed) {
    return (
      <div className={`${card} border-beat/40 bg-beat/10`}>
        <p className="text-sm font-semibold">
          <span dir="auto">“{sheet.title || "Your lyrics"}”</span> aren&apos;t timed yet
        </p>
        <p className="text-muted">
          {couldnt
            ? "They couldn't be timed on their own. Tap along to the song in the Lyrics panel — it takes one listen."
            : "The video shows each line as it's sung, so the words need their times. That's done for you from the song."}
        </p>
        {timing ? (
          <p className="flex items-center gap-2 text-foreground" role="status">
            <Loader2 className="h-4 w-4 animate-spin text-vocals" /> {timing}
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {couldnt ? (
              <button onClick={timeByHand} className={primary}>
                <Timer className="h-4 w-4" /> Time them in the Lyrics panel
              </button>
            ) : (
              <button onClick={() => void timeThem()} className={primary}>
                <Sparkles className="h-4 w-4" /> Time them for me
              </button>
            )}
            <button onClick={onFind} className={secondary}>
              <Repeat2 className="h-4 w-4" /> Other lyrics
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`${card} flex-row items-center border-border bg-background/50`}>
      <ScrollText className="h-4 w-4 shrink-0 text-vocals" />
      <span className="min-w-0 flex-1">
        <span dir="auto" className="block truncate text-sm font-semibold">
          {sheet.title || "Your lyrics"}
        </span>
        <span className={`block truncate text-[11px] ${inPart ? "text-muted" : "text-beat"}`}>
          {inPart ? `${inPart} line${inPart === 1 ? "" : "s"} sung in this part` : "None sung in this part — pick another part"}
        </span>
      </span>
      <button onClick={onFind} className={`${secondary} shrink-0`}>
        <Repeat2 className="h-4 w-4" /> Change
      </button>
    </div>
  );
}

/** The lyrics picker over the clip editor: words picked are timed and shown on the clip, and the editor stays open. */
export function ClipLyricsSheet({ onClose, onPicked }: { onClose: () => void; onPicked: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Lyrics for the clip"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-2xl border border-border bg-surface p-4 shadow-2xl sm:rounded-2xl"
        style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))", animation: "sheet-in 0.18s ease-out" }}
      >
        <LyricsPicker title="Lyrics for the clip" onPicked={onPicked} onBack={onClose} />
      </div>
    </div>
  );
}
