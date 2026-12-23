"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUp, Headphones, Loader2, Play, RotateCcw, Square, Wand2 } from "lucide-react";
import { Icon } from "@/components/Icon";
import { ideaFits, type Idea } from "@/lib/client/aiIdeas";
import { removeFromTrial, tryIdea, useAiTrial } from "@/lib/client/aiTrial";
import { assist, bringSong, firstLook, freshMemory, putVersion, versionOn, type Button, type Memory, type Reply } from "@/lib/client/assistant/act";
import type { Door } from "@/lib/client/assistant/understand";
import { masterMix } from "@/lib/client/assistant/mastering";
import { inLang, num, say } from "@/lib/client/assistant/words";
import { audioEngine } from "@/lib/client/audioEngine";
import type { CoproducerContext } from "@/lib/client/coproducerTools";
import { libraryStems } from "@/lib/client/libraryStems";
import { previewPlayer, usePreviewState } from "@/lib/client/previewPlayer";
import { useStudioStore, type LoadableStem } from "@/lib/client/studioStore";
import { useStudioView } from "@/lib/client/studioView";
import { ScoreRing, Switch } from "./ai/ui";

// The Ask box for everyone: say what you want — in English or Persian —
// and the assistant does it with the AI producer's own tools, each change
// tried with a switch to keep or undo. No key, no account, nothing sent
// anywhere (see lib/client/assistant/act.ts).

type Line = { from: "you"; text: string } | { from: "ai"; reply: Reply };

/** The conversation outlives the panel: closing and opening it carries on. */
let kept: { lines: Line[]; memory: Memory } = { lines: [], memory: freshMemory() };

const onlyLines = (lang: Reply["lang"], lines: string[]): Reply => ({ lang, lines, changes: [], score: null, versions: [], songs: null, buttons: [], chips: [] });

/** Opens a part of the Studio, stepping out of its way. */
function openDoor(what: Door, goTo: (path: string) => void) {
  const view = useStudioView.getState();
  const { lanes } = useStudioStore.getState();
  const vocal = lanes.find((l) => l.kind === "vocals");
  if (what === "upload") return goTo("/upload");
  if (what === "autotune") return view.openAi("harmony");
  view.setAiOpen(false);
  switch (what) {
    case "library":
      return view.showLibrary();
    case "split": {
      const beat = lanes.find((l) => l.kind === "beat");
      return beat ? view.setSplitLane(beat.laneId) : view.showLibrary();
    }
    case "removeSinger":
      return vocal ? view.setRemoveSinger(vocal.laneId) : view.showLibrary();
    case "video":
      return view.openClip();
    case "record":
      view.setMode("vocal");
      return view.setVocalTab("takes");
    case "lyrics":
      view.setMode("vocal");
      return view.setVocalTab("lyrics");
    case "vocalMode":
      return view.setMode("vocal");
    case "easyMode":
      return view.setMode("easy");
    case "proMode":
      return view.setMode("pro");
    case "mixer":
      view.setMode("pro");
      return view.setProView("mixer");
    case "history":
      view.setMode("pro");
      return view.openInspector("history");
    case "shortcuts":
      return void window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }));
    case "export":
      return;
    default:
      return view.askSave();
  }
}

function ReplyCard({ reply, ctx, memory, last, busy, onAsk, onButton, onSong }: { reply: Reply; ctx: CoproducerContext; memory: Memory; last: boolean; busy: boolean; onAsk: (text: string) => void; onButton: (b: Button) => void; onSong: (stem: LoadableStem, replaces: string | null) => void }) {
  const trial = useAiTrial((s) => s.trial);
  const lanes = useStudioStore((s) => s.lanes);
  const preview = usePreviewState();
  const t = (en: string, fa: string) => inLang(say(en, fa), reply.lang);
  const isOn = (idea: Idea) => !!trial?.ideas.some((i) => i.id === idea.id);

  function toggle(idea: Idea) {
    const session = ctx.session();
    if (!session) return;
    if (isOn(idea)) removeFromTrial(session, idea.id);
    else tryIdea(session, idea, { add: true });
  }

  return (
    <div dir={reply.lang === "fa" ? "rtl" : "ltr"} className="flex flex-col gap-2 rounded-2xl rounded-ss-sm bg-surface px-3 py-2.5 text-xs leading-relaxed">
      {reply.lines.map((line, i) => (
        <p key={i} dir="auto" className="whitespace-pre-wrap">
          {line}
        </p>
      ))}

      {reply.changes.length > 0 && (
        <ul className="flex flex-col gap-1">
          {reply.changes.map(({ idea, name }) => (
            <li key={idea.id} className={`flex items-center gap-2 rounded-xl border px-2.5 py-1.5 ${isOn(idea) ? "border-brand/60 bg-brand/10" : "border-border opacity-70"}`}>
              <Icon name={idea.icon} className="shrink-0 text-brand-strong" />
              <span className="min-w-0 flex-1 font-semibold">{name}</span>
              <Switch on={isOn(idea)} onChange={() => toggle(idea)} label={name} disabled={!isOn(idea) && !ideaFits(idea, trial?.baseline.lanes ?? lanes)} />
            </li>
          ))}
        </ul>
      )}

      {reply.score && (
        <p className="flex items-center gap-2 text-[11px] text-muted">
          <ScoreRing score={reply.score.after} size={36} label={t("Mix score now", "امتیاز میکس")} />
          <span>
            {t("Mix score", "امتیاز میکس")}: {inLang(num(reply.score.before), reply.lang)} {reply.lang === "fa" ? "←" : "→"} <b className="text-foreground">{inLang(num(reply.score.after), reply.lang)}</b>
          </span>
        </p>
      )}

      {reply.versions.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {reply.versions.map((v) => {
            const on = versionOn(v, trial);
            return (
              <li key={v.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  disabled={busy}
                  onClick={() => {
                    audioEngine.prepareAudio();
                    putVersion(v, ctx, memory);
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-xl border p-2 text-start transition-colors disabled:opacity-50 ${on ? "border-brand bg-brand/15" : "border-border hover:border-brand"}`}
                >
                  <ScoreRing score={v.score} size={40} label={t("Mix score", "امتیاز میکس")} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-bold">{inLang(v.title, reply.lang)}</span>
                    <span className="block text-[11px] text-muted">{inLang(v.what, reply.lang)}</span>
                  </span>
                  <Headphones className={on ? "shrink-0 text-brand-strong" : "shrink-0 text-muted"} />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {reply.songs && (
        <ul className="flex flex-col gap-1">
          {reply.songs.picks.map(({ stem, why }) => {
            const playing = preview.current?.stemId === stem.id && preview.playing;
            return (
              <li key={stem.id} className="flex items-center gap-2 rounded-xl border border-border px-2 py-1.5">
                <button
                  type="button"
                  onClick={() => previewPlayer.toggle({ stemId: stem.id, title: stem.track_title, artist: stem.artist_name, kind: stem.kind })}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-raised hover:bg-brand hover:text-white"
                  aria-label={playing ? t("Stop preview", "توقف پیش‌نمایش") : `${t("Preview", "پیش‌نمایش")} ${stem.track_title}`}
                >
                  {playing ? <Square className="fill-current" /> : <Play className="fill-current" />}
                </button>
                <span className="min-w-0 flex-1">
                  <bdi className="block truncate font-semibold">{stem.track_title}</bdi>
                  <span className="block truncate text-[10px] text-muted">
                    <bdi>{stem.artist_name}</bdi> · {inLang(why, reply.lang)}
                  </span>
                </span>
                <button type="button" disabled={busy} onClick={() => onSong(stem, reply.songs!.replaces)} className="shrink-0 rounded-lg bg-brand px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-brand-strong disabled:opacity-50">
                  {reply.songs!.replaces ? t("Swap in", "جایگزین کن") : t("Add", "اضافه کن")}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {reply.buttons.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {reply.buttons
            .filter((b) => !("open" in b.go && b.go.open === "export"))
            .map((b, i) => (
              <button
                key={i}
                type="button"
                disabled={busy}
                onClick={() => onButton(b)}
                className="flex items-center gap-1 rounded-lg border border-brand/50 bg-brand/10 px-2.5 py-1.5 text-[11px] font-bold hover:border-brand hover:bg-brand/20 disabled:opacity-50"
              >
                <Icon name={b.icon} className="text-brand-strong" /> <bdi>{b.label}</bdi>
              </button>
            ))}
        </div>
      )}

      {last && reply.chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5 border-t border-border/60 pt-2">
          {reply.chips.map((c) => (
            <button key={c} type="button" disabled={busy} onClick={() => onAsk(c)} className="rounded-full border border-border px-2.5 py-1 text-[11px] font-semibold text-muted hover:border-brand hover:text-foreground disabled:opacity-50">
              {c}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function QuickHelp({ ctx, question, onTalk }: { ctx: CoproducerContext; question?: { id: number; text: string } | null; onTalk?: () => void }) {
  const router = useRouter();
  const [lines, setLines] = useState<Line[]>(kept.lines);
  const [memory, setMemory] = useState(kept.memory);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const talk = useRef<HTMLDivElement>(null);
  const fa = typeof navigator !== "undefined" && navigator.language.startsWith("fa");
  const session = ctx.session();
  const opening = useMemo(() => (session && !lines.length ? firstLook(session, fa ? "fa" : "en") : null), [session, lines.length, fa]);

  useEffect(() => {
    kept = { lines, memory };
    // From the last thing asked, so a long answer is read from its start.
    if (lines.length) [...(talk.current?.querySelectorAll("[data-asked]") ?? [])].at(-1)?.scrollIntoView({ block: "start" });
  }, [lines, memory, busy]);

  // A question from elsewhere (a line's "Ask AI") is filled in, not sent: the person sends it.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- following a question asked elsewhere
    if (question) setDraft(question.text);
  }, [question]);

  async function work(told: string | null, job: () => Promise<Reply>) {
    if (busy) return;
    // Sound can only be started from a tap or a key: asked for now, before the listening.
    audioEngine.prepareAudio();
    setBusy(true);
    if (told) setLines((all) => [...all, { from: "you", text: told }]);
    try {
      const reply = await job();
      setLines((all) => [...all, { from: "ai", reply }]);
    } catch (err) {
      console.error("Assistant:", err);
      setLines((all) => [...all, { from: "ai", reply: onlyLines(fa ? "fa" : "en", [inLang(say("Something went wrong there. Undo takes back anything half done; then try again.", "یک مشکلی پیش اومد. با undo برگرد و دوباره امتحان کن."), fa ? "fa" : "en")]) }]);
    } finally {
      setBusy(false);
    }
  }

  function send(text: string) {
    const message = text.trim();
    if (!message || busy) return;
    setDraft("");
    // Phones: the whole sheet, or the answer has a finger's height to show in.
    onTalk?.();
    void work(message, () => assist(message, ctx, memory, { master: masterMix, stems: libraryStems }));
  }

  function press({ go }: Button) {
    if ("ask" in go) return send(go.ask);
    if ("open" in go) return openDoor(go.open, (path) => router.push(path));
    if ("name" in go) {
      useStudioView.getState().setAiOpen(false);
      return useStudioView.getState().askSave(go.name);
    }
    audioEngine.prepareAudio();
    audioEngine.seek(go.play);
    void audioEngine.play({ join: true }).catch(() => {});
  }

  const cards = { ctx, memory, busy, onAsk: send, onButton: press };
  const lang = (reply: Reply) => reply.lang;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-2 rounded-2xl border border-brand/40 bg-brand/10 p-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-sm font-bold">
            <Wand2 className="text-brand-strong" /> Your assistant, free and on this device
          </p>
          <p className="mt-0.5 text-[11px] text-muted">
            Tell it what you want to hear, in English or <span lang="fa">فارسی</span>. Every change has a switch, and nothing is final until you keep it.
          </p>
        </div>
        {lines.length > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setLines([]);
              setMemory(freshMemory());
            }}
            className="rounded p-1 text-muted hover:bg-surface-hover hover:text-foreground"
            title="New conversation"
            aria-label="New conversation"
          >
            <RotateCcw />
          </button>
        )}
      </div>

      <div ref={talk} className="flex flex-col gap-2" aria-live="polite">
        {opening && <ReplyCard reply={opening} last onSong={() => {}} {...cards} />}
        {lines.map((line, i) =>
          line.from === "you" ? (
            <p key={i} data-asked dir="auto" className="ms-8 self-end whitespace-pre-wrap rounded-2xl rounded-ee-sm bg-brand px-3 py-2 text-xs text-white">
              {line.text}
            </p>
          ) : (
            <div key={i} data-asked={lines[i - 1]?.from === "ai" ? "" : undefined}>
              <ReplyCard
                reply={line.reply}
                last={i === lines.length - 1}
                onSong={(stem, replaces) => {
                  previewPlayer.stop();
                  void work(null, async () => onlyLines(lang(line.reply), await bringSong(stem, replaces, ctx, lang(line.reply))));
                }}
                {...cards}
              />
            </div>
          )
        )}
        {busy && (
          <p className="flex items-center gap-1.5 px-1 text-[11px] text-muted">
            <Loader2 className="animate-spin" /> Listening and trying it…
          </p>
        )}
      </div>

      <form
        className="sticky bottom-0 flex items-end gap-1.5 bg-background/95 py-1"
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
      >
        <textarea
          dir="auto"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send(draft);
            }
          }}
          rows={1}
          placeholder={fa ? "مثلاً «توی کورس صدای خواننده رو بلندتر کن»" : "e.g. “vocal louder in the chorus”"}
          className="input min-h-[2.75rem] flex-1 resize-none text-xs"
          aria-label="Ask the assistant"
        />
        <button type="submit" disabled={!draft.trim() || busy} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand text-white hover:bg-brand-strong disabled:opacity-40" aria-label="Send">
          <ArrowUp className="h-5 w-5" />
        </button>
      </form>
    </div>
  );
}
