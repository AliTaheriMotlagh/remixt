"use client";

import type { IconName } from "@/components/Icon";
import { availableFixes, ideaFits, mixFix, PARTS_ID, partsIdea, type FixId, type Idea, type Session } from "../aiIdeas";
import { compare, fixHolder, keepTrial, removeFromTrial, restoreTrial, revertTrial, refusedByScope, switchPart, tryIdea, tryIdeas, useAiTrial, addFix, type Part as TrialPart, type Trial } from "../aiTrial";
import { audioEngine } from "../audioEngine";
import { selectionBounds } from "../clipEdit";
import type { CoproducerContext } from "../coproducerTools";
import { MASTERING_ID, type Master } from "./mastering";
import { scoreMix } from "../mixScore";
import { asAuthor, redo, undo } from "../studioHistory";
import { effectiveKey, laneName, useStudioStore, type LoadableStem } from "../studioStore";
import { DOORS, explain, findings, ideaName, tell } from "./answers";
import { versions, type Version } from "./auditions";
import { backwards, cutOut, lanesOf, only, place, silence, targetName, turn, type Hand, type Totals } from "./hands";
import type { Lang } from "./language";
import type { Field } from "./lexicon";
import { names, suiting, type SongPick } from "./songs";
import { understand, type Ask, type Door, type Request, type Target, type Want } from "./understand";
import { VIBE_PREFIX, vibeIdea } from "./vibes";
import { drops, forVoice, songParts, timesOf, type Stage } from "./where";
import { clockOf, inLang, num, say, type Say } from "./words";

// The assistant itself: takes what someone wrote, in English or Persian,
// does it with the AI producer's own tools and says what it did, with the
// numbers it measured. It runs whole on this device: no AI model, no key,
// nothing sent anywhere. Every change is tried like any idea — with a
// switch, Before / After, keep or undo — and it remembers what it did last,
// so "more", "the beat too", "no, the vocal" and "undo that" work.

export type Button = { icon: IconName; label: string; go: { ask: string } | { open: Door } | { play: number } | { name: string } };

export type Reply = {
  lang: Lang;
  lines: string[];
  /** Ideas put on, by id: shown with their live switches. */
  changes: { idea: Idea; name: string }[];
  score: { before: number; after: number } | null;
  versions: Version[];
  songs: { picks: SongPick[]; kind: "vocals" | "beat"; replaces: string | null } | null;
  buttons: Button[];
  /** What to say next, one tap each. */
  chips: string[];
};

export type Memory = {
  last: Ask | null;
  /** What "yes" would do. */
  offer: Ask[] | null;
  totals: Totals;
  /** What its own changes were called, by idea id (an idea itself only has an English title). */
  names: Map<string, Say>;
  /** What each request changed, to take back (or do again) just that. */
  past: { before: Trial | null; after: Trial | null }[];
  future: { before: Trial | null; after: Trial | null }[];
  asked: number;
};

export const freshMemory = (): Memory => ({ last: null, offer: null, totals: new Map(), names: new Map(), past: [], future: [], asked: 0 });

/** What it can't do in a test, or on a page without sound. */
export type Outside = { master?: Master; stems?: (kind: "vocals" | "beat") => Promise<LoadableStem[]> };

const trialNow = () => useAiTrial.getState().trial;

export function stageNow(session: Session | null): Stage {
  const s = useStudioStore.getState();
  const selection = s.selectedClips.length ? selectionBounds(s.lanes, s.selectedClips) : null;
  return { session, lanes: s.lanes, duration: s.duration, projectBpm: s.projectBpm, playhead: s.playhead, loop: s.loopEnd > s.loopStart + 0.25 ? { start: s.loopStart, end: s.loopEnd } : null, selection };
}

/** Starts playing, from `at` when given (a moment before what changed). */
function hear(at?: number) {
  if (typeof window === "undefined") return;
  const { isPlaying } = useStudioStore.getState();
  if (at !== undefined) audioEngine.seek(Math.max(0, at));
  if (!isPlaying) void audioEngine.play({ join: true }).catch(() => {});
}

/** The ideas each kind of request can mean, best first. */
const IDEAS: Partial<Record<Want, string[]>> = {
  good: ["auto-good"], natural: ["sync-middle", "beatmaker-tempo-middle"], clash: ["fix-vocal-clash"],
  dropMoment: ["moment-chorus-drop", "moment-big-drop", "moment-build"], bigDrop: ["moment-big-drop", "parts-drop", "moment-chorus-drop"],
  build: ["moment-build", "moment-gate"], breakdown: ["parts-breakdown", "parts-drop", "moment-acapella"], acapella: ["moment-acapella"], stutter: ["moment-stutter", "remixer-chops"],
  filter: ["moment-filter"], pump: ["moment-pump"], gate: ["moment-gate"], switch: ["moment-beat-switch"], energy: ["moment-dynamics", "moment-pump", "sound-punch"], calmer: ["full-chill", "parts-breakdown"], swell: ["moment-swell"],
  harmony: ["layer-fifth", "layer-double"], double: ["layer-double"], choir: ["layer-choir", "layer-fifth"], layer: ["layer-double", "layer-fifth"],
  club: ["full-club"], festival: ["full-festival"], lofi: ["full-lofi", "sound-lofi"], chill: ["full-chill"], hard: ["full-hard"], radio: ["full-radio"], short: ["full-short", "remixer-short"], slowed: ["full-slowed"], spedup: ["full-sped-up"],
  echoOut: ["sound-echo"], proMix: ["sound-pro"], newsong: ["new-song"], longIntro: ["sync-long-intro", "fix-intro"], rightAway: ["fix-start", "fix-late-entry", "sync-straight-in"], noGaps: ["fix-gap", "sync-tight"], chorusFirst: ["remixer-hook-first"], extended: ["remixer-extended"],
};
/** A style in just one part of the song: its sound, heard only there. */
const THERE: Partial<Record<Want, string>> = { lofi: "vintage", chill: "dreamy", calmer: "intimate", club: "workout", hard: "workout", energy: "workout", festival: "stadium", radio: "old-radio" };
const FIXES: Partial<Record<Want, FixId>> = { sync: "sync", key: "key", balance: "balance" };
const PART_OF: Partial<Record<Field, TrialPart>> = { speed: "timing", timing: "timing", pitch: "key", level: "levels", pan: "effects", reverb: "effects", echo: "effects", bass: "effects", mids: "effects", treble: "effects", drive: "effects", width: "effects", punch: "effects", duck: "effects" };

/** Asks that need nothing listened to. */
const needsEars = (ask: Ask) => !(ask.howto || ask.do === "open" || ask.do === "explain" || (ask.do === "talk" && ask.what !== "yes") || (ask.do === "control" && ["stop", "clear", "help"].includes(ask.what)));

class Work {
  lines: Say[] = [];
  changes: { idea: Idea; name: Say }[] = [];
  versions: Version[] = [];
  songs: Reply["songs"] = null;
  buttons: { icon: IconName; label: Say; go: Button["go"] }[] = [];
  offer: Ask[] | null = null;
  /** Where to start listening. */
  at: number | undefined;
  play = false;
  /** Took something back, kept or restored: not a change of its own to undo. */
  moved = false;
  readonly ctx: CoproducerContext;
  readonly memory: Memory;
  readonly request: Request;
  readonly outside: Outside;

  readonly text: string;

  constructor(ctx: CoproducerContext, memory: Memory, request: Request, outside: Outside, text = "") {
    this.text = text;
    this.ctx = ctx;
    this.memory = memory;
    this.request = request;
    this.outside = outside;
  }

  get session() {
    return this.ctx.session()!;
  }
  get stage() {
    return stageNow(this.session);
  }
  get on() {
    return new Set(trialNow()?.ideas.map((i) => i.id));
  }

  tell(...lines: Say[]) {
    this.lines.push(...lines);
  }
  open(what: Door) {
    this.buttons.push({ icon: DOORS[what].icon, label: DOORS[what].label, go: { open: what } });
  }
  ask(icon: IconName, label: Say, ask: Say) {
    this.buttons.push({ icon, label, go: { ask: ask[this.request.lang] } });
  }

  private name(idea: Idea): Say {
    return this.memory.names.get(idea.id) ?? ideaName(idea);
  }

  private changed(idea: Idea, name: Say, at?: number) {
    this.memory.names.set(idea.id, name);
    this.changes = [...this.changes.filter((c) => c.idea.id !== idea.id), { idea, name }];
    this.play = true;
    this.at ??= at;
  }

  /** Puts a studio idea on, on top of what's on, leaving out the parts asked to stay as they are. */
  put(idea: Idea, name = ideaName(idea)): boolean {
    const gone = trialNow()?.ideas ?? [];
    if (!tryIdea(this.session, idea, { add: true })) {
      this.tell(
        refusedByScope(idea.id)
          ? say("That needs the whole song, but the AI is set to work on one part only.", "این برای کل آهنگه، ولی هوش مصنوعی الان فقط روی یک قسمت تنظیم شده.")
          : say(`“${name.en}” doesn't fit this mix right now.`, `«${name.fa}» الان به این میکس نمی‌خوره.`)
      );
      return false;
    }
    for (const part of this.spared()) if (idea.id !== PARTS_ID) switchPart(this.session, idea.id, part, false);
    const now = this.on;
    const replaced = gone.filter((i) => i.id !== idea.id && !now.has(i.id)).map((i) => this.name(i));
    if (replaced.length) this.tell(say(`It took the place of ${replaced.map((r) => r.en).join(", ")}.`, `جای ${replaced.map((r) => r.fa).join("، ")} رو گرفت.`));
    this.changed(idea, name, idea.listenAt);
    return true;
  }

  private spared(): TrialPart[] {
    return [...new Set(this.request.avoid.fields.flatMap((f) => PART_OF[f] ?? []))];
  }

  /** Tries one of the assistant's own changes and says what it was. */
  hand(hand: Hand) {
    if ("cannot" in hand) return void this.tell(hand.cannot);
    if (!tryIdea(this.session, hand.idea, { add: true })) {
      return void this.tell(refusedByScope(hand.idea.id) ? say("That only works on the whole song.", "این فقط روی کل آهنگ می‌شه.") : say("That changes nothing: it's already so, or nothing plays there.", "این چیزی رو عوض نمی‌کنه؛ یا همین الان هم همین‌طوره یا اونجا چیزی پخش نمی‌شه."));
    }
    this.changed(hand.idea, hand.name, hand.at);
    this.tell(say(`${hand.name.en}.`, `${hand.name.fa}.`), ...(hand.note ? [hand.note] : []));
  }

  first(ids: string[] = []): Idea | null {
    const lanes = trialNow()?.baseline.lanes ?? this.stage.lanes;
    for (const id of ids) {
      const idea = this.ctx.ideas().find((i) => i.id === id && ideaFits(i, lanes));
      if (idea) return idea;
    }
    return null;
  }

  // --- Each kind of ask --------------------------------------------------------------------------------

  async run(ask: Ask): Promise<void> {
    if (ask.howto) return this.howto(ask);
    switch (ask.do) {
      case "turn":
        if (!this.partsFor(ask.target, ask)) return;
        return this.hand(turn(ask, this.stage, this.memory.totals, this.on, this.lag()));
      case "mute":
        return this.partsFor(ask.target, ask) ? this.hand(silence(ask, this.stage)) : undefined;
      case "only":
        return this.partsFor(ask.target, ask) ? this.hand(only(ask, this.stage)) : undefined;
      case "reverse":
        return this.partsFor(ask.target, ask) ? this.hand(backwards(ask, this.stage)) : undefined;
      case "cut":
        return this.hand(cutOut(ask, this.stage));
      case "loop":
        return this.loop(ask);
      case "idea":
        return this.idea(ask);
      case "vibe":
        return this.vibe(ask);
      case "again":
        return this.again(ask);
      case "control":
        return this.control(ask);
      case "tell": {
        const lines = tell(ask.topic, { ...this.stage, session: this.session });
        this.tell(...lines);
        if (ask.topic === "why" || ask.topic === "check") this.offerFixes();
        if (ask.topic === "parts") for (const p of songParts(this.stage).slice(0, 6)) this.buttons.push({ icon: "music", label: clockOf(p.start), go: { play: p.start } });
        if (ask.topic === "drop") for (const d of drops(this.stage).slice(0, 2)) this.buttons.push({ icon: "zap", label: say(`Play ${clockOf(d.start).en}`, `پخش ${clockOf(d.start).fa}`), go: { play: Math.max(0, d.start - 4) } });
        return;
      }
      case "explain": {
        const text = explain(ask.term);
        return this.tell(text ?? say("I don't have a good answer for that word.", "برای این کلمه جواب خوبی ندارم."));
      }
      case "find":
        return this.find(ask.kind);
      case "open":
        this.tell(DOORS[ask.what].text);
        return this.open(ask.what);
      case "talk":
        return this.talk(ask.what);
    }
  }

  private howto(ask: Ask) {
    if (ask.do === "open") {
      this.tell(DOORS[ask.what].text);
      return this.open(ask.what);
    }
    const term = ask.do === "turn" ? ask.field : ask.do === "idea" ? ask.want : ask.do === "vibe" ? `vibe:${ask.id}` : ask.do === "explain" ? ask.term : null;
    const what = term ? explain(term) : null;
    this.tell(...(what ? [what] : []), say("Just tell me and I do it. Shall I do it now?", "فقط بگو تا انجامش بدم. الان انجامش بدم؟"));
    this.offer = [{ ...ask, howto: undefined }];
    this.ask("thumbs-up", say("Yes, do it", "آره، انجامش بده"), say("yes", "آره"));
  }

  /** The drums, bass or melody asked for by themselves: swaps the beat for its parts when the library has them. */
  private partsFor(target: Target, ask: Ask): boolean {
    const { lanes } = this.stage;
    const missing = target.parts.filter((p) => (p === "drums" || p === "bassline" || p === "melody") && !lanesOf({ parts: [p], lanes: [] }, lanes).length);
    if (!missing.length) return true;
    const parts = partsIdea(this.session);
    if (parts && tryIdea(this.session, parts, { add: true })) {
      if (lanesOf({ parts: missing, lanes: [] }, this.stage.lanes).length) {
        this.changed(parts, ideaName(parts));
        this.tell(say("I put the beat's own drums, bass and melody in its place, so each can change alone.", "به جای بیت، درام و بیس و ملودی خودش رو گذاشتم تا هر کدوم جدا عوض بشن."));
        return true;
      }
      removeFromTrial(this.session, parts.id);
    }
    // The bass of a whole beat can still be turned by its low end.
    if (ask.do === "turn" && ask.field === "level" && missing.every((p) => p === "bassline") && !ask.off) {
      this.hand(turn({ ...ask, field: "bass", target: { parts: ["beat"], lanes: [] } }, this.stage, this.memory.totals, this.on));
      return false;
    }
    const who = targetName({ parts: missing, lanes: [] }, lanes);
    this.tell(say(`The beat is one recording, so I can't change the ${who.en} alone. Split it first, then ask me again.`, `بیت یک ضبط یک‌تکه‌ست و ${who.fa} رو جدا نمی‌تونم عوض کنم. اول جداش کن، بعد دوباره بهم بگو.`));
    this.open("split");
    return false;
  }

  /** How late the voice sits against the beat, in seconds (early is negative), when it was clear. */
  private lag(): number | null {
    if (!this.session.pair) return null;
    const groove = scoreMix(this.session, this.stage.lanes).parts.find((p) => p.id === "groove");
    const m = /~(\d+) ms (late|early)/.exec(groove?.text ?? "");
    return m ? (Number(m[1]) / 1000) * (m[2] === "late" ? 1 : -1) : null;
  }

  private loop(ask: Extract<Ask, { do: "loop" }>) {
    const { setLoop, loopStart, loopEnd } = useStudioStore.getState();
    if (!ask.on) {
      setLoop({ enabled: false, start: loopStart, end: loopEnd });
      return this.tell(say("Loop off.", "لوپ خاموش شد."));
    }
    const where = place(ask.spans.length ? ask : { spans: [{ place: "here" }] }, this.stage);
    if (!where) return;
    if ("cannot" in where) return this.tell(where.cannot);
    const { start, end } = where.ranges[0];
    asAuthor("ai", "Loop", () => setLoop({ enabled: true, start, end }));
    this.at = start;
    this.play = true;
    this.tell(say(`Looping ${timesOf([{ start, end }]).en}.`, `${timesOf([{ start, end }]).fa} تکرار می‌شه.`));
  }

  private async idea(ask: Extract<Ask, { do: "idea" }>): Promise<void> {
    const { want } = ask;
    if (!ask.on) return this.without(want);
    const there = THERE[want];
    if (ask.spans.length && there) return this.vibe({ do: "vibe", id: there, on: true, target: ask.target, spans: ask.spans });
    if (ask.spans.length && (want === "breakdown" || want === "acapella")) {
      return this.run(want === "acapella" ? { do: "only", target: { parts: ["vocal"], lanes: [] }, spans: ask.spans } : { do: "mute", on: true, target: { parts: [partsIdea(this.session) || lanesOf({ parts: ["drums"], lanes: [] }, this.stage.lanes).length ? "drums" : "beat"], lanes: [] }, spans: ask.spans });
    }
    const fix = FIXES[want];
    if (fix) {
      if (fixHolder(fix)) return this.tell(say("That's already fixed.", "این قبلاً درست شده."));
      const can = availableFixes(this.session);
      if (!can.has(fix)) {
        const fine = findings(this.session, this.stage.lanes).filter((f) => f.fix === fix).map((f) => f.text);
        return this.tell(...(fine.length ? fine : [say("There's nothing to fix there: it already fits.", "چیزی برای درست کردن نیست؛ همین الان هم می‌خوره.")]));
      }
      const idea = mixFix(this.session, [fix]);
      if (!idea || !addFix(this.session, fix, can)) return this.tell(say("I couldn't fix that in this mix.", "نتونستم این رو توی این میکس درست کنم."));
      const held = fixHolder(fix) ?? idea;
      this.changed(held, ideaName(held), held.listenAt);
      return this.tell(...findings(this.session, this.stage.lanes).filter((f) => f.fix === fix).map((f) => f.text).slice(0, 2));
    }
    if (want === "master") return this.mastering();
    if (want === "surprise") {
      const styles = this.ctx.ideas().filter((i) => i.kind === "full" && !this.on.has(i.id));
      const style = styles.length ? this.first([styles[(this.memory.asked * 5 + 2) % styles.length].id]) : null;
      return style ? this.said(style) : this.tell(this.needsBoth());
    }
    if (want === "octave") return this.trying([ask.up ? "layer-octave-up" : "layer-octave-down", "layer-octave-up"], want);
    if (want === "mashup" || want === "duet" || want === "blend" || want === "swap") {
      const kinds = want === "duet" ? ["mash-duet:"] : want === "blend" ? ["mash-blend:"] : ["mash-swap:", "mash-duet:"];
      const ids = kinds.flatMap((k) => this.ctx.ideas().filter((i) => i.id.startsWith(k)).map((i) => i.id));
      const next = ids.find((id) => !this.on.has(id));
      if (next) return this.trying([next], want);
      this.tell(say("That takes two songs: add a second one, voice and beat.", "این دو تا آهنگ می‌خواد؛ یک آهنگ دیگه با صدا و بیتش اضافه کن."));
      return this.open("library");
    }
    return this.trying(IDEAS[want] ?? [], want, ask.spans.length > 0);
  }

  private needsBoth() {
    return say("That needs a vocal and a beat I can match.", "این یک خواننده و یک بیت می‌خواد که بتونم با هم هماهنگ کنم.");
  }

  private said(idea: Idea) {
    if (!this.put(idea)) return;
    const n = ideaName(idea);
    this.tell(say(`${n.en}: ${idea.short.charAt(0).toLowerCase()}${idea.short.slice(1)}.`, `${n.fa} رو گذاشتم.`));
  }

  private trying(ids: string[], want: Want, placed = false) {
    const idea = this.first(ids);
    if (!idea) {
      const { pair } = this.session;
      return this.tell(!pair ? this.needsBoth() : want === "noGaps" || want === "rightAway" || want === "clash" ? say("There's nothing to fix there: it already fits.", "چیزی برای درست کردن نیست؛ همین الان هم می‌خوره.") : say("That doesn't fit this mix: I couldn't find a good place for it.", "این به این میکس نمی‌خوره؛ جای خوبی براش پیدا نکردم."));
    }
    if (this.on.has(idea.id)) return this.tell(say(`${ideaName(idea).en} is already on.`, `${ideaName(idea).fa} الان هم روشنه.`));
    // Asked for one thing, given its nearest: say so.
    if (idea.id === "moment-build" && want !== "build") this.tell(say("This beat has no clear drop, so I built up to the voice instead.", "این بیت دراپ مشخصی نداره؛ به جاش تا ورود خواننده اوج گرفتم."));
    this.said(idea);
    if (placed && idea.listenAt !== undefined) this.tell(say(`It goes where it works best in this song, around ${clockOf(idea.listenAt).en}.`, `جایی رفت که توی این آهنگ بهتر می‌شینه، حدود ${clockOf(idea.listenAt).fa}.`));
  }

  private without(want: Want) {
    const ids = new Set([...(IDEAS[want] ?? []), ...(want === "octave" ? ["layer-octave-up", "layer-octave-down"] : []), ...(want === "master" ? [MASTERING_ID] : [])]);
    const fix = FIXES[want];
    const off = (trialNow()?.ideas ?? []).filter((i) => ids.has(i.id) || (fix && i.id.startsWith("fix:") && i.id.includes(fix)));
    if (!off.length) {
      if (want === "harmony" || want === "layer" || want === "double" || want === "choir") return this.hand(silence({ do: "mute", on: true, target: { parts: ["layers"], lanes: [] }, spans: [] }, this.stage));
      return this.tell(say("That isn't on right now.", "این الان روشن نیست."));
    }
    for (const i of off) removeFromTrial(this.session, i.id);
    this.play = true;
    this.tell(say(`Took off ${off.map((i) => this.name(i).en).join(", ")}.`, `${off.map((i) => this.name(i).fa).join("، ")} رو برداشتم.`));
  }

  private vibe(ask: Extract<Ask, { do: "vibe" }>) {
    const id = VIBE_PREFIX + ask.id;
    if (!ask.on) {
      if (!this.on.has(id)) return this.tell(say("That isn't on right now.", "این الان روشن نیست."));
      removeFromTrial(this.session, id);
      this.play = true;
      return this.tell(say("Took it off.", "برش داشتم."));
    }
    const where = place(ask, this.stage);
    if (where && "cannot" in where) return this.tell(where.cannot);
    const { parts } = ask.target;
    const which = parts.includes("all") || !parts.length ? null : parts.includes("vocal") && !parts.includes("beat") ? "vocal" : parts.includes("vocal") ? null : "beat";
    const base = trialNow()?.baseline.lanes ?? this.stage.lanes;
    const made = vibeIdea(base, ask.id, which);
    if (!made) return this.tell(say("There's nothing in the mix that sound works on.", "چیزی توی میکس نیست که این صدا روش کار کنه."));
    const name = ideaName(made);
    if (!where) {
      if (!this.put(made, name)) return;
      if (ask.id === "space" && /[8۸]\s?-?(d|بعدی)/i.test(this.text)) this.tell(say("Sound that really circles your head (“8D”) isn't something the Studio can do. This is the nearest thing to it.", "صدایی که واقعاً دور سرت بچرخه (۸D) رو استودیو نداره؛ این نزدیک‌ترین چیز بهشه."));
      return this.tell(say(`${name.en}: ${made.short.charAt(0).toLowerCase()}${made.short.slice(1)}.`, `${name.fa}: ${explain(`vibe:${ask.id}`)!.fa.split(": ")[1]}`));
    }
    // Heard only there: its own idea, so several parts can each have a sound of their own.
    const ranges = which === "vocal" ? forVoice(where.ranges, this.stage) : where.ranges;
    const full = say(`${name.en}, ${where.name.en}`, `${name.fa}، ${where.name.fa}`);
    const idea: Idea = {
      ...made,
      id: `ask:${id}:${ranges.map((r) => Math.round(r.start)).join("-")}`,
      title: full.en,
      edits: made.edits!.filter((e) => !("speed" in e)),
      scope: { range: { ...ranges[0], label: name.en }, also: ranges.slice(1), lanes: null },
      listenAt: Math.max(0, ranges[0].start - 4),
    };
    if (this.put(idea, full)) this.tell(say(`${name.en} only in ${where.name.en} (${timesOf(where.ranges).en}); the rest stays as it was.`, `${name.fa} فقط توی ${where.name.fa} (${timesOf(where.ranges).fa})؛ بقیه همون‌طور موند.`));
  }

  private async again(ask: Extract<Ask, { do: "again" }>): Promise<void> {
    const { last } = this.memory;
    const aimed = ask.target.parts.length + ask.target.lanes.length > 0;
    if (!last) return this.tell(say("Tell me what to change: for example “vocal louder” or “more bass”.", "بگو چی رو عوض کنم؛ مثلاً «صدای خواننده بلندتر» یا «بیس بیشتر»."));
    if (aimed && "target" in last) {
      if (ask.instead) this.takeBack();
      return this.run({ ...last, target: ask.target } as Ask);
    }
    if (last.do === "turn") {
      const dir = (ask.dir || 1) * (last.dir || 1);
      return this.run({ ...last, amount: undefined, off: undefined, dir: dir as 1 | -1, size: ask.dir < 0 && ask.size === "some" ? "little" : ask.size });
    }
    if (ask.dir < 0) return this.takeBack(true);
    return this.best(say("Here's what would take it further.", "این‌ها جلوترش می‌برن."));
  }

  /** Takes back what the last request did, and only that. */
  private takeBack(loud = false) {
    const step = this.memory.past.at(-1);
    const now = trialNow();
    this.moved = true;
    if (step && step.after === now) {
      this.memory.past.pop();
      this.memory.future.push(step);
      restoreTrial(step.before);
      if (loud) this.tell(say("Took the last change back.", "آخرین تغییر رو برگردوندم."));
      return;
    }
    if (now) {
      this.memory.future = [{ before: null, after: now }];
      revertTrial();
      if (loud) this.tell(say("Took it off: the mix is as it was before.", "برش داشتم؛ میکس مثل قبل شد."));
      return;
    }
    undo();
    if (loud) this.tell(say("Undone.", "برگشت."));
  }

  private async control(ask: Extract<Ask, { do: "control" }>): Promise<void> {
    const t = trialNow();
    switch (ask.what) {
      case "keep": {
        this.moved = true;
        const kept = keepTrial();
        this.memory.totals.clear();
        this.memory.past = [];
        this.tell(kept.length ? say(`Kept: ${kept.map((i) => this.name(i).en).join(", ")}. Undo takes it back.`, `نگه داشتم: ${kept.map((i) => this.name(i).fa).join("، ")}. با undo برمی‌گرده.`) : say("Nothing new to keep: the mix is as you left it.", "چیز تازه‌ای برای نگه داشتن نیست."));
        return kept.length ? this.open("save") : undefined;
      }
      case "undo":
        return this.takeBack(true);
      case "undoAll":
        this.moved = true;
        if (!t) return this.tell(say("Nothing is being tried: the mix is as you left it.", "الان چیزی در حال امتحان نیست؛ میکس همون‌طوریه که گذاشتی."));
        this.memory.future = [{ before: null, after: t }];
        this.memory.past = [];
        this.memory.totals.clear();
        revertTrial();
        return this.tell(say("Everything's off: the mix is as it was.", "همه رو برداشتم؛ میکس مثل قبل شد."));
      case "redo": {
        this.moved = true;
        const step = this.memory.future.pop();
        if (step) {
          restoreTrial(step.after);
          this.memory.past.push(step);
        } else redo();
        this.play = true;
        return this.tell(say("Put it back.", "دوباره گذاشتمش."));
      }
      case "before":
      case "after":
        this.moved = true;
        if (!t) return this.tell(say("Nothing is being tried, so there's nothing to compare.", "چیزی در حال امتحان نیست که مقایسه کنیم."));
        compare(ask.what === "before" ? "original" : "idea");
        this.play = true;
        this.ask("arrow-left-right", ask.what === "before" ? say("Now with the changes", "حالا با تغییرها") : say("Now without them", "حالا بدون تغییرها"), ask.what === "before" ? say("after", "بعدش") : say("before", "قبلش"));
        return this.tell(ask.what === "before" ? say("This is how it was.", "قبلاً این‌طوری بود.") : say("This is with the changes.", "این با تغییرهاست."));
      case "play": {
        const where = place(ask, this.stage);
        if (where && "cannot" in where) return this.tell(where.cannot);
        this.play = true;
        this.at = where?.ranges[0].start;
        return this.tell(where ? say(`Playing from ${where.name.en}, ${clockOf(where.ranges[0].start).en}.`, `پخش از ${where.name.fa}، ${clockOf(where.ranges[0].start).fa}.`) : say("Playing.", "داره پخش می‌شه."));
      }
      case "stop":
        audioEngine.pause();
        return this.tell(say("Stopped.", "قطع شد."));
      case "best":
      case "next":
        return this.best();
      case "another": {
        const last = trialNow()?.ideas.filter((i) => !i.edits).at(-1);
        if (!last) return this.best();
        const rest = this.ctx.ideas().filter((i) => i.kind === last.kind && !this.on.has(i.id));
        const from = this.ctx.ideas().filter((i) => i.kind === last.kind).findIndex((i) => i.id === last.id);
        const next = rest.length ? this.first([...rest.slice(from), ...rest].map((i) => i.id)) : null;
        if (!next) return this.best();
        return this.said(next);
      }
      case "finish":
        return this.finish();
      case "names":
        return this.naming();
      case "clear":
        return this.tell(say("The Clear button at the top of the Studio empties the mix. I leave that one to you.", "دکمه‌ی Clear بالای استودیو میکس رو خالی می‌کنه؛ این یکی رو به خودت می‌سپارم."));
      case "help":
        return this.help();
    }
  }

  private help() {
    this.tell(
      say(
        "Say it in your own words, English or Persian. For example:\n• “Why does it sound off?” or “make it sound good”\n• “Vocal 3 dB louder in the chorus”, “less bass”, “slower”\n• “Make the intro sound like an old radio”, “dreamy”, “like next door”\n• “Mute the drums before the drop”, “cut the last 8 bars”\n• “Give me 3 versions”, “finish it”, “find a beat that fits”\n• “More”, “the beat too”, “undo that”",
        "با زبون خودت بگو، فارسی یا انگلیسی. مثلاً:\n• «چرا بد به نظر می‌رسه؟» یا «بهترش کن»\n• «توی کورس صدای خواننده رو بلندتر کن»، «بیس کمتر»، «کندتر»\n• «اینترو رو مثل رادیوی قدیمی کن»، «رویایی»، «انگار از اتاق بغلی»\n• «قبل از دراپ درام رو قطع کن»، «۸ میزان آخر رو ببر»\n• «سه تا نسخه بده»، «تمومش کن»، «یه بیت پیدا کن که بخوره»\n• «بیشتر»، «بیت رو هم»، «اونو برگردون»"
      )
    );
  }

  private async best(intro?: Say): Promise<void> {
    if (!this.session.pair) return this.tell(this.needsBoth());
    this.versions = await versions(this.session, this.ctx.ideas(), () => new Promise((r) => setTimeout(r, 0)));
    const now = scoreOf(this.session) ?? 0;
    if (!this.versions.length) return this.tell(this.needsBoth());
    const n = num(this.versions.length);
    this.tell(intro ?? say(`I tried the combinations and picked ${n.en} very different versions. Your mix scores ${now} now. Tap one to hear it.`, `ترکیب‌ها رو امتحان کردم و ${n.fa} نسخه‌ی کاملاً متفاوت برات انتخاب کردم. امتیاز میکست الان ${num(now).fa}ه. بزن روی هر کدوم تا بشنوی.`));
  }

  private async finish(): Promise<void> {
    if (!this.session.pair) return this.tell(this.needsBoth());
    // What's already on is the person's choice: finished as it is.
    if (!trialNow()?.ideas.length) {
      const [top] = await versions(this.session, this.ctx.ideas(), () => new Promise((r) => setTimeout(r, 0)));
      if (top) {
        const on = tryIdeas(this.session, top.ideas);
        for (const i of on) this.changed(i, ideaName(i), i.listenAt);
        this.tell(say(`Of everything I tried, “${top.title.en}” came out best: ${on.map((i) => ideaName(i).en).join(" + ")}.`, `از بین همه‌ی چیزهایی که امتحان کردم «${top.title.fa}» بهترین شد: ${on.map((i) => ideaName(i).fa).join(" + ")}.`));
      }
    } else if (!this.on.has("sound-pro")) {
      const pro = this.first(["sound-pro"]);
      const before = scoreOf(this.session) ?? 0;
      const said = this.lines.length;
      if (pro && this.put(pro)) {
        // Only when it helps: a mix that already sits well is left as the person made it.
        if ((scoreOf(this.session) ?? 0) < before) {
          removeFromTrial(this.session, pro.id);
          this.changes = this.changes.filter((c) => c.idea.id !== pro.id);
          this.lines.length = said;
          this.tell(say("Your mix already sits well, so I left the balance as you have it.", "میکست همین الان هم خوب نشسته، پس به بالانسش دست نزدم."));
        } else this.tell(say("I mixed every line from its measurements, on top of what you had on.", "روی همون‌هایی که داشتی، هر خط رو از روی اندازه‌گیری میکس کردم."));
      }
    }
    await this.mastering();
    this.naming();
    this.open("save");
  }

  private async mastering(): Promise<void> {
    const { master } = this.outside;
    const done = master ? await master(trialNow()?.ideas.some((i) => /club|festival|hard/.test(i.id)) ? "loud" : "streaming").catch(() => null) : null;
    if (!done) return this.tell(say("I couldn't render the mix to master it. Try again once it plays.", "نتونستم میکس رو برای مسترینگ رندر کنم. وقتی پخش شد دوباره امتحان کن."));
    const idea = done.idea;
    if (!tryIdea(this.session, idea, { add: true })) return this.tell(say("Mastering only works on the whole song.", "مسترینگ فقط روی کل آهنگ می‌شه."));
    this.changed(idea, done.name);
    this.tell(done.text);
  }

  private naming() {
    const { vocal, beat } = this.session;
    const on = trialNow()?.ideas.map((i) => i.id) ?? [];
    this.tell(say("Some names for it (tap one to save under it):", "چند تا اسم براش (بزن تا با همون ذخیره بشه):"));
    for (const name of names(vocal?.trackTitle ?? null, beat?.trackTitle ?? null, on, this.memory.asked).slice(0, 4)) this.buttons.push({ icon: "heart", label: say(name, name), go: { name } });
  }

  private async find(asked: "vocals" | "beat" | null): Promise<void> {
    const { lanes } = this.stage;
    const vocal = this.session.vocal;
    const beat = this.session.beat;
    const kind = asked ?? (vocal && !beat ? "beat" : beat && !vocal ? "vocals" : "beat");
    const other = kind === "beat" ? vocal : beat;
    const current = kind === "beat" ? beat : vocal;
    const stems = await (this.outside.stems?.(kind) ?? Promise.resolve([]));
    const picks = suiting(stems, other?.bpm ?? null, other ? effectiveKey(other) : null, new Set(lanes.map((l) => l.stemId)));
    if (!picks.length) {
      this.tell(say("Nothing in the library fits closely enough. Upload a song, or look through the library yourself.", "چیزی توی کتابخانه نزدیک نبود. یک آهنگ آپلود کن یا خودت کتابخانه رو ببین."));
      this.open("library");
      return this.open("upload");
    }
    this.songs = { picks, kind, replaces: current?.laneId ?? null };
    const to = other ? laneName(other) : null;
    this.tell(kind === "beat" ? say(`Beats that suit ${to ? `“${to}”` : "your mix"} best, by speed and key:`, `بیت‌هایی که از نظر سرعت و گام به ${to ? `«${to}»` : "میکست"} بیشتر می‌خورن:`) : say(`Voices that suit ${to ? `“${to}”` : "your mix"} best, by speed and key:`, `صداهایی که از نظر سرعت و گام به ${to ? `«${to}»` : "میکست"} بیشتر می‌خورن:`));
  }

  private offerFixes() {
    const fixable = availableFixes(this.session);
    const wrong = findings(this.session, this.stage.lanes).filter((f) => f.status !== "good" && f.fix && fixable.has(f.fix));
    if (!wrong.length) return;
    this.offer = [{ do: "idea", want: "good", on: true, target: { parts: [], lanes: [] }, spans: [] }];
    this.ask("sparkles", say("Fix everything", "همه رو درست کن"), say("make it sound good", "بهترش کن"));
    const words: Partial<Record<FixId, [Say, Say]>> = { key: [say("Just the key", "فقط گام"), say("fix the key", "گام رو درست کن")], balance: [say("Just the volumes", "فقط بلندی‌ها"), say("balance it", "بالانسش کن")], sync: [say("Just the timing", "فقط زمان‌بندی"), say("sync them", "سینکشون کن")] };
    const kinds = new Set(wrong.map((f) => f.fix!));
    if (kinds.size > 1) for (const k of kinds) if (words[k]) this.ask("stethoscope", words[k]![0], words[k]![1]);
  }

  private async talk(what: Extract<Ask, { do: "talk" }>["what"]): Promise<void> {
    switch (what) {
      case "hello":
        return this.tell(say("Hi! Tell me what you'd like to hear, or ask what's wrong with the mix.", "سلام! بگو دوست داری چی بشنوی، یا بپرس میکس چه ایرادی داره."));
      case "thanks":
        return this.tell(say("Any time. Say “keep it” if you like it.", "خواهش می‌کنم. اگه خوشت اومد بگو «نگهش دار»."));
      case "praise":
        this.tell(say("Glad you like it! Shall I keep it?", "خوشحالم که دوستش داری! نگهش دارم؟"));
        if (trialNow()?.ideas.length) this.offer = [{ do: "control", what: "keep", spans: [] }];
        return;
      case "bad":
        if (trialNow() && this.memory.past.length) {
          this.takeBack();
          this.tell(say("Took that back. Shall I play you some different versions?", "اون رو برگردوندم. چند نسخه‌ی متفاوت بهت نشون بدم؟"));
        } else this.tell(say("Shall I play you some different versions?", "چند نسخه‌ی متفاوت بهت نشون بدم؟"));
        this.offer = [{ do: "control", what: "best", spans: [] }];
        return this.ask("sparkles", say("Yes, show me", "آره، نشون بده"), say("give me 3 versions", "سه تا نسخه بده"));
      case "yes": {
        const { offer } = this.memory;
        if (!offer) return this.tell(say("Good. What's next?", "خوبه. بعدی چی؟"));
        for (const a of offer) await this.run(a);
        return;
      }
      case "no":
        return this.tell(say("All right, leaving it as it is.", "باشه، همون‌طور می‌مونه."));
      case "who":
        return this.tell(say("I'm Remixt's assistant. I work right here on your device: I measure your mix and change it with the Studio's own tools. I'm not a chat AI, so short, direct requests work best.", "من دستیار Remixt هستم. همین‌جا روی دستگاه خودت کار می‌کنم؛ میکست رو اندازه می‌گیرم و با ابزارهای استودیو عوضش می‌کنم. چت‌بات نیستم، پس کوتاه و مستقیم بگو."));
    }
  }
}

/** What to say next, from how the mix is now: a fix that's needed, a moment it doesn't have yet, a way to finish. */
export function nextSteps(session: Session | null, memory: Memory, lang: Lang, turned = false): string[] {
  const out: Say[] = [];
  const trial = trialNow();
  const on = trial?.ideas.map((i) => i.id) ?? [];
  const has = (p: string) => on.some((id) => id.startsWith(p));
  if (turned) out.push(say("a bit more", "یه کم بیشتر"), say("undo that", "اونو برگردون"));
  if (session?.pair) {
    const { lanes } = useStudioStore.getState();
    if (!has("auto-good") && !has("full-") && findings(session, lanes).some((f) => f.status === "bad")) out.push(say("make it sound good", "بهترش کن"));
    if (session.drop?.kind === "drop" && !has("moment-") && !has("auto-good")) out.push(say("put the chorus on the drop", "کورس رو بذار روی دراپ"));
    if (!has("vibe-") && !has("ask:vibe-")) out.push(memory.asked % 2 ? say("make it dreamy", "رویاییش کن") : say("make the intro sound like an old radio", "اینترو رو مثل رادیوی قدیمی کن"));
    if (!has("layer-")) out.push(say("add a harmony", "هارمونی اضافه کن"));
    if (!on.length) out.push(say("give me 3 versions", "سه تا نسخه بده"), say("why does it sound off?", "چرا بد به نظر می‌رسه؟"));
    else out.push(say("finish it", "تمومش کن"), say("keep it", "نگهش دار"));
  } else if (session) out.push(session.vocal ? say("find a beat that fits", "یه بیت پیدا کن که بخوره") : say("find a vocal that fits", "یه خواننده پیدا کن که بخوره"));
  else out.push(say("what can you do?", "چیکار بلدی؟"));
  return out.slice(0, 4).map((s) => inLang(s, lang));
}

function finishReply(work: Work, lang: Lang, session: Session | null, score: Reply["score"]): Reply {
  return {
    lang,
    lines: work.lines.map((l) => inLang(l, lang)),
    changes: work.changes.map(({ idea, name }) => ({ idea, name: inLang(name, lang) })),
    score,
    versions: work.versions,
    songs: work.songs,
    buttons: work.buttons.slice(0, 7).map((b) => ({ ...b, label: inLang(b.label, lang) })),
    chips: nextSteps(session, work.memory, lang, work.changes.length > 0 && work.memory.last?.do === "turn").filter((c) => c !== work.text.trim()),
  };
}

const scoreOf = (session: Session) => (session.pair ? scoreMix({ ...session, projectBpm: useStudioStore.getState().projectBpm }, useStudioStore.getState().lanes).total : null);

/** Keeps the playhead at the same spot in the song when its speed changed. */
function samePlace(bpmBefore: number) {
  const { projectBpm, playhead } = useStudioStore.getState();
  if (typeof window !== "undefined" && Math.abs(projectBpm - bpmBefore) > 0.01) audioEngine.seek((playhead * bpmBefore) / projectBpm);
}

/** Does what `text` asks, and says what it did. */
export async function assist(text: string, ctx: CoproducerContext, memory: Memory, outside: Outside = {}): Promise<Reply> {
  const lanes = useStudioStore.getState().lanes;
  const request = understand(text, lanes.map((l) => ({ id: l.laneId, title: laneName(l) })));
  const { lang, asks } = request;
  const work = new Work(ctx, memory, request, outside, text);
  memory.asked++;
  if (!asks.length) {
    const odd = request.unknown.slice(0, 3).map((w) => (lang === "fa" ? `«${w}»` : `“${w}”`)).join(lang === "fa" ? "، " : ", ");
    work.tell(say(`I didn't get that${odd ? ` (${odd})` : ""}. Try it in a few plain words, or pick one of these.`, `متوجه نشدم${odd ? ` (${odd})` : ""}. ساده‌تر بگو یا یکی از این‌ها رو انتخاب کن.`));
    work.ask("sparkles", say("What can you do?", "چیکار بلدی؟"), say("what can you do?", "چیکار بلدی؟"));
    return finishReply(work, lang, ctx.session(), null);
  }
  let session = ctx.session();
  if (asks.some(needsEars)) {
    session = await ctx.listen();
    if (!session) {
      work.tell(say("There's nothing in the mix yet. Add a song from the library, or upload one, and I'll listen to it.", "هنوز چیزی توی میکس نیست. از کتابخانه یک آهنگ اضافه کن یا آپلود کن تا گوش بدم."));
      work.open("library");
      work.open("upload");
      return finishReply(work, lang, null, null);
    }
    // Changes go on what's being tried, not on the original being compared with it.
    if (trialNow()?.showing === "original" && !asks.some((a) => a.do === "control")) compare("idea");
  }
  const before = trialNow();
  const was = session && scoreOf(session);
  const bpm = useStudioStore.getState().projectBpm;
  for (const ask of asks) {
    await work.run(ask);
    if (!ask.howto && ["turn", "idea", "vibe", "mute", "only", "reverse"].includes(ask.do)) memory.last = ask;
  }
  memory.offer = work.offer;
  const after = trialNow();
  if (!work.moved && after !== before) {
    memory.past = [...memory.past, { before, after }].slice(-20);
    memory.future = [];
  }
  samePlace(bpm);
  if (work.play) hear(work.at);
  const now = session && work.changes.length ? scoreOf(session) : null;
  if (was !== null && now !== null && now <= was - 15) {
    work.tell(say(`Fair warning: the parts fit each other less well now (${was} → ${now}). Say “undo that” if you don't like it.`, `حواست باشه: الان کمتر به هم می‌خورن (از ${num(was).fa} به ${num(now).fa}). اگه خوشت نیومد بگو «اونو برگردون».`));
  }
  return finishReply(work, lang, session, was !== null && now !== null && was !== now ? { before: was, after: now } : null);
}

/** Puts one of the auditioned versions on, in place of whatever was on. */
export function putVersion(version: Version, ctx: CoproducerContext, memory: Memory) {
  const session = ctx.session();
  if (!session) return;
  const before = trialNow();
  const bpm = useStudioStore.getState().projectBpm;
  revertTrial();
  const on = tryIdeas(session, version.ideas);
  if (!on.length && before) restoreTrial(before);
  memory.past = [...memory.past, { before, after: trialNow() }].slice(-20);
  samePlace(bpm);
  if (on.length) hear(on.find((i) => i.listenAt !== undefined)?.listenAt);
}

/** Whether exactly this version is what's on. */
export const versionOn = (version: Version, trial: Trial | null) => !!trial && trial.ideas.length === version.ideas.length && version.ideas.every((i) => trial.ideas.some((t) => t.id === i.id));

/** Adds a library stem — in place of `replaces`, when given — and fits it to the rest at once. */
export async function bringSong(stem: LoadableStem, replaces: string | null, ctx: CoproducerContext, lang: Lang): Promise<string[]> {
  revertTrial();
  asAuthor("ai", replaces ? `Swapped in “${stem.track_title}”` : `Added “${stem.track_title}”`, () => {
    useStudioStore.getState().addStem(stem);
    if (replaces) useStudioStore.getState().removeLane(replaces);
  });
  const session = await ctx.listen();
  const good = session && ctx.ideas().find((i) => i.id === "auto-good");
  const fitted = !!(session && good && tryIdea(session, good));
  if (fitted) hear(good.listenAt);
  const score = session && scoreOf(session);
  return [
    say(
      `“${stem.track_title}” is in${fitted ? `, matched to the rest${score !== null ? `: the mix scores ${score}` : ""}` : ""}. Undo brings the old one back.`,
      `«${stem.track_title}» اضافه شد${fitted ? ` و با بقیه هماهنگش کردم${score !== null ? `؛ امتیاز میکس ${num(score).fa}` : ""}` : ""}. با undo قبلی برمی‌گرده.`
    ),
  ].map((l) => inLang(l, lang));
}

/** What it says first, before anything's asked: what it heard, and what it would do. */
export function firstLook(session: Session, lang: Lang): Reply {
  const memory = freshMemory();
  const work = new Work({ session: () => session, ideas: () => [], listen: async () => session }, memory, { lang, asks: [], avoid: { fields: [], parts: [] }, unknown: [] }, {});
  const { vocal, beat, pair } = session;
  if (pair && vocal && beat) {
    const score = scoreOf(session)!;
    work.tell(say(`I listened to “${laneName(vocal)}” over “${laneName(beat)}”. Together they score ${score} out of 100.`, `«${laneName(vocal)}» رو روی «${laneName(beat)}» گوش دادم. با هم از ۱۰۰ امتیاز ${num(score).fa} می‌گیرن.`));
    work.tell(...findings(session, useStudioStore.getState().lanes).filter((f) => f.status !== "good").slice(0, 3).map((f) => f.text));
    work.ask("sparkles", say("Make it sound good", "بهترش کن"), say("make it sound good", "بهترش کن"));
    work.ask("shuffle", say("3 versions to choose from", "سه نسخه برای انتخاب"), say("give me 3 versions", "سه تا نسخه بده"));
    work.ask("rocket", say("Finish it for me", "برام تمومش کن"), say("finish it", "تمومش کن"));
  } else {
    work.tell(vocal ? say(`I hear “${laneName(vocal)}” with no beat yet.`, `«${laneName(vocal)}» رو می‌شنوم، ولی هنوز بیتی نیست.`) : say("I hear a beat with nobody singing yet.", "یک بیت می‌شنوم، ولی هنوز کسی نمی‌خونه."));
    work.ask("magnet", vocal ? say("Find a beat that fits", "پیدا کردن بیت مناسب") : say("Find a vocal that fits", "پیدا کردن خواننده‌ی مناسب"), vocal ? say("find a beat that fits", "یه بیت پیدا کن که بخوره") : say("find a vocal that fits", "یه خواننده پیدا کن که بخوره"));
  }
  return finishReply(work, lang, session, null);
}
