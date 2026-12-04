"use client";

import PlusText from "@/components/PlusText";
import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { ArrowLeft, Check, ChevronDown, ClipboardPaste, Clock, ExternalLink, FileText, Link2, Loader2, PenLine, Search, Sparkles, Trash2 } from "lucide-react";
import { useLyrics, type LyricSheet } from "@/lib/client/lyricsStore";
import { autoTimeSheet, importLyrics, importLyricsLink, isTakeLane, laneOfRecording, searchLyrics, stemEnvelope, type SearchAnswer, type SongHint } from "@/lib/client/lyricsSources";
import { mixSongFor, sheetFitsMix, songKey, useMixSongs, type MixSong } from "@/lib/client/mixSongs";
import { rankByVoice, voiceProfile, type VoiceFit, type VoiceProfile } from "@/lib/lyricsFit";
import { useStudioStore } from "@/lib/client/studioStore";
import { useStudioView } from "@/lib/client/studioView";
import { placeOnStem } from "@/lib/client/vocalTime";
import { formatClock, isSung, isSynced, parseLyrics, serializeLyrics, splitSongTitle, type LyricsPage, type LyricsResult } from "@/lib/lyrics";
import { isLyricsLink, lyricsFromFile, lyricsFromHtml, lyricsLinkFrom, looksLikeHtml, type ImportedLyrics } from "@/lib/lyricsImport";
import { hasPersian, matchScore, normalizePersian } from "@/lib/lyricsSearch";
import type { MusicPage } from "@/lib/musicPages";

// Choosing the lyrics to sing from (or to show on a clip), kept simple:
//
//   1. One box. A song's name (Persian or English letters) is looked up; a
//      lyrics page's link or embed code is read; the words themselves,
//      pasted in, are used as they are. The mix's own song is looked up as
//      soon as this opens.
//   2. One list of what was found — the lyrics library, Iranian music
//      sites and Genius together, the likeliest first — each with one
//      button: Use.
//   3. A small row for words of your own (paste, type, AI, a file), and the
//      lyrics used before, folded away.
//
// However the words come in, they're timed on the way (autoTimeSheet):
// from the library's timed copy of the song, or from the singing in the
// song's vocal lane — and lined up with where the song plays in the mix.
// Found lyrics remember the song they're for (see mixSongs.ts), so they
// follow the mix when its song changes.

/** The last search, kept while the page is open: closing and opening the picker shows it again. */
let lastSearch: { label: string; forKey: string | null; answer: SearchAnswer } | null = null;

/** How many results show before "Show more". */
const FIRST_SHOWN = 5;

function safeHost(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** The first lines of a sheet, without their times, to glance at. */
function previewOf(result: LyricsResult, lines = 14) {
  return parseLyrics(result.plain ?? result.synced ?? "")
    .filter(isSung)
    .map((l) => l.text)
    .slice(0, lines)
    .join("\n");
}

/** Words pasted in, rather than a song's name: a few lines of them. */
function looksLikeWords(text: string) {
  return text.split(/\r?\n/).filter((l) => l.trim()).length >= 3;
}

/** One thing found, from wherever: one row, one button. */
type Found =
  | { kind: "library"; key: string; result: LyricsResult; fit: VoiceFit | null; mixMatch: boolean }
  | { kind: "genius"; key: string; page: LyricsPage }
  | { kind: "site"; key: string; page: MusicPage };

function FoundRow({ item, top, sure, onUse, busy }: { item: Found; top: boolean; sure: boolean; onUse: () => void; busy: boolean }) {
  const library = item.kind === "library" ? item.result : null;
  // The top result shows its first lines straight away: one look says whether it's the song.
  const [open, setOpen] = useState(top && !!library);
  const title = library ? library.title : item.kind === "library" ? "" : item.page.title;
  const artist = library ? library.artist : item.kind === "library" ? "" : item.page.artist;
  const from = item.kind === "genius" ? "Genius" : item.kind === "site" ? item.page.site : null;
  const preview = library ? previewOf(library, top ? 6 : 14) : "";
  return (
    <li className={`overflow-hidden rounded-xl border transition-colors ${top ? "border-vocals/60 bg-vocals/5" : "border-border bg-background/50 hover:border-vocals/40"}`}>
      {top && (
        <p className="flex items-center gap-1.5 px-3 pt-2 text-[10px] font-bold uppercase tracking-wide text-vocals">
          {sure ? <Check className="h-3 w-3" /> : null} {sure ? "Best match" : "Top result"}
        </p>
      )}
      <div className="flex items-center gap-2 p-2 ps-3">
        <button
          onClick={() => library && setOpen((v) => !v)}
          className="min-w-0 flex-1 text-left"
          aria-expanded={library ? open : undefined}
          disabled={!library}
          title={library ? "Show the first lines" : undefined}
        >
          <span dir="auto" className="block truncate text-sm font-semibold">
            {title}
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted">
            {artist && (
              <span dir="auto" className="truncate">
                {artist}
              </span>
            )}
            {library?.duration ? <span className="shrink-0 tabular-nums">· {formatClock(library.duration)}</span> : null}
            {library?.synced ? (
              <span className="flex shrink-0 items-center gap-0.5 font-semibold text-success" title="Every line has its time — they follow the song">
                · <Clock className="h-3 w-3" /> Timed
              </span>
            ) : from ? (
              <span className="shrink-0 truncate">· {from}</span>
            ) : null}
            {item.kind === "library" && item.mixMatch && <span className="shrink-0 font-semibold text-brand-strong max-sm:hidden">· Your recording</span>}
          </span>
        </button>
        {library && <ChevronDown className={`h-4 w-4 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />}
        <button
          onClick={onUse}
          disabled={busy}
          className={`h-10 shrink-0 rounded-lg px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-40 ${top ? "bg-vocals text-white" : "border border-vocals/50 text-vocals"}`}
          aria-label={`Use the lyrics of “${title}”`}
        >
          Use
        </button>
      </div>
      {open && preview && (
        <pre dir="auto" className="max-h-44 overflow-y-auto whitespace-pre-wrap border-t border-border/60 px-3 py-2 font-sans text-xs leading-relaxed text-muted">
          {preview}
        </pre>
      )}
    </li>
  );
}

function OwnWay({ icon: Icon, label, onClick }: { icon: ComponentType<{ className?: string }>; label: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="flex h-10 min-w-0 items-center justify-center gap-1.5 rounded-xl border border-border bg-background/50 px-2 text-xs font-semibold text-muted transition-colors hover:border-vocals/60 hover:text-foreground"
    >
      <Icon className="h-4 w-4 shrink-0 text-vocals" /> <span className="truncate">{label}</span>
    </button>
  );
}

export default function LyricsPicker({
  onPicked,
  onWrite,
  onAi,
  onBack,
  title,
}: {
  onPicked: () => void;
  /** Words typed in an editor (left out where there's no editor to hand, e.g. the clip editor). */
  onWrite?: () => void;
  onAi?: () => void;
  onBack?: () => void;
  /** The heading; "Lyrics" by default. */
  title?: string;
}) {
  const sheets = useLyrics((s) => s.sheets);
  const activeId = useLyrics((s) => s.activeId);
  const select = useLyrics((s) => s.select);
  const keepWithMix = useLyrics((s) => s.keepWithMix);
  const create = useLyrics((s) => s.create);
  const remove = useLyrics((s) => s.remove);
  const removed = useLyrics((s) => s.removed);
  const restore = useLyrics((s) => s.restore);
  const active = sheets.find((s) => s.id === activeId);
  const mixSongs = useMixSongs();
  const lanes = useStudioStore((s) => s.lanes);
  // The last search, shown again — unless it was for a song that's left the mix.
  const kept = lastSearch && (!lastSearch.forKey || mixSongs.some((m) => m.key === lastSearch!.forKey)) ? lastSearch : null;
  const [query, setQuery] = useState(kept?.label ?? "");
  const [searchedFor, setSearchedFor] = useState(kept?.label ?? "");
  /** The mix song the search is for, if it's one of them: the lyrics picked belong to it. */
  const [forSong, setForSong] = useState<MixSong | null>(() => (kept?.forKey ? mixSongs.find((m) => m.key === kept.forKey) ?? null : null));
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<SearchAnswer | null>(kept?.answer ?? null);
  const [showAll, setShowAll] = useState(false);
  const [showSaved, setShowSaved] = useState(false);
  /** A page or file being read in, and the step it's on. */
  const [importing, setImporting] = useState<string | null>(null);
  /** A page that couldn't be read from here, to copy the words from by hand. */
  const [manual, setManual] = useState<{ url: string; title: string; artist: string; why: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  /** The newest search: an older one answering late (the mix's song, looked up on opening) doesn't replace it. */
  const searchId = useRef(0);
  const isLink = isLyricsLink(query);
  const busy = !!importing;

  // The song's own vocal in the mix, heard once: results are ranked by how well they fit its singing.
  const vocalLane = useMemo(() => {
    if (!forSong) return null;
    return lanes.find((l) => l.kind === "vocals" && !isTakeLane(l) && l.originalDuration > 0 && songKey(splitSongTitle(l.trackTitle).song, splitSongTitle(l.trackTitle).artist) === forSong.key) ?? null;
  }, [forSong, lanes]);
  const [voice, setVoice] = useState<{ stemId: string; profile: VoiceProfile | null } | null>(null);
  const vocalStem = vocalLane?.stemId ?? null;
  useEffect(() => {
    if (!vocalLane || voice?.stemId === vocalLane.stemId) return;
    let live = true;
    const lane = vocalLane;
    void stemEnvelope(lane)
      .then((env) => live && setVoice({ stemId: lane.stemId, profile: voiceProfile(env, lane.originalDuration) }))
      .catch(() => {});
    return () => {
      live = false;
    };
    // Heard again only for another vocal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vocalStem]);
  const voiceNow = voice && voice.stemId === vocalStem ? voice.profile : null;

  /** Which song in the mix found lyrics are the words of (see LyricSheet.song) — or, for none in particular, the mix they were picked over. */
  function binding(title: string, artist: string, source: LyricSheet["source"]): Pick<LyricSheet, "song" | "mix"> {
    if (source === "own") return {};
    const song = mixSongFor(title, artist, mixSongs) ?? forSong;
    if (song) return { song: song.key };
    return mixSongs.length ? { mix: mixSongs.map((m) => m.key) } : {};
  }

  /**
   * A new sheet from words that came in from anywhere, timed on the way
   * (see autoTimeSheet) — the singer is told how, or how to time them.
   */
  async function addTimed(lyrics: ImportedLyrics, source: "library" | "web" | "file" | "own", { aligned = false }: { aligned?: boolean } = {}) {
    let text = lyrics.text;
    let isAligned = aligned;
    let note = "";
    if (!aligned) {
      setImporting("Timing the words to your song…");
      const timed = await autoTimeSheet(text, { title: lyrics.title, artist: lyrics.artist }, setImporting).catch(() => null);
      if (timed) {
        text = timed.text;
        isAligned = timed.aligned;
        note = timed.note;
      }
    }
    setImporting(null);
    create({ title: lyrics.title || "Lyrics", artist: lyrics.artist, text, source, aligned: isAligned, ...binding(lyrics.title, lyrics.artist, source) });
    const notify = useStudioView.getState().notify;
    if (note) notify(note);
    else if (isSynced(parseLyrics(text))) notify(isAligned ? "Lyrics lined up with your song" : "Lyrics added, with their times");
    else notify(`Lyrics added${lyrics.source ? ` from ${lyrics.source}` : ""} — not timed yet: tap “Get times” to time them`);
    onPicked();
  }

  /** `song`: what the page is, when known (a search result) — tried other ways when the page can't be read, and kept for words pasted from it by hand. */
  async function importLink(link: string, song?: SongHint) {
    setError(null);
    setManual(null);
    setImporting("Reading the page…");
    try {
      const lyrics = await importLyrics(link, song, setImporting);
      await addTimed(lyrics, lyrics.source === "lrclib.net" ? "library" : "web");
    } catch (err) {
      // The site won't let the server read it: the singer copies the words, and they're named and timed all the same.
      const url = lyricsLinkFrom(link);
      if (url) setManual({ url, title: song?.title ?? "", artist: song?.artist ?? "", why: err instanceof Error ? err.message : "" });
      else setError(err instanceof Error ? err.message : "Couldn't read that link");
    } finally {
      setImporting(null);
    }
  }

  /**
   * The words from a music site's page — or, when that page has none (only
   * the MP3, or only a translation), from the same song's page on another
   * site found by the search.
   */
  async function lyricsFromSites(page: MusicPage) {
    const sites = answer?.sites ?? [];
    const same = sites.filter((p) => p.url !== page.url && matchScore(`${page.artist} ${page.title}`, p.title, p.artist) >= 0.6);
    setError(null);
    setManual(null);
    for (const [i, candidate] of [page, ...same].slice(0, 4).entries()) {
      setImporting(i === 0 ? `Reading ${candidate.site}…` : `No words on that page — trying ${candidate.site}…`);
      try {
        const lyrics = await importLyricsLink(candidate.url, { title: candidate.title, artist: candidate.artist });
        await addTimed({ ...lyrics, title: lyrics.title || candidate.title, artist: lyrics.artist || candidate.artist }, "web");
        return;
      } catch {
        // The next site.
      }
    }
    setImporting(null);
    setManual({ url: page.url, title: page.title, artist: page.artist, why: "no-words" });
  }

  async function openFile(chosen: File | undefined) {
    if (!chosen) return;
    if (chosen.size > 1_000_000) {
      setError("That file is too big for lyrics — pick an .lrc, .srt, .vtt or .txt file");
      return;
    }
    setError(null);
    const raw = await chosen.text().catch(() => "");
    const html = looksLikeHtml(raw) ? lyricsFromHtml(raw, "") : null;
    const text = html ? html.text : lyricsFromFile(raw);
    if (!text.trim()) {
      setError("No lyrics in that file");
      return;
    }
    const name = chosen.name.replace(/\.\w+$/, "").replace(/[_]+/g, " ").trim();
    const split = splitSongTitle(name);
    await addTimed({ title: split.song || name || "Lyrics", artist: split.artist, text, source: "" }, "file");
  }

  async function search(what: string | MixSong) {
    const label = typeof what === "string" ? what.trim() : [what.artist, what.song].filter(Boolean).join(" – ");
    if (!label) return;
    if (typeof what === "string" && isLyricsLink(label)) {
      await importLink(label);
      return;
    }
    const params =
      typeof what === "string"
        ? new URLSearchParams({ q: label })
        : new URLSearchParams({
            track: what.song,
            ...(what.artist ? { artist: what.artist } : {}),
            ...(what.lane.originalDuration ? { duration: String(Math.round(what.lane.originalDuration)) } : {}),
          });
    if (typeof what !== "string") setQuery(label);
    // Typed: for a mix song if it names one.
    const target = typeof what === "string" ? mixSongFor(splitSongTitle(label).song || label, splitSongTitle(label).artist, mixSongs) : what;
    setForSong(target);
    setSearchedFor(label);
    setSearching(true);
    setError(null);
    setManual(null);
    const id = ++searchId.current;
    try {
      const found = await searchLyrics(params);
      if (id !== searchId.current) return;
      setAnswer(found);
      setShowAll(false);
      lastSearch = { label, forKey: target?.key ?? null, answer: found };
    } catch (err) {
      if (id !== searchId.current) return;
      setError(err instanceof Error ? err.message : "Couldn't search");
      setAnswer(null);
    } finally {
      if (id === searchId.current) setSearching(false);
    }
  }

  // The mix's song is looked up as soon as the picker opens (unless that's what's shown already): most of the time it's the one wanted.
  const first = mixSongs[0];
  useEffect(() => {
    if (!first || lastSearch?.forKey === first.key || (lastSearch && !lastSearch.forKey && kept)) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a search started for the mix's song
    void search(first);
    // Only when the mix's first song changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first?.key]);

  /** A library result as the sheet: timed ones put where their recording plays in the mix; words-only ones timed on the way. */
  async function takeResult(result: LyricsResult) {
    let text = result.synced ?? result.plain ?? "";
    // The same recording as a lane in the mix: its times are put where that lane plays.
    const lane = result.synced ? laneOfRecording(result, useStudioStore.getState().lanes) : null;
    if (lane) text = serializeLyrics(placeOnStem(parseLyrics(text), lane));
    await addTimed({ title: result.title, artist: result.artist, text, source: "" }, "library", { aligned: !!lane });
  }

  function takeFound(item: Found) {
    if (item.kind === "library") void takeResult(item.result);
    else if (item.kind === "site") void lyricsFromSites(item.page);
    else void importLink(item.page.url, { title: item.page.title, artist: item.page.artist, geniusId: item.page.id });
  }

  /** Words pasted in (or a page's HTML): a sheet of them, named after the song searched for or the page they came from. */
  async function addWords(raw: string) {
    const text = raw.trim();
    if (!text) return;
    const fromPage = looksLikeHtml(text) ? lyricsFromHtml(text, "") : null;
    const words = fromPage?.text ?? lyricsFromFile(text);
    if (!parseLyrics(words).some(isSung)) {
      setError("No words in what was pasted");
      return;
    }
    const firstLine = parseLyrics(words).find(isSung)?.text ?? "";
    // Named for the song searched for (the mix's, most of the time) — they're its words.
    const typed = !isLyricsLink(searchedFor) ? searchedFor.trim() : "";
    const split = splitSongTitle(typed);
    const from = manual;
    setManual(null);
    setError(null);
    await addTimed(
      {
        title: (fromPage?.title || from?.title || forSong?.song || split.song || firstLine).slice(0, 60) || "My lyrics",
        artist: fromPage?.artist || from?.artist || forSong?.artist || split.artist,
        text: words.slice(0, 20_000),
        source: from ? safeHost(from.url) : "",
      },
      from || forSong || typed ? "web" : "own"
    );
  }

  async function paste() {
    let text = "";
    try {
      text = (await navigator.clipboard.readText()).trim();
    } catch {
      // Not allowed here: the box takes a long-press paste instead.
    }
    if (!text) {
      useStudioView.getState().notify("Paste the words into the box at the top — long-press, or Ctrl/⌘+V");
      document.getElementById("lyrics-find")?.focus();
      return;
    }
    if (isLyricsLink(text)) {
      setQuery(text.slice(0, 500));
      await importLink(text);
      return;
    }
    if (!looksLikeWords(text) && !looksLikeHtml(text)) {
      // A song's name, most likely: looked up.
      setQuery(text.slice(0, 200));
      await search(text.slice(0, 200));
      return;
    }
    await addWords(text);
  }

  /** A sheet used before, opened — and kept with this mix from now on (it's been picked for it). */
  function openSaved(sheet: LyricSheet) {
    if (sheet.id !== activeId) select(sheet.id);
    keepWithMix(mixSongs.map((m) => m.key));
    onPicked();
  }

  /** Surely the song searched for: the recording in the mix, the vocal's singing, or its name all but the same. */
  function surely(item: Found) {
    if (item.kind === "library") return item.mixMatch || (item.fit?.score ?? 0) >= 0.75 || matchScore(searchedFor, item.result.title, item.result.artist) >= 0.85;
    return matchScore(searchedFor, item.page.title, item.page.artist) >= 0.75;
  }

  // --- What was found, as one list: the likeliest first ---
  const ranked = useMemo(() => rankByVoice((answer?.results ?? []).filter((r) => r.plain || r.synced), voiceNow), [answer, voiceNow]);
  const found = useMemo<Found[]>(() => {
    if (!answer) return [];
    const library: Found[] = ranked.map(({ result, fit }) => ({ kind: "library", key: `l${result.id}`, result, fit, mixMatch: !!result.synced && !!laneOfRecording(result, lanes) }));
    // Genius pages for a song the library already has are the same words again; ones nothing like the search, noise.
    const genius: Found[] = answer.web
      .filter((p) => matchScore(searchedFor, p.title, p.artist) >= 0.3)
      .filter((p) => !ranked.some(({ result }) => matchScore(`${p.artist} ${p.title}`, result.title, result.artist) >= 0.85))
      .map((page) => ({ kind: "genius", key: page.url, page }));
    const sites: Found[] = answer.sites.map((page) => ({ kind: "site", key: page.url, page }));
    const top = library[0];
    const libraryIsIt = !!top && surely(top);
    // The library not sure it has the song, and the music sites with pages for it: those first.
    return sites.length && !libraryIsIt ? [...sites, ...library, ...genius] : [...library, ...sites, ...genius];
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `surely` reads `searchedFor`, set with `answer`
  }, [answer, ranked, lanes]);
  const top = found[0];
  const sure = !!top && surely(top);
  const shown = showAll ? found : found.slice(0, FIRST_SHOWN);

  // --- Lyrics used before: the ones for this song first ---
  const fits = (s: LyricSheet) => mixSongs.length > 0 && sheetFitsMix(s, mixSongs) === true;
  const q = normalizePersian(query).toLowerCase();
  const matching = q && !isLink && !answer && !searching ? sheets.filter((s) => normalizePersian(`${s.title} ${s.artist}`).toLowerCase().includes(q)) : sheets;
  const saved = [...matching.filter(fits), ...matching.filter((s) => !fits(s))];
  const savedOpen = showSaved || (!mixSongs.length && !answer && !searching);

  const webSearch = `https://www.google.com/search?q=${encodeURIComponent(hasPersian(searchedFor) ? `متن آهنگ ${searchedFor}` : `${searchedFor} lyrics`)}`;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        {onBack && (
          <button onClick={onBack} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface-raised hover:text-foreground" aria-label="Back">
            <ArrowLeft className="rtl:rotate-180" />
          </button>
        )}
        <div className="min-w-0">
          <p className="text-sm font-semibold">{title ?? (active ? "Change the lyrics" : "Add lyrics")}</p>
          <p className="truncate text-[11px] text-muted">Search a song, paste a link — or paste the words themselves.</p>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void search(query);
        }}
        className="flex gap-2"
      >
        <div className="relative min-w-0 flex-1">
          {isLink ? (
            <Link2 className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-vocals" />
          ) : (
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          )}
          <input
            id="lyrics-find"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData("text");
              // A link or embed code is read straight away; lines of words are the lyrics themselves.
              if (isLyricsLink(pasted)) {
                e.preventDefault();
                setQuery(pasted.trim().slice(0, 500));
                void importLink(pasted);
              } else if (looksLikeWords(pasted) || looksLikeHtml(pasted)) {
                e.preventDefault();
                void addWords(pasted);
              }
            }}
            placeholder="Song and singer, or a link"
            dir="auto"
            type="search"
            enterKeyHint={isLink ? "go" : "search"}
            aria-label="Search lyrics by song or singer, paste a lyrics page's link, or paste the words"
            className="h-11 w-full rounded-xl border border-border bg-background ps-9 pe-3 text-sm max-lg:text-base"
          />
        </div>
        <button
          type="submit"
          disabled={busy || !query.trim()}
          className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-vocals px-4 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
        >
          {isLink ? "Import" : "Find"}
        </button>
      </form>

      {mixSongs.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Songs in your mix">
          {mixSongs.map((m) => (
            <button
              key={m.key}
              onClick={() => void search(m)}
              dir="auto"
              aria-pressed={forSong?.key === m.key}
              className={`max-w-[14rem] truncate rounded-full border px-2.5 py-1 text-[11px] transition-colors hover:border-vocals hover:text-foreground ${
                forSong?.key === m.key ? "border-vocals bg-vocals/10 font-semibold text-foreground" : "border-border text-muted"
              }`}
              title={`Find the lyrics of “${m.song}”`}
            >
              {m.artist ? `${m.artist} – ${m.song}` : m.song}
            </button>
          ))}
        </div>
      )}

      {importing && (
        <p className="flex items-center gap-2 rounded-xl bg-vocals/10 px-3 py-2.5 text-xs text-foreground" role="status">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-vocals" /> {importing}
        </p>
      )}

      {manual && (
        <div className="flex flex-col gap-2 rounded-xl border border-beat/40 bg-beat/10 p-3 text-xs" role="status">
          <p>
            <b dir="auto">{manual.title ? `“${manual.title}”: ` : ""}</b>
            {manual.why === "no-words" ? "that page has the song but not its words." : `${safeHost(manual.url)} doesn't let the Studio read it.`} Open it, copy the words, and paste them here.
          </p>
          <div className="flex flex-wrap gap-2">
            <a href={manual.url} target="_blank" rel="noopener noreferrer" className="flex h-10 items-center gap-1.5 rounded-lg border border-border bg-background px-3 font-semibold text-foreground hover:border-vocals">
              <ExternalLink className="h-4 w-4" /> Open the page
            </a>
            <button onClick={() => void paste()} className="flex h-10 items-center gap-1.5 rounded-lg bg-vocals px-3 font-semibold text-white hover:opacity-90">
              <ClipboardPaste className="h-4 w-4" /> Paste the words
            </button>
            <button onClick={() => setManual(null)} className="h-10 px-2 text-muted hover:text-foreground">
              Not now
            </button>
          </div>
        </div>
      )}

      {error && !searching && (
        <p className="rounded-xl bg-danger/10 px-3 py-2 text-xs text-danger" role="alert">
          <PlusText text={error} />
        </p>
      )}

      {searching && (
        <section aria-label="Searching" className="flex flex-col gap-1.5">
          <p dir="auto" className="truncate text-[11px] text-muted">
            Looking for “{searchedFor}”…
          </p>
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded-xl bg-surface-raised" aria-hidden />
          ))}
        </section>
      )}

      {!searching && answer && found.length > 0 && (
        <section aria-label={`Found for ${searchedFor}`} className="flex flex-col gap-1.5">
          <ul className="flex flex-col gap-1.5">
            {shown.map((item) => (
              <FoundRow key={item.key} item={item} top={item === top} sure={sure} busy={busy} onUse={() => takeFound(item)} />
            ))}
          </ul>
          {found.length > shown.length && (
            <button onClick={() => setShowAll(true)} className="h-9 self-start rounded-lg px-2 text-xs font-semibold text-vocals hover:bg-vocals/10">
              Show {found.length - shown.length} more
            </button>
          )}
        </section>
      )}

      {!searching && answer && found.length === 0 && (
        <div className="flex flex-col gap-2 rounded-xl border border-dashed border-border px-3 py-3 text-xs text-muted">
          <p>
            <b dir="auto" className="text-foreground">
              Nothing found for “{searchedFor}”.
            </b>{" "}
            {hasPersian(searchedFor) ? "Try the singer's name too, or the title in English letters." : "Try the singer's name too, or fewer words."}
          </p>
          <p>Or find the words on any site, copy them, and paste them in the box above.</p>
          <a href={webSearch} target="_blank" rel="noopener noreferrer" className="flex h-10 items-center gap-1.5 self-start rounded-lg border border-border px-3 font-semibold text-foreground hover:border-vocals">
            <ExternalLink className="h-4 w-4" /> Search the web
          </a>
        </div>
      )}

      <div className={`grid gap-1.5 ${onWrite && onAi ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-2"}`} role="group" aria-label="Your own words">
        <OwnWay icon={ClipboardPaste} label="Paste words" onClick={() => void paste()} />
        {onWrite && <OwnWay icon={PenLine} label="Type them" onClick={onWrite} />}
        {onAi && <OwnWay icon={Sparkles} label="Write with AI" onClick={onAi} />}
        <OwnWay icon={FileText} label="Open a file" onClick={() => file.current?.click()} />
      </div>
      <input
        ref={file}
        type="file"
        accept=".lrc,.srt,.vtt,.txt,.html,.htm,text/plain,text/vtt,application/x-subrip"
        className="hidden"
        onChange={(e) => {
          void openFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      {removed && (
        <div className="flex items-center gap-2 rounded-xl bg-surface-raised px-3 py-2 text-xs" role="status">
          <span dir="auto" className="min-w-0 flex-1 truncate">
            Deleted “{removed.sheet.title}”
          </span>
          <button onClick={restore} className="h-8 shrink-0 rounded-lg px-2 font-semibold text-vocals hover:bg-vocals/10">
            Undo
          </button>
        </div>
      )}

      {saved.length > 0 && (
        <section aria-label="Your lyrics" className="flex flex-col gap-1.5">
          <button
            onClick={() => setShowSaved((v) => !v)}
            aria-expanded={savedOpen}
            className="flex h-9 items-center gap-1.5 self-start rounded-lg px-1 text-xs font-semibold text-muted hover:text-foreground"
          >
            Your lyrics · {saved.length}
            {saved.some(fits) && <span className="font-normal text-brand-strong">· {saved.filter(fits).length} for this song</span>}
            <ChevronDown className={`h-4 w-4 transition-transform ${savedOpen ? "rotate-180" : ""}`} />
          </button>
          {savedOpen && (
            <ul className="flex flex-col gap-1">
              {saved.map((s) => {
                const isActive = s.id === activeId;
                const timed = isSynced(parseLyrics(s.text));
                return (
                  <li key={s.id} className={`flex items-center gap-1 rounded-xl border ${isActive ? "border-vocals/60 bg-vocals/5" : "border-border bg-background/50"}`}>
                    <button onClick={() => openSaved(s)} className="flex min-w-0 flex-1 items-center gap-2 p-2 ps-3 text-left">
                      <span className="min-w-0 flex-1">
                        <span dir="auto" className="block truncate text-sm font-medium">
                          {s.title || "Untitled"}
                        </span>
                        <span dir="auto" className="block truncate text-[11px] text-muted">
                          {fits(s) && <span className="me-1 font-semibold text-brand-strong">This song ·</span>}
                          {[s.artist, timed ? "Timed" : "Not timed"].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      {isActive ? (
                        <span className="flex shrink-0 items-center gap-1 text-[11px] font-semibold text-vocals">
                          <Check className="h-4 w-4" /> In use
                        </span>
                      ) : (
                        <span className="shrink-0 rounded-lg border border-border px-2.5 py-1 text-[11px] font-semibold text-muted">Use</span>
                      )}
                    </button>
                    <button
                      onClick={() => remove(s.id)}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted hover:text-danger"
                      aria-label={`Delete “${s.title}”`}
                      title="Delete — you can undo"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
