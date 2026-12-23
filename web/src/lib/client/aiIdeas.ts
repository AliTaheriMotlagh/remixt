"use client";

import { ALL_ASPECTS, type Aspect, type Vibe } from "./aiControl";
import type { StemAnalysis } from "./analysis";
import { beatBody, beatLifts, isReprise, placeVocal, repriseClips, repriseFor, sectionBars, steadyStructure, type BeatStructure, type Reprise } from "./arrange";
import { chromaMatch, planNewSong, type NsBeat, type NsPlan, type NsSection, type NsTweaks, type NsVocal } from "./newSong";
import { lineKey, stemLyrics } from "./newSongLyrics";
import { analyzeLane, suggestMatches } from "./autoMatch";
import { gatePattern, pumpPattern, spliceAutomation } from "./automationPatterns";
import { findParts } from "./beatParts";
import { asWholeTake, clipEnd, clipId, clipStart, clipsOf, moveClips, normaliseLane, playsInOrder, stutterLane } from "./clipEdit";
import { DEFAULT_OPTIONS, findChorus, planFromOptions, type Entry, type MatchOptions, type Structure } from "./matchOptions";
import { tempoFit } from "./matchFinder";
import { clock, originOf, type Scope } from "./aiScope";
import { adviseShift, harmonyStatus, pickShift, scanHarmony, worstStretch, type HarmonyScan, type HarmonyStretch } from "./harmony";
import { bestKeyShift, keyFit, keyLabel, transposeKey } from "./musicKey";
import { laneTones } from "./laneTones";
import { heardSpans, mainBacking, mashableSongs, sameSong, type MixSong } from "./mashup";
import { BACKING_LUFS, VOCAL_OFFSET_DB, bandGains, compressorGainDb, engineerMix, loudnessChange, type EngineerLane, type EngineerPlan, type Tone } from "./mixEngineer";
import { pairPlanPatches, preparePair, type PairContext, type TempoChoice } from "./pairMatch";
import {
  DEFAULT_FX,
  beatLength,
  effectiveKey,
  laneFromStem,
  laneName,
  useStudioStore,
  type AutoPoint,
  type LaneClip,
  type LoadableStem,
  type LaneFx,
  type LanePatch,
  type MasterFx,
  type StudioLane,
} from "./studioStore";
import type { IconName } from "@/components/Icon";
import { isBacking } from "@/lib/stemKinds";
import { splitSongTitle, type LyricLine } from "@/lib/lyrics";
import { linesInEveryPlay } from "./vocalTime";

// The AI producer. A vocal from one song over a beat from another rarely
// sounds good as it lands: different speeds, clashing keys, lines that
// don't fall on the beat, a vocal buried or pasted on top. This listens to
// both (tempo, key, bars, the vocal's sections and chorus, the beat's
// drop) and offers, in plain words:
//
//   Make it sound good — everything fixed in one go, the chorus on the drop
//   Mix check          — what's wrong right now, each with a fix
//   Styles             — whole remixes for a vibe (radio, club, TikTok…)
//   Drops & moments    — the chorus on the drop, build-ups, drum drops,
//                        stutters, swells — using the beat's own drums and
//                        bass (split out by Demucs) when they're in the mix
//   Pro mix            — the mix engineer (mixEngineer.ts): every line
//                        measured at full rate and mixed from what it
//                        measures; on by default inside the styles and sounds
//   Mashup             — with two or more songs: one's vocal over another's
//                        beat, a duet taking turns, a DJ blend between them
//   More               — single arrangement, tempo and sound ideas
//
// A vocal longer than its beat keeps every section: the beat's main part
// plays again under the rest (arrange.ts, "Making a beat last").
//
// It's all the studio's own analysis, running in the browser: no account,
// no key, no model to install. Every idea is worked out from one starting
// mix and sets its values outright, and is tried from that same starting
// mix (aiTrial.ts): trying another swaps it in rather than piling on top.
// Each records what it touches (its aspects), so ideas that touch
// different things can be on together.

export type Role = "remixer" | "engineer" | "beatmaker";

/** Fix everything · fix one thing · a whole style · a moment · a single idea. */
export type IdeaKind = "auto" | "sync" | "fix" | "full" | "moment" | "idea";

export type Idea = {
  id: string;
  role: Role;
  kind: IdeaKind;
  /** The idea tile.s icon. */
  icon: IconName;
  title: string;
  /** In a few plain words: what you'll hear. */
  short: string;
  /** Why it helps, from what the analysis heard. */
  why: string;
  /** Exactly what applying it changes. */
  lines: string[];
  patches: Record<string, LanePatch>;
  projectBpm?: number;
  /** What it changes, for combining ideas. */
  aspects: Aspect[];
  /** The styles it suits, to put first when the person picks one. */
  vibes: Vibe[];
  /** A good moment to start listening from, in seconds. */
  listenAt?: number;
  /** The lanes it was worked out for, and the stem each was playing. */
  stems: Record<string, string>;
  /**
   * Lanes it swaps in: the beat replaced by its own drums, bass and melody
   * from the library (they add up to the same sound), so they can drop out
   * on their own. Undoing the idea puts the beat back.
   */
  lanes?: LaneChange;
  /** A new song from everything (NEW_SONG_ID): its plan, the songs' names and a line sung in each part, for the song map. */
  song?: NewSongMap;
  /**
   * A change the co-producer made by hand (Ask AI) rather than an idea the
   * studio worked out: applied on top of everything else, to wherever the
   * lanes are then, so it can be switched on and off like any idea.
   */
  edits?: HandEdit[];
  /**
   * Where a hands-on change is heard, when only in part of the song (a
   * line re-keyed where it rubs): the mix with everything else on stays as
   * it is outside it (see aiScope.ts).
   */
  scope?: Scope;
  /** The mix engineer's measurements and decisions, for the ideas it made (shown on the Style tab). */
  engineer?: EngineerPlan;
};

export type LaneChange = { add: StudioLane[]; remove: string[] };

/** The effects a hands-on change can move by an amount from wherever they are. */
export type FxAmount = "pan" | "eqLow" | "eqLowMid" | "eqMid" | "eqHigh" | "drive" | "width" | "reverb" | "delay" | "duck";

/** One hands-on change: to a lane (and the vocal layers that follow it), to some stretches of one, or to the whole song. */
export type HandEdit =
  | {
      laneId: string;
      volume?: number;
      /** Louder or softer by this many dB from wherever everything else on puts it (its layers with it). */
      gainDb?: number;
      pitchSemitones?: number;
      /** Higher or lower by this many semitones from wherever it is (its layers with it). */
      shift?: number;
      fx?: Partial<LaneFx>;
      /** Effects moved by an amount from wherever they are (reverb +0.12), kept in their range. */
      fxBy?: Partial<Record<FxAmount, number>>;
      muted?: boolean;
      /** Moves the lane (and its layers) later, or earlier when negative, by this many seconds. */
      nudgeSeconds?: number;
    }
  | {
      laneId: string;
      /** Only these stretches of the song (timeline seconds): the lane is cut there, and just those pieces change. */
      within: { start: number; end: number }[];
      gainDb?: number;
      muted?: boolean;
      reverse?: boolean;
    }
  | {
      /** The whole song faster (above 1) or slower, everything together. */
      speed: number;
    }
  | {
      /** A stretch of the whole song taken out (timeline seconds); what's after it moves up. */
      cut: { start: number; end: number };
    }
  | {
      /** The master's settings, or with `by`, moved by these amounts. */
      master: Partial<MasterFx>;
      by?: boolean;
    };

export type IdeaOptions = {
  vibe: Vibe;
  /**
   * Keep every track whole: the AI moves, stretches, re-keys and levels
   * lanes but never cuts them into clips (see wholeIfAsked).
   */
  keepWhole?: boolean;
  /**
   * How the vocal and the beat meet (a SYNC_TEMPLATES id): who keeps
   * their speed and key, and when the vocal comes in. Every idea that
   * places the vocal — Make it sound good, the fixes, the styles — uses it,
   * so picking a style never undoes the sync the person chose.
   */
  sync?: string;
  /**
   * When the vocal comes in, chosen on its own: after the beat's intro
   * ("auto"), on bar 1, or after 4 or 8 bars. It goes with whichever of
   * the "who leads" syncs is picked (see LEAD_SYNCS); unset, the sync's own.
   */
  entry?: Entry;
  /** Long instrumental gaps between the vocal's sections closed up — with any "who leads" sync. */
  tight?: boolean;
  /**
   * Styles and sounds engineered from measurement (see mixEngineer.ts):
   * their colour kept, the low end, mud, masking and levels worked out
   * from each line's own tone. On unless false; needs the tones measured.
   */
  proMix?: boolean;
  /** The person's changes to a new song from everything (the tools under its map, see newSong.ts). */
  newSong?: NsTweaks;
};

/** What the ideas are worked out from — the mix as it was when asked. */
/** What the song map shows of a new song from everything. */
export type NewSongMap = {
  plan: NsPlan;
  names: Record<string, string>;
  lines: Record<number, string>;
  /** The new song's words: every sung line of every singer, timed to where it plays now (empty when no song had timed lyrics). */
  sheet: LyricLine[];
};

export type Session = {
  lanes: StudioLane[];
  projectBpm: number;
  analyses: Map<string, StemAnalysis>;
  vocal: StudioLane | null;
  beat: StudioLane | null;
  pair: PairContext | null;
  /** The beat's biggest lift, in its own bars, if it has one. */
  drop: Drop | null;
  /** The beat's drums, bass and melody in the library (split when its song was uploaded), if any. */
  beatParts: LoadableStem[];
  /** Things worth telling the user (e.g. why there are no timing ideas). */
  notes: string[];
  /** Each stem measured at full rate, by stem id, for the mix engineer (missing in sessions made by hand). */
  tones?: Map<string, Tone>;
  /**
   * With two or more songs in the mix: each song's vocal matched to each
   * song's beat (by pairKey), for the mashups — a vocal over the other
   * song's beat, a duet, a DJ blend from one into the other.
   */
  pairs?: Map<string, PairContext>;
  signature: string;
  /** Where everything was on the timeline (see timingSignature). */
  timing: string;
  options: IdeaOptions;
};

/**
 * What the ideas depend on: which lanes there are, what they play, and
 * their source tempos. A change here means listening again.
 */
export function mixSignature(lanes: StudioLane[]) {
  return lanes.map((l) => `${l.laneId}:${l.stemId}:${l.bpm?.toFixed(2) ?? "-"}`).join("|");
}

/**
 * What the ideas are placed against: where each lane's audio sits, how
 * fast and at what pitch it plays, and the project tempo.
 */
export function timingSignature(lanes: StudioLane[], projectBpm: number) {
  return `${projectBpm.toFixed(3)}#${lanes
    .map((l) => `${l.laneId}:${l.offsetSeconds.toFixed(3)}:${l.tempoRatio.toFixed(4)}:${l.pitchSemitones}:${JSON.stringify(l.clips ?? null)}`)
    .join("|")}`;
}

/** The vocal and beat to work on: the selected ones, else the first of each. */
export function pickPair(lanes: StudioLane[], selected: string[]) {
  const chosen = lanes.filter((l) => selected.includes(l.laneId));
  // A vocal's doubles and octaves follow it: picking one means its lead.
  const lead = (l: StudioLane | undefined) => (l && leadOf(l.laneId) ? lanes.find((x) => x.laneId === leadOf(l.laneId)) ?? l : l);
  const isLead = (l: StudioLane) => l.kind === "vocals" && !leadOf(l.laneId);
  const vocal = lead(chosen.find((l) => l.kind === "vocals")) ?? lanes.find(isLead) ?? lanes.find((l) => l.kind === "vocals") ?? null;
  const beat =
    chosen.find((l) => isBacking(l.kind)) ??
    lanes.find((l) => l.kind === "beat") ??
    lanes.find((l) => l.kind === "drums") ??
    lanes.find((l) => isBacking(l.kind)) ??
    null;
  return { vocal, beat };
}

export type Step = "listen" | "match" | "ideas";

/** Listens to every lane (cached per stem) and to the chosen vocal/beat pair. */
export async function prepareSession(
  vocalId: string | null,
  beatId: string | null,
  options: IdeaOptions,
  onStep: (step: Step) => void = () => {}
): Promise<Session> {
  const state = useStudioStore.getState();
  const lanes = state.lanes;
  const picked = pickPair(lanes, state.selectedLaneIds);
  const vocal = lanes.find((l) => l.laneId === vocalId) ?? picked.vocal;
  const beat = lanes.find((l) => l.laneId === beatId) ?? picked.beat;
  const notes: string[] = [];

  onStep("listen");
  const analyses = new Map<string, StemAnalysis>();
  await Promise.all(
    lanes.map(async (lane) => {
      const analysis = await analyzeLane(lane).catch(() => null);
      if (analysis) analyses.set(lane.laneId, analysis);
    })
  );

  // Full-rate measurements for the engineer: a moment per lane, kept per stem.
  const tones = await laneTones(lanes).catch(() => new Map<string, Tone>());

  onStep("match");
  let pair: PairContext | null = null;
  if (vocal && beat) {
    try {
      pair = await preparePair(vocal.laneId, beat.laneId);
    } catch (error) {
      notes.push(`${error instanceof Error ? error.message : "Couldn't match the vocal and beat"} — timing ideas are off.`);
    }
  } else {
    notes.push(vocal ? "Add a beat to unlock timing, drop and style ideas." : "Add a vocal to unlock timing, drop and style ideas.");
  }
  const beatParts = beat && beat.kind === "beat" ? await findParts(beat).catch(() => []) : [];
  // Songs together: every song's vocal matched to every song's beat (its own too, for its bars).
  // Four songs: the new song from everything takes up to four (the other mashups use the first three).
  const songs = mashableSongs(lanes).slice(0, 4);
  const pairs = new Map<string, PairContext>();
  if (songs.length >= 2) {
    if (pair) pairs.set(pairKey(pair.vocalLaneId, pair.beatLaneId), pair);
    for (const singer of songs) {
      for (const host of songs) {
        const v = singer.vocals[0];
        const b = mainBacking(host);
        if (!v || !b || pairs.has(pairKey(v.laneId, b.laneId))) continue;
        const matched = await preparePair(v.laneId, b.laneId).catch(() => null);
        if (matched) pairs.set(pairKey(v.laneId, b.laneId), matched);
      }
    }
    notes.push(`${songs.length} songs in the mix: the Mashup tab plays them together — one's vocal over another's beat, a duet, or a DJ blend.`);
  }
  onStep("ideas");
  return {
    lanes,
    projectBpm: state.projectBpm,
    analyses,
    vocal,
    beat,
    pair,
    drop: pair ? findDrop(pair.structure) : null,
    beatParts,
    notes,
    tones,
    pairs,
    signature: mixSignature(lanes),
    timing: timingSignature(lanes, state.projectBpm),
    options,
  };
}

/**
 * The session moved onto the mix as it is now — same lanes playing the
 * same stems, but timing, pitch or levels may have changed — keeping what
 * was heard, so nothing has to be listened to again.
 */
export function rebaseSession(session: Session, options = session.options): Session {
  const { lanes, projectBpm } = useStudioStore.getState();
  const current = (lane: StudioLane | null) => (lane && lanes.find((l) => l.laneId === lane.laneId)) ?? null;
  return {
    ...session,
    lanes,
    projectBpm,
    vocal: current(session.vocal),
    beat: current(session.beat),
    signature: mixSignature(lanes),
    timing: timingSignature(lanes, projectBpm),
    options,
  };
}

// --- Drafting -------------------------------------------------------------------------

/** A copy of the mix to try changes on; collects them as patches for applyLanePatches. */
class Draft {
  lanes: Map<string, StudioLane>;
  patches: Record<string, LanePatch> = {};
  projectBpm: number | undefined;
  lines: string[] = [];
  /** The beat's bars as the draft plays them — with its body repeated, when it was made to last (see adoptTiming). */
  played: BeatStructure | undefined;
  readonly session: Session;

  constructor(session: Session) {
    this.session = session;
    this.lanes = new Map(session.lanes.map((l) => [l.laneId, l]));
  }

  lane(id: string) {
    return this.lanes.get(id)!;
  }

  get bpm() {
    return this.projectBpm ?? this.session.projectBpm;
  }

  get beat() {
    return beatLength(this.bpm);
  }

  get bar() {
    return this.beat * 4;
  }

  patch(id: string, p: LanePatch) {
    const lane = this.lanes.get(id);
    if (!lane) return;
    const next = normaliseLane({ ...lane, ...p, offsetSeconds: Math.max(0, p.offsetSeconds ?? lane.offsetSeconds) });
    this.lanes.set(id, next);
    const merged = { ...this.patches[id], ...p };
    // Normalising can move the lane's start to its first clip; keep both in step.
    if ("clips" in p || "offsetSeconds" in p) {
      merged.clips = next.clips;
      merged.offsetSeconds = next.offsetSeconds;
    }
    this.patches[id] = merged;
  }

  /** Takes on lanes edited by clipEdit's pure edits, as patches. */
  adopt(lanes: StudioLane[]) {
    for (const next of lanes) {
      const before = this.lanes.get(next.laneId);
      if (!before || before === next) continue;
      const p: LanePatch = {};
      if (next.clips !== before.clips) p.clips = next.clips;
      if (next.offsetSeconds !== before.offsetSeconds) p.offsetSeconds = next.offsetSeconds;
      if (Object.keys(p).length) this.patch(next.laneId, p);
    }
  }

  get empty() {
    return Object.keys(this.patches).length === 0 && this.projectBpm === undefined;
  }

  /** What the collected changes touch, compared with the starting mix. */
  aspects(): Aspect[] {
    const found = new Set<Aspect>();
    const differs = (a: unknown, b: unknown) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
    for (const [id, p] of Object.entries(this.patches)) {
      const before = this.session.lanes.find((l) => l.laneId === id);
      if (!before) continue;
      if (("clips" in p && differs(p.clips, before.clips)) || ("offsetSeconds" in p && Math.abs(p.offsetSeconds! - before.offsetSeconds) > 1e-3)) {
        found.add("arrangement");
      }
      if ("tempoRatio" in p && Math.abs(p.tempoRatio! - before.tempoRatio) > 1e-4) found.add("tempo");
      if ("pitchSemitones" in p && p.pitchSemitones !== before.pitchSemitones) found.add("key");
      if ("volume" in p && Math.abs(p.volume! - before.volume) > 0.005) found.add("levels");
      if ("muted" in p && p.muted !== before.muted) found.add("levels");
      if ("fx" in p && differs(p.fx, before.fx)) found.add("effects");
      if ("automation" in p && differs(p.automation, before.automation)) found.add("automation");
    }
    if (this.projectBpm !== undefined && Math.abs(this.projectBpm - this.session.projectBpm) > 0.01) found.add("tempo");
    return ALL_ASPECTS.filter((a) => found.has(a));
  }

  /**
   * Vocal layers (doubles, octaves — see layerIdeas) go wherever their lead
   * vocal went: same clips, speed and start (plus their own small offset),
   * and the same change of pitch. Layers this draft moved itself are left.
   */
  private followLeads() {
    for (const layer of this.lanes.values()) {
      const leadId = leadOf(layer.laneId);
      const leadPatch = leadId ? this.patches[leadId] : undefined;
      if (!leadId || !leadPatch || layer.laneId in this.patches) continue;
      const lead = this.lanes.get(leadId);
      const leadBefore = this.session.lanes.find((l) => l.laneId === leadId);
      const layerBefore = this.session.lanes.find((l) => l.laneId === layer.laneId);
      if (!lead || !leadBefore || !layerBefore) continue;
      const p: LanePatch = {};
      if ("clips" in leadPatch || "offsetSeconds" in leadPatch || "tempoRatio" in leadPatch) {
        p.clips = lead.clips?.map((c) => ({ ...c })) ?? null;
        p.tempoRatio = lead.tempoRatio;
        p.offsetSeconds = lead.offsetSeconds + (layerBefore.offsetSeconds - leadBefore.offsetSeconds);
      }
      if ("pitchSemitones" in leadPatch) p.pitchSemitones = lead.pitchSemitones + (layerBefore.pitchSemitones - leadBefore.pitchSemitones);
      if ("volume" in leadPatch && leadBefore.volume > 0) {
        p.volume = Math.round(Math.min(1.5, (layerBefore.volume * lead.volume) / leadBefore.volume) * 100) / 100;
      }
      if (Object.keys(p).length) this.patch(layer.laneId, p);
    }
  }

  idea(
    meta: Pick<Idea, "id" | "role" | "icon" | "title" | "short" | "why"> & { kind?: IdeaKind; vibes?: Vibe[]; listenAt?: number; lanes?: LaneChange }
  ): Idea {
    this.followLeads();
    return {
      kind: "idea",
      vibes: [],
      ...meta,
      lines: this.lines,
      patches: this.patches,
      projectBpm: this.projectBpm,
      // Lanes added alongside (vocal layers) are a thing of their own.
      aspects: meta.lanes?.add.length && !meta.lanes.remove.length ? [...this.aspects(), "layers"] : this.aspects(),
      stems: Object.fromEntries(this.session.lanes.map((l) => [l.laneId, l.stemId])),
    };
  }
}

/** The lane id of a vocal layer's lead vocal (null for any other lane). */
export function leadOf(laneId: string): string | null {
  const at = laneId.indexOf("~layer-");
  return at > 0 ? laneId.slice(0, at) : null;
}

/** When a lane's audio first comes in, on the timeline. */
function entryOf(lane: StudioLane) {
  return Math.min(...clipsOf(lane).map((c) => clipStart(lane, c)));
}
function endOf(lane: StudioLane) {
  return Math.max(...clipsOf(lane).map((c) => clipEnd(lane, c)));
}

const pct = (ratio: number) => `${ratio >= 1 ? "+" : "−"}${Math.abs((ratio - 1) * 100).toFixed(1)}%`;
const st = (n: number) => `${n > 0 ? "+" : ""}${n} st`;

// --- The beat's drop ------------------------------------------------------------------

export type Drop = {
  /** The beat's own bar (from 0) where the lift lands. */
  bar: number;
  /** "drop": a clear jump in energy; "peak": no jump, just its loudest stretch. */
  kind: "drop" | "peak";
};

/**
 * Where the beat lifts the most: the 4-bar line whose next 4 bars are
 * loudest compared with the 4 before it (and loud in themselves). With no
 * real jump anywhere, its loudest 4 bars.
 */
export function findDrop(structure: BeatStructure): Drop | null {
  const energy = structure.barEnergy;
  const end = Math.min(structure.endBar, energy.length);
  if (end < 12) return null;
  const mean = (from: number, to: number) => {
    let sum = 0;
    for (let i = from; i < to; i++) sum += energy[i] ?? 0;
    return sum / Math.max(1, to - from);
  };
  const loudest = Math.max(...energy.slice(0, end), 1e-9);
  let best: { bar: number; score: number; rise: number } | null = null;
  for (let bar = 4; bar + 4 <= end; bar += 4) {
    const after = mean(bar, bar + 4);
    const rise = after / Math.max(1e-9, mean(bar - 4, bar));
    const score = rise * (after / loudest);
    if (!best || score > best.score) best = { bar, score, rise };
  }
  if (best && best.rise >= 1.3) return { bar: best.bar, kind: "drop" };
  let peak = { bar: 0, level: -1 };
  for (let bar = 0; bar + 4 <= end; bar += 4) {
    const level = mean(bar, bar + 4);
    if (level > peak.level) peak = { bar, level };
  }
  return { bar: peak.bar, kind: "peak" };
}

/** Where the beat's bar `bar` falls on the timeline, as the draft has it now. */
function beatBarTime(draft: Draft, bar: number) {
  const pair = draft.session.pair!;
  // With the beat swapped for its parts, any part has the beat's timing.
  const beat = draft.lanes.get(pair.beatLaneId) ?? draft.lane(draft.session.beat!.laneId);
  // The beat as it plays: with its body repeated, when the draft made it last (see adoptTiming).
  const structure = draft.played ?? pair.structure;
  return beat.offsetSeconds + structure.grid.time(structure.downbeat + 4 * bar) / beat.tempoRatio;
}

// --- Remixer & beatmaker: arrangement -------------------------------------------------

/** The tempo choice that bends the audio least. */
function gentlestTempo(pair: PairContext): TempoChoice {
  const cost = (c: TempoChoice) => Math.abs(Math.log(pair.tempos[c].vocalRatio)) + Math.abs(Math.log(pair.tempos[c].beatRatio));
  return cost("vocal") < cost("beat") - 0.01 ? "vocal" : "beat";
}

/** The sync template `options` ask for (Perfect sync when none), with the person's own timing choices on it. */
export function syncOf(options: IdeaOptions) {
  return withTiming(SYNC_TEMPLATES.find((t) => t.id === options.sync) ?? SYNC_TEMPLATES[0], options);
}

/** The sync template the person chose for this session. */
function syncChoice(session: Session) {
  return syncOf(session.options);
}

/**
 * The syncs that only say who leads — whose speed and key everything
 * takes. When the vocal comes in and whether gaps are closed are settings
 * of their own (IdeaOptions.entry, .tight) that go with any of them; the
 * other templates are those settings, ready-made, and keep their own.
 */
export const LEAD_SYNCS = ["perfect", "beat-leads", "vocal-leads", "middle"];

function withTiming(t: SyncTemplate, options: IdeaOptions): SyncTemplate {
  if (!LEAD_SYNCS.includes(t.id)) return t;
  return { ...t, entry: options.entry ?? t.entry, structure: options.tight ? "tight" : t.structure };
}

/** Who keeps their speed, as the chosen sync says — `own` (a style's own choice) only when the person left it on Perfect sync. */
function syncTempo(session: Session, own?: TempoChoice): TempoChoice {
  const t = syncChoice(session);
  if (t.tempo !== "gentlest") return t.tempo;
  return own ?? gentlestTempo(session.pair!);
}

/** Puts the vocal and beat in one key, whichever way the chosen sync says. */
function syncKey(draft: Draft) {
  return syncChoice(draft.session).keyTo === "vocal" ? fixBeatKey(draft) : fixKey(draft);
}

function adoptTiming(draft: Draft, result: ReturnType<typeof pairPlanPatches>) {
  for (const [id, patch] of Object.entries(result.patches)) {
    const { volume: _volume, fx: _fx, ...timing } = patch;
    void _volume;
    void _fx;
    draft.patch(id, timing);
  }
  draft.projectBpm = result.projectBpm;
  draft.played = result.structure;
  if (result.reprise) draft.lines.push(repriseNote(result.reprise));
}

/** In plain words: the beat's body plays again so the vocal keeps every section. */
function repriseNote(reprise: Reprise) {
  const { body, extra } = reprise;
  return `The vocal runs ${extra} bars longer than the beat, so the beat's main part (its bars ${body.from + 1}–${body.to}) plays again for ${extra} bars before its ending — no section of the vocal is left out`;
}

/**
 * Lays the vocal on the beat with the Match panel's choices. Only timing
 * changes — level and sound stay the engineer's business.
 */
function arrange(draft: Draft, options: Partial<MatchOptions>) {
  const pair = draft.session.pair!;
  // A vocal longer than the beat keeps every section: the beat plays on under it (see extendBeat).
  const reach = beatReach(draft);
  const { plan, notes } = planFromOptions(pair, { ...DEFAULT_OPTIONS, vocalPreset: "none", beatPreset: "none", ...options }, reach);
  const result = pairPlanPatches(pair, plan, [...draft.lanes.values()], reach);
  adoptTiming(draft, result);
  draft.lines.push(...notes, ...result.lines.filter((l) => !l.startsWith("Vocal level")));
  return `${plan.follow}|${JSON.stringify(plan.sections)}|${plan.shift_beats ?? 0}`;
}

/**
 * How far the beat can be made to run, in its own bars: as far as it's
 * asked to, when its body can be played again (arrange.ts repriseFor) —
 * undefined when it can't (tracks kept whole, a beat the person cut up
 * themselves, or too short a beat to have a body), so everything has to
 * fit before its own end. A beat the AI extended before can be again.
 */
function beatReach(draft: Draft): number | undefined {
  const { session } = draft;
  const pair = session.pair;
  if (!pair || session.options.keepWhole) return undefined;
  const beat = draft.lanes.get(pair.beatLaneId);
  if (!beat || (beat.clips?.length && !isReprise(beat.clips)) || !beatBody(pair.structure)) return undefined;
  return Infinity;
}

/**
 * The vocal in its own order, moved as a whole so its chorus lands right
 * on the beat's drop — or, when that would push its first sections off
 * the front of the beat, on the beat's next lift after it that keeps them
 * (see beatLifts). Never at the cost of the song: false when the chorus
 * can't be put on a lift without leaving out sections the plain
 * arrangement keeps. Returns the beat's bar the chorus landed on.
 */
function arrangeOnDrop(draft: Draft, drop: Drop, tempo?: TempoChoice): number | false {
  const pair = draft.session.pair!;
  const chorus = findChorus(pair);
  const reach = beatReach(draft);
  const layout = reach ? pair.full : pair.suggestion;
  const base = layout.placements;
  const at = base.find((p) => chorus.all.includes(p.section));
  if (!at) return false;
  const endBar = Math.max(pair.structure.endBar, reach ?? 0);
  const fits = (p: { section: number; bar: number }) => p.bar >= 0 && p.bar + sectionBars(pair.heard.sections[p.section]) <= endBar + 0.25;
  // The drop first, then the other lifts by how little the vocal has to move.
  const lifts = [drop.bar, ...beatLifts(pair.structure).filter((bar) => bar !== drop.bar).sort((x, y) => Math.abs(x - at.bar) - Math.abs(y - at.bar))];
  for (const bar of lifts) {
    const shift = bar - at.bar;
    const sections = base.map((p) => ({ ...p, bar: p.bar + shift })).filter(fits);
    if (sections.length < base.length) continue;
    try {
      const result = pairPlanPatches(pair, { follow: tempo ?? gentlestTempo(pair), sections }, [...draft.lanes.values()], reach);
      adoptTiming(draft, result);
    } catch {
      continue;
    }
    const what = bar === drop.bar ? (drop.kind === "drop" ? "drop" : "loudest part") : "lift";
    draft.lines.push(
      shift === 0
        ? `The chorus already lands on the beat's ${what} — every line locked to its bars`
        : `Vocal moved ${Math.abs(shift)} bars ${shift > 0 ? "later" : "earlier"} so its chorus lands on the beat's ${what} (bar ${bar + 1}) — every section kept`
    );
    return bar;
  }
  return false;
}

/** "I-I-I-I want…": a half-beat slice of the vocal at `at` (its entry by default), four times. */
function stutterAt(draft: Draft, at?: number) {
  const vocal = draft.lane(draft.session.vocal!.laneId);
  const clips = stutterLane(vocal, at ?? entryOf(vocal), draft.beat * 0.5, 4);
  if (!clips) return false;
  draft.patch(vocal.laneId, { clips });
  draft.lines.push(at === undefined ? "Stutter on the vocal's first word (⅛ note × 4) to announce it" : "Stutter on the first word of the chorus, right on the drop");
  return true;
}

/** The vocal's first bar, reversed, swelling up into its entry. */
function reverseSwell(draft: Draft) {
  const session = draft.session;
  if (!session.vocal) return false;
  const vocal = draft.lane(session.vocal.laneId);
  const entry = entryOf(vocal);
  const bar = draft.bar;
  if (entry < bar * 1.5) return false;
  const first = [...clipsOf(vocal)].sort((a, b) => clipStart(vocal, a) - clipStart(vocal, b))[0];
  const length = Math.min(bar * vocal.tempoRatio, first.to - first.from);
  const swell: LaneClip = { from: first.from, to: first.from + length, at: (entry - length / vocal.tempoRatio - vocal.offsetSeconds) * vocal.tempoRatio, reverse: true };
  draft.patch(vocal.laneId, { clips: [...clipsOf(vocal), swell].sort((a, b) => a.at - b.at) });
  draft.lines.push("The vocal's first bar reversed, swelling into its first line");
  return true;
}

/** Filter closed over the intro, opening as the vocal comes in; closing again over the last bars. */
function filterBuild(draft: Draft) {
  const bar = draft.bar;
  const vocal = draft.session.vocal && draft.lane(draft.session.vocal.laneId);
  const backing = [...draft.lanes.values()].filter((l) => isBacking(l.kind));
  if (!backing.length) return false;
  const songEnd = Math.max(...[...draft.lanes.values()].map(endOf));
  const entry = vocal ? entryOf(vocal) : Math.min(8 * bar, songEnd / 3);
  if (entry < 2 * bar) return false;
  const rise = Math.max(0, entry - 4 * bar);
  for (const lane of backing) {
    const points = [
      { t: rise, v: 0.32 },
      { t: entry, v: 1 },
      ...(songEnd - entry > 12 * bar
        ? [
            { t: songEnd - 4 * bar, v: 1 },
            { t: songEnd, v: 0.3 },
          ]
        : []),
    ];
    draft.patch(lane.laneId, { automation: { ...lane.automation, filter: points } });
  }
  draft.lines.push(
    `The beat starts muffled and opens up over the 4 bars before the vocal (bar ${Math.round(entry / bar) + 1})`,
    "…and closes again over the last 4 bars, for a DJ-style ending"
  );
  return true;
}

/**
 * A build-up into the moment `at`: the beat's filter opens over the 4 bars
 * before it, and the beat cuts out just before it lands — the drums for a
 * bar when they're a lane of their own (the beat's Demucs parts), else the
 * whole beat for its last beat.
 */
function buildUpTo(draft: Draft, at: number) {
  const bar = draft.bar;
  if (at < 4 * bar) return false;
  const backing = [...draft.lanes.values()].filter((l) => isBacking(l.kind));
  if (!backing.length) return false;
  const drums = backing.filter((l) => l.kind === "drums");
  const cutFrom = drums.length ? at - bar : at - draft.beat;
  const dip = drums.length ? 0 : 0.15;
  for (const lane of backing) {
    const cut = drums.length ? lane.kind === "drums" : true;
    const filter = [
      { t: at - 4 * bar, v: 0.3 },
      { t: at - 0.02, v: 0.85 },
      { t: at, v: 1 },
    ];
    const volume = cut
      ? [
          { t: 0, v: 1 },
          { t: cutFrom - 0.03, v: 1 },
          { t: cutFrom, v: dip },
          { t: at - 0.02, v: dip },
          { t: at, v: 1 },
        ]
      : lane.automation.volume;
    draft.patch(lane.laneId, { automation: { ...lane.automation, filter, ...(volume ? { volume } : {}) } });
  }
  draft.lines.push(
    `Build-up: the beat opens up over the 4 bars before bar ${Math.round(at / bar) + 1}`,
    drums.length ? "The drums drop out for the last bar, then slam back in" : "The beat cuts out for one beat, then everything hits at once"
  );
  return true;
}

/**
 * Makes the beat last as long as the vocal where it is now: its body
 * played again (see arrange.ts repriseFor), instead of the song stopping
 * when the beat does. A beat with no clear body loops its last 4 bars.
 * False when the beat is long enough, or already cut.
 */
function extendBeat(draft: Draft, structure: BeatStructure) {
  const session = draft.session;
  if (!session.beat || !session.vocal) return false;
  const beat = draft.lane(session.beat.laneId);
  const vocal = draft.lane(session.vocal.laneId);
  if (beat.clips?.length) return false;
  const bar = draft.bar;
  const target = endOf(vocal) + 2 * bar;
  const needed = (target - beat.offsetSeconds) * beat.tempoRatio;
  if (needed <= beat.originalDuration + 0.5) return false;
  // The first bar of the beat by which it has to still be playing.
  const untilBar = Math.ceil((structure.grid.position(needed) - structure.downbeat) / 4);
  const reprise = repriseFor(structure, untilBar);
  if (reprise) {
    draft.patch(beat.laneId, { clips: repriseClips(structure, reprise, beat.originalDuration) });
    draft.lines.push(repriseNote(reprise));
    return true;
  }
  const loopBars = structure.endBar >= 16 ? 8 : 4;
  if (structure.endBar <= loopBars) return false;
  const loopFrom = structure.grid.time(structure.downbeat + 4 * (structure.endBar - loopBars));
  const loopTo = structure.grid.time(structure.downbeat + 4 * structure.endBar);
  if (!(loopFrom > 0 && loopTo > loopFrom && loopTo <= beat.originalDuration)) return false;
  const clips: LaneClip[] = [{ from: 0, to: loopTo, at: 0 }];
  const tail = beat.originalDuration - loopTo;
  let at = loopTo;
  let repeats = 0;
  while (at + tail < needed && repeats < 24) {
    clips.push({ from: loopFrom, to: loopTo, at });
    at += loopTo - loopFrom;
    repeats++;
  }
  if (tail > 0.05) clips.push({ from: loopTo, to: beat.originalDuration, at });
  draft.patch(beat.laneId, { clips });
  draft.lines.push(`The beat's last ${loopBars} bars looped ${repeats}× so it lasts as long as the vocal`);
  return true;
}

/** The keys the vocal and beat sound in now. */
export function keysNow(pair: PairContext, vocal: StudioLane, beat: StudioLane) {
  return {
    vocalKey: effectiveKey(vocal) ?? transposeKey(pair.vocalAnalysis.key, vocal.pitchSemitones),
    // Drums carry no key: the one heard in the line playing with them stands in (see preparePair).
    beatKey: (beat.kind === "drums" ? null : effectiveKey(beat)) ?? transposeKey(pair.beatAnalysis.key, beat.pitchSemitones),
  };
}

/**
 * How the vocal's sung notes sit on the beat's chords in the draft as it
 * is now (harmony.ts) — null for rap, speech or too little singing, where
 * only the key labels can be gone by.
 */
export function harmonyOf(session: Session, lanes: { vocal: StudioLane; beat: StudioLane }): HarmonyScan | null {
  const { pair } = session;
  if (!pair || lanes.vocal.laneId !== pair.vocalLaneId || lanes.beat.laneId !== pair.beatLaneId) return null;
  return scanHarmony({ analysis: pair.vocalAnalysis, lane: lanes.vocal }, { analysis: pair.beatAnalysis, lane: lanes.beat });
}

/**
 * Where in the mix as it is now (`lanes`, an idea being tried included)
 * the vocal sounds most out of tune with the beat — clearly worse than the
 * rest, and better with a shift there — on whole bars of the beat. Null
 * when no stretch stands out.
 */
export function keyStretch(session: Session, lanes: StudioLane[]): (HarmonyStretch & { laneId: string }) | null {
  const vocal = session.vocal && lanes.find((l) => l.laneId === session.vocal!.laneId);
  const beat = session.beat && lanes.find((l) => l.laneId === session.beat!.laneId);
  if (!vocal || !beat) return null;
  const scan = harmonyOf(session, { vocal, beat });
  const stretch = scan && worstStretch(scan);
  if (!stretch) return null;
  const bar = beatLength(session.projectBpm) * 4;
  const start = Math.max(0, Math.floor(stretch.start / bar + 1e-6) * bar);
  const end = Math.max(start + bar, Math.ceil(stretch.end / bar - 1e-6) * bar);
  return { ...stretch, start, end, laneId: vocal.laneId };
}

/** A part of the song worth working on by itself, found from what was heard. */
export type SectionPick = {
  id: string;
  /** What it is, in a word or two ("The drop", "Chorus"). */
  name: string;
  kind: "part" | "drop" | "vocal" | "intro" | "ending" | "tune";
  start: number;
  end: number;
};

/**
 * Parts of the song to point the AI at, found rather than drawn: the parts
 * the vocal's clips are labelled with (an AI arrangement names its
 * choruses and verses), the beat's drop, where the vocal comes in, the
 * intro before it, the ending, and the stretch where the vocal rubs. In
 * timeline seconds, at most `duration`.
 */
export function suggestedSections(session: Session, lanes: StudioLane[], duration: number): SectionPick[] {
  const bar = beatLength(session.projectBpm) * 4;
  const picks: SectionPick[] = [];
  const add = (id: string, name: string, kind: SectionPick["kind"], start: number, end: number) => {
    const s = Math.max(0, start);
    const e = Math.min(duration, end);
    if (e - s < bar * 0.9 || picks.some((p) => Math.abs(p.start - s) < 0.5 && Math.abs(p.end - e) < 0.5)) return;
    picks.push({ id, name, kind, start: s, end: e });
  };
  const vocal = session.vocal ? lanes.find((l) => l.laneId === session.vocal!.laneId) : undefined;

  // The parts an arrangement labelled, in the order they play; a part that comes back is numbered.
  if (vocal?.clips?.length) {
    const runs: { name: string; start: number; end: number }[] = [];
    for (const clip of [...vocal.clips].sort((a, b) => a.at - b.at)) {
      const name = clip.label?.trim();
      if (!name || clip.muted) continue;
      const start = clipStart(vocal, clip);
      const end = clipEnd(vocal, clip);
      const last = runs[runs.length - 1];
      if (last && last.name === name && start - last.end < bar * 1.5) last.end = Math.max(last.end, end);
      else runs.push({ name, start, end });
    }
    const seen = new Map<string, number>();
    for (const run of runs.slice(0, 12)) {
      const n = (seen.get(run.name) ?? 0) + 1;
      seen.set(run.name, n);
      add(`part:${run.name}:${n}`, n > 1 && !/\d/.test(run.name) ? `${run.name} ${n}` : run.name, "part", run.start, run.end);
    }
  }

  const { pair, drop } = session;
  const beat = pair && (lanes.find((l) => l.laneId === pair.beatLaneId) ?? (session.beat && lanes.find((l) => l.laneId === session.beat!.laneId)));
  if (pair && drop && beat) {
    const at = beat.offsetSeconds + pair.structure.grid.time(pair.structure.downbeat + 4 * drop.bar) / beat.tempoRatio;
    add("drop", drop.kind === "drop" ? "The drop" : "Biggest part", "drop", at, at + 8 * bar);
  }
  if (vocal) {
    const entry = entryOf(vocal);
    if (entry >= 2 * bar) add("intro", "Intro", "intro", 0, entry);
    add("vocal-in", "Vocal comes in", "vocal", entry, entry + 8 * bar);
  }
  const tune = keyStretch(session, lanes);
  if (tune) add("tune", "Out of tune", "tune", tune.start, tune.end);
  if (duration > 16 * bar) add("ending", "Ending", "ending", Math.floor((duration - 8 * bar) / bar) * bar, duration);
  return picks;
}

/**
 * Re-keys the vocal by the stretch's shift — meant to be heard only in
 * that stretch (tried with the AI working on just that section, see
 * aiScope.ts), so the rest of the song stays as sung.
 */
export function stretchKeyIdea(session: Session, stretch: HarmonyStretch & { laneId: string }, lanes: StudioLane[]): Idea | null {
  const vocal = lanes.find((l) => l.laneId === stretch.laneId);
  if (!vocal) return null;
  const pitch = vocal.pitchSemitones + stretch.shift;
  return {
    id: "key-part",
    role: "engineer",
    kind: "fix",
    icon: "music",
    title: `Key fixed in one part (${st(stretch.shift)})`,
    short: `${share(stretch.now.inChord)} → ${share(stretch.best.inChord)} in the chords there`,
    why: "The vocal sounds out of tune over the beat in this stretch only — the beat may change key there, or the line was sung in another. Moving just this part keeps the rest as sung.",
    lines: [`${laneName(vocal)}: pitch ${st(pitch)} in this part only`, `Measured there: ${share(stretch.now.inChord)} → ${share(stretch.best.inChord)} of the sung notes sit in the beat's chords`],
    patches: {},
    aspects: ["key"],
    vibes: [],
    stems: { [vocal.laneId]: vocal.stemId },
    listenAt: Math.max(0, stretch.start - 2),
    edits: [{ laneId: vocal.laneId, pitchSemitones: pitch }],
    scope: { range: { start: stretch.start, end: stretch.end, label: `Re-keyed ${clock(stretch.start)}–${clock(stretch.end)}` }, lanes: [vocal.laneId] },
  };
}

/** Below this share of held notes in the beat's chords, a pair the labels call fine is still worth moving. */
const CLEARLY_OFF = 0.4;
/** …and only for a big measured improvement. */
const BIG_GAIN = 0.1;

/**
 * The vocal shift (semitones; the beat moves the opposite way) that puts
 * the two in tune. The key labels propose (`labelShift`, null when they
 * call the keys fine); the vocal's notes over the beat's chords decide —
 * a label shift that measurably sounds worse is not made, a better one
 * nearby is taken, and a pair the labels misread is caught. Without a
 * melody to measure, the labels decide as before.
 */
function chooseShift(draft: Draft, labelShift: number | null): { shift: number; scan: HarmonyScan | null; overruled: boolean } {
  const { vocal, beat } = draft.session;
  const scan = vocal && beat ? harmonyOf(draft.session, { vocal: draft.lane(vocal.laneId), beat: draft.lane(beat.laneId) }) : null;
  if (!scan) return { shift: labelShift ?? 0, scan: null, overruled: false };
  if (labelShift !== null) {
    const pick = pickShift(scan, [labelShift]);
    return { shift: pick.shift, scan, overruled: pick.shift !== labelShift };
  }
  if (scan.now.inChord >= CLEARLY_OFF) return { shift: 0, scan, overruled: false };
  const advice = adviseShift(scan);
  return advice.best.fit - scan.now.fit >= BIG_GAIN ? { shift: advice.shift, scan, overruled: true } : { shift: 0, scan, overruled: false };
}

const share = (x: number) => `${Math.round(x * 100)}%`;

/** What the harmony measurement says about a shift, for the "what changes" list. */
function harmonyLine(scan: HarmonyScan, vocalShift: number) {
  const after = scan.byShift.get(((vocalShift + 6) % 12 + 12) % 12 - 6) ?? scan.now;
  return vocalShift
    ? `${share(scan.now.inChord)} → ${share(after.inChord)} of the sung notes now sit in the beat's chords`
    : `${share(scan.now.inChord)} of the sung notes already sit in the beat's chords`;
}

/** Shifts the beat (its parts follow it, see lockAllLanes) to the vocal's key when they clash. */
function fixBeatKey(draft: Draft) {
  const { pair, vocal, beat } = draft.session;
  if (!pair || !vocal || !beat) return null;
  const b = draft.lane(beat.laneId);
  const { vocalKey, beatKey } = keysNow(pair, draft.lane(vocal.laneId), b);
  const fit = keyFit(beatKey, vocalKey);
  const labels = fit === "far" || fit === "clash" ? bestKeyShift(beatKey, vocalKey).semitones : null;
  // Measured as the vocal's shift: moving the beat up is the vocal moving down.
  const choice = chooseShift(draft, labels === null ? null : -labels);
  const shift = -choice.shift;
  if (!shift) {
    if (labels && choice.scan) draft.lines.push(`Keys read as ${keyLabel(vocalKey)} and ${keyLabel(beatKey)}, but ${harmonyLine(choice.scan, 0)} — left as it is`);
    return null;
  }
  draft.patch(b.laneId, { pitchSemitones: b.pitchSemitones + shift });
  draft.lines.push(`Beat pitch ${st(b.pitchSemitones + shift)} → plays in ${keyLabel(transposeKey(beatKey, shift))}, the vocal's key (${keyLabel(vocalKey)})`);
  if (choice.scan) draft.lines.push(`Measured: ${harmonyLine(choice.scan, choice.shift)}`);
  return { shift };
}

// --- Every lane in sync ---------------------------------------------------------------------

/** The song a lane comes from, so a beat's own drums or a vocal's clean split follow it. */

/**
 * Every other lane brought into step with the vocal and beat the draft has
 * matched — all the layers of the mix, not just the pair:
 *
 *  - a lane from the same song as the beat (its drums, bass or melody) or
 *    the vocal (a clean split) goes wherever that one went: same speed,
 *    same change of pitch, same distance from it;
 *  - any other lane (a second beat, another vocal, a sample) is stretched
 *    to the project tempo (half or double time when that bends it less),
 *    started on the beat's nearest bar line, and shifted into key when it
 *    clashes with `keyTo` (the beat's key, or the vocal's when the beat
 *    was moved to it).
 *
 * Vocal layers follow their lead by themselves (Draft.followLeads).
 * Returns how many lanes it changed.
 */
function lockAllLanes(draft: Draft, keyTo: "beat" | "vocal" = "beat"): number {
  const { session } = draft;
  const before = (id: string) => session.lanes.find((l) => l.laneId === id);
  const lead = session.vocal ? draft.lanes.get(session.vocal.laneId) ?? null : null;
  const beat = session.beat ? draft.lanes.get(session.beat.laneId) ?? null : session.lanes.find((l) => isBacking(l.kind)) ?? null;
  const reference = beat ?? [...draft.lanes.values()].find((l) => l.bpm) ?? null;
  if (!reference) return 0;
  const target = draft.bpm;
  const oldBpm = session.projectBpm;
  const bar = draft.bar;
  // Where bar 1 of the beat is now.
  const barZero = session.pair && beat?.laneId === session.pair.beatLaneId ? beatBarTime(draft, 0) : reference.offsetSeconds;
  const keyRef = (() => {
    if (!session.pair || !lead || !beat) return beat ? effectiveKey(beat) : null;
    const { vocalKey, beatKey } = keysNow(session.pair, lead, beat);
    return keyTo === "vocal" ? vocalKey : beatKey;
  })();
  let changed = 0;
  for (const lane of [...draft.lanes.values()]) {
    if (lane.laneId === lead?.laneId || lane.laneId === beat?.laneId || leadOf(lane.laneId) || lane.laneId in draft.patches) continue;
    const was = before(lane.laneId);
    if (!was) continue;
    const anchor =
      beat && (lane.laneId.startsWith(`${beat.laneId}~`) || (isBacking(lane.kind) && sameSong(lane, beat)))
        ? beat
        : lead && sameSong(lane, lead)
          ? lead
          : null;
    if (anchor) {
      const anchorWas = before(anchor.laneId);
      if (!anchorWas || !(anchor.laneId in draft.patches)) continue;
      const p: LanePatch = {
        tempoRatio: (was.tempoRatio * anchor.tempoRatio) / anchorWas.tempoRatio,
        offsetSeconds: anchor.offsetSeconds + ((was.offsetSeconds - anchorWas.offsetSeconds) * anchorWas.tempoRatio) / anchor.tempoRatio,
        pitchSemitones: was.pitchSemitones + (anchor.pitchSemitones - anchorWas.pitchSemitones),
      };
      if (JSON.stringify(was.clips ?? null) === JSON.stringify(anchorWas.clips ?? null)) p.clips = anchor.clips?.map((c) => ({ ...c })) ?? null;
      draft.patch(lane.laneId, p);
      draft.lines.push(`“${laneName(lane)}” follows “${laneName(anchor)}” — same speed, key and timing`);
      changed++;
      continue;
    }
    const p: LanePatch = {};
    const words: string[] = [];
    if (lane.bpm) {
      const fit = tempoFit(target, lane.bpm);
      if (fit && Math.abs(Math.log(fit.stretch)) <= Math.log(1.35) && fit.stretch >= 0.5 && fit.stretch <= 2) {
        if (Math.abs(fit.stretch - lane.tempoRatio) > 0.0005) {
          p.tempoRatio = fit.stretch;
          words.push(`${(lane.bpm * fit.factor * lane.tempoRatio).toFixed(0)} → ${target.toFixed(0)} BPM${fit.factor === 1 ? "" : fit.factor === 0.5 ? " (half time)" : " (double time)"}`);
        }
      } else {
        draft.lines.push(`“${laneName(lane)}” is too far from ${target.toFixed(0)} BPM to stretch cleanly — left as it is`);
        continue;
      }
    }
    // Same spot in the song at the new tempo, then onto the nearest bar line.
    const moved = (lane.offsetSeconds * oldBpm) / target;
    const onBar = Math.max(0, barZero + Math.round((moved - barZero) / bar) * bar);
    if (Math.abs(onBar - lane.offsetSeconds) > 0.002) {
      p.offsetSeconds = onBar;
      words.push(`starts on bar ${Math.round((onBar - barZero) / bar) + 1}`);
    }
    const key = effectiveKey(lane);
    if (key && keyRef) {
      const fit = keyFit(key, keyRef);
      if (fit === "far" || fit === "clash") {
        const shift = bestKeyShift(key, keyRef).semitones;
        if (shift && Math.abs(lane.pitchSemitones + shift) <= 12) {
          p.pitchSemitones = lane.pitchSemitones + shift;
          words.push(`${st(shift)} into ${keyLabel(transposeKey(key, shift))}`);
        }
      }
    }
    if (!Object.keys(p).length) continue;
    draft.patch(lane.laneId, p);
    draft.lines.push(`“${laneName(lane)}”: ${words.join(", ")}`);
    changed++;
  }
  return changed;
}

/** Shifts the vocal to the beat's key when they clash. */
function fixKey(draft: Draft) {
  const { pair, vocal, beat } = draft.session;
  if (!pair || !vocal || !beat) return null;
  const v = draft.lane(vocal.laneId);
  const { vocalKey, beatKey } = keysNow(pair, v, draft.lane(beat.laneId));
  const fit = keyFit(vocalKey, beatKey);
  const labels = fit === "far" || fit === "clash" ? bestKeyShift(vocalKey, beatKey).semitones : null;
  const choice = chooseShift(draft, labels);
  const { shift } = choice;
  if (!shift) {
    if (labels && choice.scan) draft.lines.push(`Keys read as ${keyLabel(vocalKey)} and ${keyLabel(beatKey)}, but ${harmonyLine(choice.scan, 0)} — left as sung`);
    return null;
  }
  const pitch = v.pitchSemitones + shift;
  draft.patch(v.laneId, { pitchSemitones: pitch });
  draft.lines.push(`Vocal pitch ${st(pitch)} → sings in ${keyLabel(transposeKey(vocalKey, shift))}, ${choice.overruled ? "where its notes fit" : "which fits"} the beat's ${keyLabel(beatKey)}`);
  if (choice.scan) draft.lines.push(`Measured: ${harmonyLine(choice.scan, shift)}`);
  return { shift, vocalKey, beatKey, fit };
}

// --- Sound engineer: the mix ------------------------------------------------------------

/** How far above the beat a balanced vocal sits (about 1 dB). */
const VOCAL_LIFT = 1.12;

/** The most the backing is turned down to make room for a very quiet vocal (9 dB): any more and the mix all but vanishes. */
const MAX_BACKING_CUT = 10 ** (9 / 20);

/**
 * The backing lanes of one recording with `lane` (it included): a song's
 * beat and its own drums, bass and melody — split on upload or in the
 * Studio — which belong together and keep their balance with each other.
 */
export function recordingOf(lanes: StudioLane[], lane: StudioLane) {
  return lanes.filter((l) => isBacking(l.kind) && (l.laneId === lane.laneId || sameSong(l, lane)));
}

/**
 * How loud lanes play together at their volumes (their powers add): the
 * beat as it's heard, every one of its lines. 0 when none was heard.
 */
export function playedLoudness(session: Session, lanes: StudioLane[]) {
  return Math.sqrt(lanes.reduce((sum, l) => sum + ((session.analyses.get(l.laneId)?.loudness ?? 0) * (l.muted ? 0 : l.volume)) ** 2, 0));
}

/**
 * How loud a lane plays as the ear hears it (gated LUFS): its full-rate
 * measurement through its EQ and compressor, at `volume` (its fader by
 * default). Null when it wasn't measured, or is muted.
 */
export function heardLufs(session: Session, lane: StudioLane, volume = lane.volume): number | null {
  const tone = session.tones?.get(lane.stemId);
  if (!tone || lane.muted) return null;
  const filtered = tone.lufs + loudnessChange(tone.bands, bandGains(lane.fx));
  return filtered + (lane.fx.compress ? compressorGainDb(filtered) : 0) + 20 * Math.log10(Math.max(volume, 1e-3));
}

/** Lanes playing together, as the ear hears them (their powers add). Null unless every one was measured. */
function heardTogether(session: Session, lanes: StudioLane[], volume: (l: StudioLane) => number = (l) => l.volume) {
  const levels = lanes.filter((l) => !l.muted).map((l) => heardLufs(session, l, volume(l)));
  if (!levels.length || levels.some((v) => v === null)) return null;
  return 10 * Math.log10(levels.reduce<number>((total, v) => total + 10 ** ((v ?? -70) / 10), 0));
}

/**
 * The vocal against the beat (every line of its recording), dB as heard,
 * less where it should sit (VOCAL_OFFSET_DB, measured on real records):
 * 0 is right, negative buried. Null without full-rate measurements.
 */
export function heardBalance(session: Session, lanes: StudioLane[], vocal: StudioLane, beat: StudioLane): number | null {
  const v = heardLufs(session, vocal);
  const b = heardTogether(session, recordingOf(lanes, beat));
  return v === null || b === null ? null : v - b - VOCAL_OFFSET_DB;
}

/**
 * Loudness-matched levels: the beat staged to BACKING_LUFS when measured (else at 85%, for headroom) (its loudest line
 * there, a song's other lines in proportion — the beat's own balance is
 * never touched), other songs' backing level with it, vocals riding ~1 dB
 * above it all.
 */
function balancedLevels(session: Session): Map<string, number> {
  const levels = new Map<string, number>(session.lanes.map((l) => [l.laneId, l.volume]));
  const loud = (l: StudioLane) => session.analyses.get(l.laneId)?.loudness ?? 0;
  const heard = session.lanes.filter((l) => loud(l) > 0);
  const ref = (session.beat && loud(session.beat) > 0 ? session.beat : null) ?? heard.find((l) => isBacking(l.kind)) ?? heard[0];
  if (!ref) return levels;
  // The backing, recording by recording: a song's own lines move together.
  const groups: StudioLane[][] = [];
  for (const lane of heard.filter((l) => isBacking(l.kind))) {
    const group = groups.find((g) => g.some((l) => sameSong(l, lane)));
    if (group) group.push(lane);
    else groups.push([lane]);
  }
  const refGroup = groups.find((g) => g.includes(ref)) ?? [ref];
  const power = (group: StudioLane[], volume: (l: StudioLane) => number) => Math.sqrt(group.reduce((sum, l) => sum + (loud(l) * volume(l)) ** 2, 0));
  // Measured at full rate: staged to the engineer's level (the master takes it to its loudness from there),
  // never past the faders; else its loudest line at 85% for headroom.
  const staged = isBacking(ref.kind) ? heardTogether(session, refGroup) : null;
  const refScale =
    staged !== null
      ? Math.min(10 ** ((BACKING_LUFS - staged) / 20), 1.5 / Math.max(1e-3, ...refGroup.map((l) => l.volume)))
      : 0.85 / Math.max(1e-3, ...refGroup.map((l) => l.volume));
  for (const l of refGroup) levels.set(l.laneId, l.volume * refScale);
  /** How loud the beat plays at those levels: what everything else is matched to. */
  const target = power(refGroup, (l) => l.volume * refScale);
  for (const group of groups) {
    if (group === refGroup) continue;
    const own = power(group, (l) => l.volume);
    if (!(own > 0)) continue;
    // Another song's full beat sits level with the beat; just its drums, bass or melody a little under.
    const k = ((group.some((l) => l.kind === "beat") ? 1 : 0.8) * target) / own;
    for (const l of group) levels.set(l.laneId, l.volume * k);
  }
  const lift = isBacking(ref.kind) ? VOCAL_LIFT : 1;
  // Measured at full rate: the vocal where records put it, as the ear hears it (through its EQ and compressor).
  const heardBeat = isBacking(ref.kind) ? heardTogether(session, refGroup, (l) => levels.get(l.laneId)!) : null;
  for (const lane of heard) {
    if (lane.kind !== "vocals" || lane === ref) continue;
    const atUnity = heardBeat !== null ? heardLufs(session, lane, 1) : null;
    levels.set(lane.laneId, atUnity !== null ? 10 ** ((heardBeat! + VOCAL_OFFSET_DB - atUnity) / 20) : (lift * target) / loud(lane));
  }
  // A very quiet vocal can't go past 150%: the backing comes down with it to keep the balance — but only so far.
  const loudestVocal = Math.max(0, ...heard.filter((l) => l.kind === "vocals").map((l) => levels.get(l.laneId)!));
  const cut = loudestVocal > 1.5 ? Math.min(loudestVocal / 1.5, MAX_BACKING_CUT) : 1;
  for (const lane of heard) levels.set(lane.laneId, Math.round(Math.min(1.5, Math.max(0.05, levels.get(lane.laneId)! / cut)) * 100) / 100);
  return levels;
}

/** An effect rack in words, for the "what changes" list. */
export function describeFx(fx: LaneFx) {
  const parts: string[] = [];
  if (fx.highpass > 25) parts.push(`high-pass ${Math.round(fx.highpass)} Hz`);
  if (fx.lowpass < 19000) parts.push(`low-pass ${(fx.lowpass / 1000).toFixed(1)} kHz`);
  if (fx.compress) parts.push("compressor");
  for (const [k, label] of [
    ["eqLow", "lows"],
    ["eqLowMid", "low mids"],
    ["eqMid", "mids"],
    ["eqHigh", "highs"],
  ] as const) {
    if (fx[k]) parts.push(`${label} ${fx[k] > 0 ? "+" : ""}${fx[k]} dB`);
  }
  if (fx.drive) parts.push(`drive ${Math.round(fx.drive * 100)}%`);
  if (fx.width) parts.push(`wide ${Math.round(fx.width * 100)}%`);
  if (fx.reverb) parts.push(`reverb ${Math.round(fx.reverb * 100)}% (${fx.reverbSize}s)`);
  if (fx.delay) parts.push(`${fx.delayDivision} delay ${Math.round(fx.delay * 100)}%`);
  if (fx.duck) parts.push(`ducks ${Math.round(fx.duck * 100)}% under the vocal`);
  if (Math.abs(fx.pan) > 0.01) parts.push(`pan ${fx.pan < 0 ? "L" : "R"}${Math.round(Math.abs(fx.pan) * 100)}`);
  if (fx.fadeIn) parts.push(`fade in ${fx.fadeIn}s`);
  if (fx.fadeOut) parts.push(`fade out ${fx.fadeOut}s`);
  return parts.length ? parts.join(", ") : "flat";
}

type MixId = "balanced" | "upfront" | "wide" | "lofi" | "punch" | "echo";

type MixRecipe = {
  id: MixId;
  icon: IconName;
  title: string;
  short: string;
  why: string;
  vibes: Vibe[];
  vocalDb: number;
  vocal: Partial<LaneFx>;
  backing: Partial<LaneFx>;
};

const MIXES: MixRecipe[] = [
  {
    id: "balanced",
    icon: "scale",
    title: "Clean & balanced",
    short: "Clear vocal, even volumes",
    why: "Separated vocals and beats come out at very different volumes, and the vocal is thin and dry. This evens the volumes, cleans the vocal's rumble, adds presence and a little room, and makes a pocket in the beat for the voice.",
    vibes: ["radio", "any"],
    vocalDb: 0,
    vocal: { highpass: 110, compress: true, eqMid: 1.5, eqHigh: 3, reverb: 0.14, reverbSize: 1.6 },
    backing: { eqMid: -2.5, duck: 0.2, fadeOut: 4 },
  },
  {
    id: "upfront",
    icon: "mic",
    title: "Vocal upfront",
    short: "Voice leads, beat pumps under it",
    why: "For rap and pop: the voice leads. The beat dips a little every time the vocal sings, so every word cuts through.",
    vibes: ["hard", "short"],
    vocalDb: 2.5,
    vocal: { highpass: 120, compress: true, eqMid: 2, eqHigh: 4, drive: 0.08, reverb: 0.1, delay: 0.16, delayDivision: "1/8", delayFeedback: 0.22 },
    backing: { duck: 0.45, eqMid: -3.5, fadeOut: 4 },
  },
  {
    id: "wide",
    icon: "orbit",
    title: "Big & spacious",
    short: "Wide vocal, long echoes",
    why: "For slower songs and big choruses: a wide doubled vocal, a long echo and a hall, over a beat with a little more weight and air.",
    vibes: ["chill", "club"],
    vocalDb: 0,
    vocal: { highpass: 110, compress: true, width: 0.55, reverb: 0.32, reverbSize: 3.2, delay: 0.2, delayDivision: "1/4.", delayFeedback: 0.4, eqHigh: 2.5 },
    backing: { eqLow: 1.5, eqMid: -1.5, eqHigh: 1.5, duck: 0.15, fadeOut: 6 },
  },
  {
    id: "lofi",
    icon: "cassette-tape",
    title: "Lo-fi tape",
    short: "Warm, dusty, old-record feel",
    why: "Rolls off the top and bottom and adds warmth to both, so two recordings from different eras sound like one dusty record.",
    vibes: ["lofi", "chill"],
    vocalDb: -1,
    vocal: { highpass: 220, lowpass: 7000, drive: 0.25, compress: true, reverb: 0.22, reverbSize: 2.4 },
    backing: { highpass: 50, lowpass: 6000, drive: 0.4, eqLow: 2, fadeIn: 2, fadeOut: 5 },
  },
  {
    id: "punch",
    icon: "hammer",
    title: "Punchy & loud",
    short: "Hard-hitting beat, bright vocal",
    why: "For club and trap: tight low end and more snap on the beat, a bright, slightly driven vocal with almost no reverb, so it all hits hard.",
    vibes: ["club", "hard"],
    vocalDb: 1,
    vocal: { highpass: 120, compress: true, eqHigh: 3, drive: 0.12, reverb: 0.08 },
    backing: { highpass: 28, eqLow: 3, eqMid: -1.5, eqHigh: 1.5, drive: 0.15, duck: 0.25 },
  },
  {
    id: "echo",
    icon: "repeat",
    title: "Echo-out ending",
    short: "Last word trails into space",
    why: "A long echo on the vocal and slow fades at both ends, so the song floats out instead of stopping dead.",
    vibes: ["chill", "radio"],
    vocalDb: 0,
    vocal: { highpass: 110, compress: true, delay: 0.3, delayDivision: "1/4.", delayFeedback: 0.5, reverb: 0.2, reverbSize: 2.6, fadeOut: 6 },
    backing: { fadeIn: 1.5, fadeOut: 8 },
  },
];

const mix = (id: MixId) => MIXES.find((m) => m.id === id)!;

/** Reverb lengths that ring out on the beat, in beats. */
const DECAY_BEATS = [1, 1.5, 2, 3, 4, 6, 8];

/**
 * A reverb's length moved to the nearest that rings out on a beat at
 * `bpm` (so its tail breathes with the song instead of smearing across
 * the next hit), staying within a third of what was asked for.
 */
export function musicalDecay(seconds: number, bpm: number) {
  const beat = beatLength(bpm);
  let best = seconds;
  let off = Infinity;
  for (const beats of DECAY_BEATS) {
    const length = beats * beat;
    const d = Math.abs(Math.log(length / seconds));
    if (d < off && d <= Math.log(1.34)) {
      off = d;
      best = length;
    }
  }
  return Math.round(Math.min(6, Math.max(0.5, best)) * 100) / 100;
}

/** Share of the stem's span (from where it comes in) that's actually sounding. */
function activeShare(analysis: StemAnalysis | undefined) {
  const energy = analysis?.energy;
  if (!energy?.length) return 0.5;
  const from = Math.min(energy.length - 1, Math.floor(analysis!.entry * analysis!.onsetRate));
  const span = energy.subarray(from);
  const sorted = Float32Array.from(span).sort();
  const loud = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
  if (!(loud > 0)) return 0.5;
  let on = 0;
  for (const e of span) if (e > loud * 0.08) on++;
  return on / span.length;
}

/** The pitch of a vocal's lowest sung notes (its 5th percentile), Hz — null when its melody wasn't followed. */
function lowestNoteHz(analysis: StemAnalysis | undefined): number | null {
  const midi = analysis?.melody?.midi;
  if (!midi) return null;
  const sung = Float32Array.from(midi.filter((m) => m > 0)).sort();
  if (sung.length <= 50) return null;
  return 440 * 2 ** ((sung[Math.floor(sung.length * 0.05)] - 69) / 12);
}

/**
 * A mix worked out from what was heard rather than a preset: the vocal's
 * high-pass just under its lowest notes (a deep voice keeps its body, a
 * high one loses the rumble), echo and reverb timed to the tempo, and the
 * beat making room in proportion to how much of the song the vocal fills
 * (a rap that never stops would make a beat that dips every time pump).
 */
function fittedRecipe(session: Session): MixRecipe {
  const bpm = session.projectBpm;
  const vocal = session.vocal ? session.analyses.get(session.vocal.laneId) : undefined;
  const beat = session.beat ? session.analyses.get(session.beat.laneId) : undefined;
  const lowest = lowestNoteHz(vocal);
  const highpass = lowest ? Math.round(Math.min(170, Math.max(70, 0.6 * lowest))) : 110;
  const density = activeShare(vocal);
  const duck = density > 0.6 ? 0.15 : density < 0.3 ? 0.32 : 0.22;
  const quietVocal = !!vocal && !!beat && beat.loudness > 0 && vocal.loudness / beat.loudness < 0.5;
  const delayDivision = bpm >= 130 ? "1/4" : bpm >= 95 ? "1/8." : "1/8";
  return {
    id: "balanced",
    icon: "target",
    title: "Fitted to this song",
    short: "Worked out from this vocal and beat",
    why: `Set from what was heard, not a preset: the vocal's low cut at ${highpass} Hz (just under its lowest notes), a ${delayDivision} echo and a reverb that rings out on the beat at ${Math.round(bpm)} BPM, and the beat dipping ${Math.round(duck * 100)}% under the voice — ${density > 0.6 ? "gently, since the vocal hardly stops" : density < 0.3 ? "more, since the vocal comes and goes" : "a little"}.`,
    vibes: ["any", "radio"],
    vocalDb: 0.5,
    vocal: {
      highpass,
      compress: true,
      eqMid: 1,
      eqHigh: 2.5,
      reverb: density > 0.6 ? 0.11 : 0.16,
      reverbSize: musicalDecay(2 * beatLength(bpm), bpm),
      delay: density > 0.6 ? 0.1 : 0.14,
      delayDivision,
      delayFeedback: 0.28,
    },
    backing: { eqMid: quietVocal ? -3.5 : -2, duck, fadeOut: 4 },
  };
}

function applyMix(draft: Draft, levels: Map<string, number>, recipe: Pick<MixRecipe, "vocalDb" | "vocal" | "backing">) {
  const engineered = draft.session.options.proMix !== false && !!draft.session.tones?.size;
  // Vocals by the lane they came from: a part of a vocal the AI worked on in
  // one section (see aiScope.ts) is still that vocal, and sits where it does.
  const singers: string[] = [];
  for (const lane of draft.lanes.values()) {
    // A layer keeps its own sound and follows its lead's level (see Draft.followLeads).
    if (leadOf(lane.laneId)) continue;
    const vocal = lane.kind === "vocals";
    const fx: LaneFx = { ...DEFAULT_FX, ...(vocal ? recipe.vocal : recipe.backing) };
    if (fx.reverb > 0) fx.reverbSize = musicalDecay(fx.reverbSize, draft.bpm);
    const singer = originOf(lane.laneId);
    if (vocal && !singers.includes(singer)) singers.push(singer);
    const vocalIndex = singers.indexOf(singer);
    // A second or third vocal (a harmony, a double) sits either side of the lead.
    if (vocal && vocalIndex > 0) fx.pan = vocalIndex % 2 ? 0.25 : -0.25;
    // Nothing to duck under without a vocal.
    if (!vocal && !draft.session.vocal) fx.duck = 0;
    const base = levels.get(lane.laneId) ?? lane.volume;
    const volume = Math.round(Math.min(1.5, base * 10 ** ((vocal ? recipe.vocalDb : 0) / 20)) * 100) / 100;
    draft.patch(lane.laneId, { volume, fx });
  }
  // The style's colour kept, the engineer's corrections on top (low end, mud, masking, levels).
  const plan = engineered ? engineer(draft, "on-style", recipe.vocalDb) : null;
  for (const lane of draft.lanes.values()) {
    if (leadOf(lane.laneId) || !(lane.laneId in draft.patches)) continue;
    draft.lines.push(`${lane.trackTitle}: volume ${Math.round(lane.volume * 100)}% · ${describeFx(lane.fx)}`);
  }
  if (plan) draft.lines.push(...plan.lines.map((l) => `Engineer: ${l}`));
}

/** The lanes as the engineer reads them, a recording's lines sharing a song. */
export function engineerLanes(session: Session, lanes: StudioLane[]): EngineerLane[] {
  const songOf = (lane: StudioLane) => (lanes.find((l) => l.laneId === lane.laneId || (isBacking(l.kind) && isBacking(lane.kind) && sameSong(l, lane))) ?? lane).laneId;
  return lanes.map((lane) => {
    const analysis = session.analyses.get(originOf(lane.laneId)) ?? session.analyses.get(lane.laneId);
    return {
      laneId: lane.laneId,
      kind: lane.kind,
      title: laneName(lane),
      volume: lane.volume,
      muted: lane.muted,
      fx: lane.fx,
      tone: session.tones?.get(lane.stemId),
      song: songOf(lane),
      layer: !!leadOf(lane.laneId),
      lowestNoteHz: lane.kind === "vocals" ? (lowestNoteHz(analysis) ?? undefined) : undefined,
      spans: heardSpans(lane),
      density: lane.kind === "vocals" ? activeShare(analysis) : undefined,
    };
  });
}

/** The engineer's plan for `lanes` (the session's, or the mix as it is now). Null without measurements. */
export function engineerPlan(session: Session, lanes: StudioLane[] = session.lanes, mode: "full" | "on-style" = "full", vocalLiftDb = 0): EngineerPlan | null {
  if (!session.tones?.size) return null;
  return engineerMix({
    lanes: engineerLanes(session, lanes),
    bpm: session.projectBpm,
    leadId: session.vocal?.laneId ?? null,
    beatId: session.beat?.laneId ?? null,
    mode,
    vocalLiftDb,
  });
}

/** The engineer's decisions put on the draft's lanes. */
function engineer(draft: Draft, mode: "full" | "on-style", vocalLiftDb = 0): EngineerPlan | null {
  const plan = engineerMix({
    lanes: engineerLanes(draft.session, [...draft.lanes.values()]),
    bpm: draft.bpm,
    leadId: draft.session.vocal?.laneId ?? null,
    beatId: draft.session.beat?.laneId ?? null,
    mode,
    vocalLiftDb,
  });
  if (!plan.lanes.length) return null;
  for (const decision of plan.lanes) draft.patch(decision.laneId, { volume: decision.volume, fx: decision.fx });
  return plan;
}

export const PRO_MIX_ID = "sound-pro";

/**
 * The engineer's whole mix as one switch: every line measured, the low
 * end given to one bass line, the mud and the masking cleared, levels by
 * role, the vocal's space timed to the tempo. Stacks on anything that
 * places the vocal (Make it sound good, a style), working on top of it.
 */
function proMixIdea(session: Session): Idea | null {
  if (!session.tones?.size) return null;
  const draft = new Draft(session);
  const plan = engineer(draft, "full");
  if (!plan || draft.empty) return null;
  for (const d of plan.lanes) {
    const lane = draft.lane(d.laneId);
    draft.lines.push(`${lane.trackTitle}: volume ${Math.round(d.volume * 100)}% · ${d.reasons.length ? d.reasons.join("; ") : describeFx(d.fx)}`);
  }
  draft.lines.unshift(...plan.lines);
  const covered = plan.masking.find((m) => m.band === 5);
  const why = [
    plan.lowOwner ? "one bass line owns the low end" : null,
    plan.mud.before > plan.mud.limit ? `the low-mid pile-up cut from ${plan.mud.before.toFixed(1)} to ${plan.mud.after.toFixed(1)} dB of the mix` : null,
    covered && covered.before < 1 ? `the vocal's presence ${covered.before.toFixed(1)} → ${covered.after.toFixed(1)} dB over the backing` : null,
  ].filter(Boolean);
  const idea = draft.idea({
    id: PRO_MIX_ID,
    role: "engineer",
    icon: "sliders-horizontal",
    title: "Pro mix",
    short: "Measured EQ, levels and space on every line",
    why: `Every line measured at full quality and mixed from what it measures, the way an engineer would: ${why.length ? why.join(", ") : "levels by role, each line in its own space"}. It works on top of whatever places the vocal.`,
    vibes: ["any", "radio", "club", "hard", "short", "chill", "lofi"],
    listenAt: session.vocal ? Math.max(0, entryOf(draft.lane(session.vocal.laneId))) : 0,
  });
  return { ...idea, engineer: plan };
}

/** Sets each lane's volume to `levels`, nothing else. False if none changed. */
function applyLevels(draft: Draft, levels: Map<string, number>) {
  let changed = false;
  for (const lane of draft.lanes.values()) {
    if (leadOf(lane.laneId)) continue;
    const volume = levels.get(lane.laneId);
    if (volume === undefined || Math.abs(volume - lane.volume) < 0.005) continue;
    draft.patch(lane.laneId, { volume });
    draft.lines.push(`${lane.trackTitle}: volume ${Math.round(lane.volume * 100)}% → ${Math.round(volume * 100)}%`);
    changed = true;
  }
  return changed;
}

// --- The ideas --------------------------------------------------------------------------

function vocalListen(draft: Draft) {
  const vocal = draft.session.vocal && draft.lane(draft.session.vocal.laneId);
  return vocal ? Math.max(0, entryOf(vocal) - draft.bar) : 0;
}

/** What the Mix check can fix, each on its own or together. */
export type FixId = "sync" | "key" | "length" | "balance";

export const ALL_FIXES: FixId[] = ["sync", "length", "key", "balance"];

const FIX_WORDS: Record<FixId, string> = {
  sync: "speeds matched, every line on the beat",
  length: "ending fixed",
  key: "key fixed",
  balance: "volumes evened",
};

/**
 * The fixes in `wants`, all worked out together in one go — so fixing the
 * ending never undoes the timing, and so on: timing first (the chorus on
 * the drop too, with `onDrop`), then the ending, the key and the mix.
 */
function fixMix(session: Session, wants: Set<FixId>, { onDrop = false }: { onDrop?: boolean } = {}) {
  const draft = new Draft(session);
  const { pair, drop } = session;
  const done: string[] = [];
  let dropAt: number | null = null;
  if (pair && wants.has("sync")) {
    let placed = false;
    const chosen = syncChoice(session);
    // An entry the person picked (bar 1, an 8-bar intro) wins over the chorus-on-the-drop placement.
    const landed = onDrop && chosen.entry === "auto" && drop?.kind === "drop" && findChorus(pair).confident ? arrangeOnDrop(draft, drop, syncTempo(session)) : false;
    if (landed !== false) {
      placed = true;
      dropAt = beatBarTime(draft, landed);
    }
    if (!placed) {
      try {
        arrange(draft, { tempo: syncTempo(session), structure: chosen.structure, entry: chosen.entry });
        placed = true;
      } catch {
        // Leave the timing as it is; the rest can still be fixed.
      }
    }
    if (placed) done.push(dropAt !== null ? "speeds matched, every line on the beat, chorus on the drop" : FIX_WORDS.sync);
  }
  // Every other lane (other beats, vocals, the beat's own parts) into the same tempo and grid.
  if (wants.has("sync") && lockAllLanes(draft, syncChoice(session).keyTo) > 0 && !done.some((d) => d.startsWith("speeds"))) done.push("every lane at one speed, on one grid");
  // Looping or trimming the beat means cutting it: not when tracks are kept whole.
  if (wants.has("length") && !session.options.keepWhole && ((pair && extendBeat(draft, pair.structure)) || tightenOutro(draft))) {
    done.push(FIX_WORDS.length);
  }
  if (wants.has("key") && syncKey(draft)) done.push(FIX_WORDS.key);
  // Volumes only: fixing the mix never puts effects on anything — those
  // are the person's choice (Sound, Fine-tune).
  if (wants.has("balance") && applyLevels(draft, balancedLevels(session))) done.push(FIX_WORDS.balance);
  return { draft, done, dropAt };
}

/** The fixes this mix has anything to do for. */
export function availableFixes(session: Session): Set<FixId> {
  return new Set(ALL_FIXES.filter((fix) => fixMix(session, new Set([fix])).done.length > 0));
}

/** The fixes an idea being tried already makes (Make it sound good makes them all). */
export function fixesOf(idea: Idea): FixId[] {
  if (idea.id === AUTO_ID) return ALL_FIXES;
  return idea.id.startsWith("fix:") ? (idea.id.slice(4).split("+") as FixId[]) : [];
}

/** The Mix check's fixes as one idea (null if none of them has anything to do). */
export function mixFix(session: Session, wants: FixId[]): Idea | null {
  const set = new Set(wants);
  const { draft, done } = fixMix(session, set);
  if (draft.empty || !done.length) return null;
  const ids = ALL_FIXES.filter((f) => set.has(f));
  return wholeIfAsked(session, draft.idea({
    id: `fix:${ids.join("+")}`,
    kind: "fix",
    role: "engineer",
    icon: "stethoscope",
    title: ids.length === 1 ? `Fix: ${FIX_WORDS[ids[0]]}` : `${ids.length} fixes`,
    short: done.join(" · "),
    why: "The Mix check's fixes, worked out together so none undoes another.",
    listenAt: vocalListen(draft),
  }));
}

const AUTO_ID = "auto-good";

/**
 * The one button: speeds matched and every line on the beat (the chorus
 * on the drop when there is one), the ending fixed, keys fixed and the
 * volumes evened — no effects added.
 */
function makeItGood(session: Session): Idea | null {
  const { draft, done, dropAt } = fixMix(session, new Set(ALL_FIXES), { onDrop: true });
  if (draft.empty) return null;
  return draft.idea({
    id: AUTO_ID,
    kind: "auto",
    role: "engineer",
    icon: "sparkles",
    title: "Make it sound good",
    short: done.join(" · "),
    why: "Fixes what usually makes a vocal over a different beat hard to listen to — different speeds, lines that miss the beat, clashing keys and uneven volumes — all at once.",
    listenAt: dropAt !== null ? Math.max(0, dropAt - 4 * draft.bar) : vocalListen(draft),
  });
}

/**
 * The session with the beat swapped for its own drums, bass and melody —
 * lanes already in the mix, or the library's parts lined up exactly where
 * the beat is (`change` says which). Null when there are none.
 */
function withParts(session: Session): { session: Session; change?: LaneChange } | null {
  if (session.lanes.some((l) => l.kind === "drums" || l.kind === "bass")) return { session };
  const beat = session.beat;
  if (!beat || beat.kind !== "beat" || !session.beatParts.length) return null;
  if (!session.lanes.some((l) => l.laneId === beat.laneId)) return null;
  const parts = session.beatParts.map((stem) =>
    normaliseLane({
      ...laneFromStem(stem, `${beat.laneId}~${stem.kind}`),
      bpm: beat.bpm,
      musicalKey: beat.musicalKey,
      pitchSemitones: beat.pitchSemitones,
      tempoRatio: beat.tempoRatio,
      offsetSeconds: beat.offsetSeconds,
      volume: beat.volume,
      fx: { ...beat.fx },
      clips: beat.clips?.map((c) => ({ ...c })) ?? null,
      automation: { ...beat.automation },
    })
  );
  const lanes = session.lanes.flatMap((l) => (l.laneId === beat.laneId ? parts : [l]));
  return {
    session: { ...session, lanes, beat: parts.find((p) => p.kind === "drums") ?? parts[0], signature: mixSignature(lanes) },
    change: { add: parts, remove: [beat.laneId] },
  };
}

export const PARTS_ID = "ask-parts";

/** The beat swapped for its own drums, bass and melody, nothing else changed — so one of them can be turned on its own. Null when it has none. */
export function partsIdea(session: Session): Idea | null {
  const parts = withParts(session);
  if (!parts?.change) return null;
  return {
    id: PARTS_ID,
    role: "engineer",
    kind: "idea",
    icon: "puzzle",
    title: "Beat in its parts",
    short: "Drums, bass and melody on lines of their own",
    why: "The beat's own drums, bass and melody from the library: together they sound the same, apart each can be changed on its own.",
    lines: ["The beat swapped for its drums, bass and melody — same sound, same place"],
    patches: {},
    aspects: ["layers"],
    vibes: [],
    stems: Object.fromEntries(session.lanes.map((l) => [l.laneId, l.stemId])),
    lanes: parts.change,
  };
}

type Remix = { id: string; icon: IconName; structure: Structure; title: string; short: string; why: (pair: PairContext) => string; vibes: Vibe[]; stutter?: boolean };

const REMIXES: Remix[] = [
  {
    id: "radio",
    icon: "radio",
    structure: "as-sung",
    title: "Original order",
    short: "The vocal as sung, on the beat",
    why: (pair) => `The vocal in its own order, coming in after the beat's ${pair.structure.introBars}-bar intro, with every line on the beat's bars. The safest, most natural fit.`,
    vibes: ["radio", "any"],
  },
  {
    id: "hook-first",
    icon: "anchor",
    structure: "chorus-first",
    title: "Chorus first",
    short: "Open on the hook",
    why: () => "Start with the chorus so it grabs you in the first seconds — how DJ edits and short clips start — with a stutter to announce it.",
    vibes: ["short", "club"],
    stutter: true,
  },
  {
    id: "short",
    icon: "timer",
    structure: "short",
    title: "Short version",
    short: "One verse, chorus twice",
    why: () => "One verse and the chorus twice: the length for Reels, TikTok and Shorts.",
    vibes: ["short"],
  },
  {
    id: "extended",
    icon: "refresh-cw",
    structure: "fill",
    title: "Extended",
    short: "Chorus keeps coming back",
    why: (pair) => `The whole vocal, then the chorus keeps coming back with breaks between, for all ${pair.structure.endBar} bars of the beat.`,
    vibes: ["club"],
  },
  {
    id: "chops",
    icon: "scissors",
    structure: "hook",
    title: "Chorus chops",
    short: "Only the hook, looped",
    why: () => "Only the chorus, looping with breaks for the beat to breathe — the bootleg style, great over a strong beat.",
    vibes: ["hard", "club"],
  },
];

function arrangementIdeas(session: Session): Idea[] {
  const pair = session.pair!;
  const tempo = syncTempo(session);
  const { entry } = syncChoice(session);
  const seen = new Set<string>();
  const ideas: Idea[] = [];
  for (const r of REMIXES) {
    const draft = new Draft(session);
    try {
      const signature = arrange(draft, { tempo, structure: r.structure, entry });
      if (seen.has(signature)) continue;
      seen.add(signature);
      if (r.stutter) stutterAt(draft);
      ideas.push(draft.idea({ id: `remixer-${r.id}`, role: "remixer", icon: r.icon, title: r.title, short: r.short, why: r.why(pair), vibes: r.vibes, listenAt: vocalListen(draft) }));
    } catch {
      // That shape doesn't work for this vocal; the others still might.
    }
  }

  // The other ways to agree on a tempo.
  const choices: { choice: TempoChoice; title: string; short: string }[] = [
    { choice: "beat", title: "Keep the beat's speed", short: "The vocal speeds up or slows down" },
    { choice: "vocal", title: "Keep the vocal's speed", short: "The beat follows the singer" },
    { choice: "middle", title: "Meet in the middle", short: "Both bend half as much" },
  ];
  for (const { choice, title, short } of choices) {
    if (choice === tempo) continue;
    const t = pair.tempos[choice];
    if (choice === "middle" && Math.abs(Math.log(t.beatRatio)) < 0.015) continue;
    const draft = new Draft(session);
    try {
      arrange(draft, { tempo: choice, structure: "as-sung" });
      ideas.push(
        draft.idea({
          id: `beatmaker-tempo-${choice}`,
          role: "beatmaker",
          icon: "timer",
          title: `${title} (${t.projectBpm.toFixed(0)} BPM)`,
          short,
          why: `Beat ${pct(t.beatRatio)}, vocal ${pct(t.vocalRatio)} speed — the pitch doesn't change. ${
            choice === "vocal" ? "Keeps the singer's natural flow; the beat bends instead." : choice === "middle" ? "Both bend half as much — often the least noticeable." : "The beat's feel stays untouched."
          }`,
          vibes: choice === "middle" ? ["chill"] : [],
          listenAt: vocalListen(draft),
        })
      );
    } catch {
      // Skip a tempo that can't be arranged.
    }
  }
  return ideas;
}

type FullRecipe = {
  id: string;
  icon: IconName;
  vibe: Vibe;
  title: string;
  short: string;
  why: string;
  structure: Structure;
  /** Put the chorus on the beat's drop (when it has a clear one) instead of `structure`. */
  onDrop?: boolean;
  tempo?: TempoChoice;
  mix: MixId;
  stutter?: boolean;
  filter?: boolean;
  buildUp?: boolean;
  swell?: boolean;
  extend?: boolean;
};

const FULL_REMIXES: FullRecipe[] = [
  {
    id: "radio",
    icon: "radio",
    vibe: "radio",
    title: "Radio",
    short: "Clean, natural, ready to share",
    why: "The vocal in its own order on the beat's bars, keys fixed, volumes evened and the beat looped if the vocal is longer — clean and ready to publish.",
    structure: "as-sung",
    mix: "balanced",
    extend: true,
  },
  {
    id: "club",
    icon: "disc-3",
    vibe: "club",
    title: "Club",
    short: "Build-up, chorus on the drop",
    why: "A build-up into the beat's drop with the chorus landing right on it, punchy low end, and the beat running as long as the vocal — made for a dancefloor.",
    structure: "fill",
    onDrop: true,
    mix: "punch",
    buildUp: true,
    extend: true,
  },
  {
    id: "short",
    icon: "smartphone",
    vibe: "short",
    title: "TikTok cut",
    short: "Under a minute, hook twice",
    why: "A stutter, one verse and the hook twice, with the vocal upfront and the beat pumping under it — the length for short videos.",
    structure: "short",
    mix: "upfront",
    stutter: true,
  },
  {
    id: "lofi",
    icon: "cassette-tape",
    vibe: "lofi",
    title: "Lo-fi",
    short: "Slower, warm, dusty",
    why: "Both meet half-way in speed, rolled off and warmed up like one old record, with a muffled intro that opens up.",
    structure: "as-sung",
    tempo: "middle",
    mix: "lofi",
    filter: true,
  },
  {
    id: "chill",
    icon: "moon",
    vibe: "chill",
    title: "Chill",
    short: "Spacious, floating, late-night",
    why: "Lines close together, a wide spacious vocal, a reversed swell into the first line and the beat lasting as long as the vocal.",
    structure: "tight",
    mix: "wide",
    swell: true,
    extend: true,
  },
  {
    id: "hard",
    icon: "flame",
    vibe: "hard",
    title: "Hard bootleg",
    short: "Chopped hook, heavy beat",
    why: "Only the hook, chopped and stuttered over the beat, the vocal driven and upfront with the beat pumping — the bootleg way.",
    structure: "hook",
    mix: "upfront",
    stutter: true,
  },
  {
    id: "festival",
    icon: "party-popper",
    vibe: "club",
    title: "Festival",
    short: "Huge build, huge drop",
    why: "A long build-up into the drop, the chorus landing on it with a stutter, a huge wide vocal, and the beat running as long as the vocal.",
    structure: "chorus-first",
    onDrop: true,
    mix: "wide",
    buildUp: true,
    stutter: true,
    extend: true,
  },
];

function fullRemixIdeas(session: Session): Idea[] {
  const { pair, drop } = session;
  if (!pair) return [];
  const levels = balancedLevels(session);
  const ideas: Idea[] = [];
  const whole = !!session.options.keepWhole;
  for (const recipe of FULL_REMIXES) {
    // Kept whole: the vocal in its own order, nothing chopped, repeated or looped — the rest of the style stays.
    const r: FullRecipe = whole
      ? { ...recipe, structure: recipe.structure === "tight" ? "tight" : "as-sung", stutter: false, swell: false, extend: false }
      : recipe;
    const draft = new Draft(session);
    const chosen = syncChoice(session);
    const tempo = syncTempo(session, r.tempo);
    const landed = r.onDrop && chosen.entry === "auto" && drop?.kind === "drop" ? arrangeOnDrop(draft, drop, tempo) : false;
    const onDrop = landed !== false;
    if (!onDrop) {
      try {
        arrange(draft, { tempo, structure: r.structure, entry: chosen.entry });
      } catch {
        continue;
      }
    }
    const dropAt = landed !== false ? beatBarTime(draft, landed) : null;
    if (r.stutter) stutterAt(draft, dropAt ?? undefined);
    if (r.swell) reverseSwell(draft);
    if (r.extend) extendBeat(draft, pair.structure);
    if (r.buildUp && dropAt !== null) buildUpTo(draft, dropAt);
    else if (r.filter || r.buildUp) filterBuild(draft);
    syncKey(draft);
    lockAllLanes(draft, chosen.keyTo);
    applyMix(draft, levels, mix(r.mix));
    ideas.push(
      draft.idea({
        id: `full-${r.id}`,
        kind: "full",
        role: "remixer",
        icon: r.icon,
        title: r.title,
        short: r.short,
        why: r.why,
        vibes: [r.vibe],
        listenAt: dropAt !== null ? Math.max(0, dropAt - 4 * draft.bar) : vocalListen(draft),
      })
    );
  }
  return ideas;
}

/**
 * Moments that make a remix: the chorus landing on the beat's drop, a
 * build-up into it, drops and breakdowns with the beat's own drums and
 * bass (when Demucs's parts are lanes), stutters and swells.
 */
function momentIdeas(session: Session): Idea[] {
  const ideas: Idea[] = [];
  const { pair, drop } = session;
  if (pair && drop) {
    const label = drop.kind === "drop" ? "drop" : "loudest part";
    const onDrop = new Draft(session);
    const landed = arrangeOnDrop(onDrop, drop);
    if (landed !== false) {
      const at = beatBarTime(onDrop, landed);
      ideas.push(
        onDrop.idea({
          id: "moment-chorus-drop",
          kind: "moment",
          role: "remixer",
          icon: "target",
          title: `Chorus on the ${label}`,
          short: "The hook lands as the beat hits",
          why:
            landed === drop.bar
              ? `The beat's biggest moment is at bar ${drop.bar + 1}. Moving the vocal so its chorus starts right there makes both hit at once — the moment a remix is remembered for.`
              : `The beat's biggest moment (bar ${drop.bar + 1}) comes before the vocal reaches its chorus, so the chorus goes on the beat's next lift, at bar ${landed + 1} — both hit at once, and no verse is cut to get there.`,
          vibes: ["club", "radio"],
          listenAt: Math.max(0, at - 2 * onDrop.bar),
        })
      );

      const big = new Draft(session);
      arrangeOnDrop(big, drop);
      const bigAt = beatBarTime(big, landed);
      buildUpTo(big, bigAt);
      stutterAt(big, bigAt);
      ideas.push(
        big.idea({
          id: "moment-big-drop",
          kind: "moment",
          role: "beatmaker",
          icon: "bomb",
          title: "The big drop",
          short: "Build-up, cut, chorus slams in",
          why: "A build-up rises for four bars, the beat cuts out, and the chorus slams in with a stutter right on the drop — the most exciting moment you can give a remix.",
          vibes: ["club", "hard"],
          listenAt: Math.max(0, bigAt - 5 * big.bar),
        })
      );
    }

    // With the beat's own drums, the build-up cuts just the drums.
    const withDrums = withParts(session);
    const build = new Draft(withDrums?.session ?? session);
    const at = beatBarTime(build, drop.bar);
    if (buildUpTo(build, at)) {
      ideas.push(
        build.idea({
          id: "moment-build",
          kind: "moment",
          role: "beatmaker",
          icon: "trending-up",
          title: `Build-up into the ${label}`,
          short: "Tension, then release",
          why: `Keeps everything where it is and adds tension before the beat's ${label} at bar ${drop.bar + 1}: the sound opens up, cuts out, then hits.`,
          vibes: ["club"],
          listenAt: Math.max(0, at - 5 * build.bar),
          lanes: withDrums?.change,
        })
      );
    }
  }

  const lead = session.vocal;
  if (lead) {
    const stutter = new Draft(session);
    if (stutterAt(stutter)) {
      ideas.push(stutter.idea({ id: "moment-stutter", kind: "moment", role: "remixer", icon: "repeat-1", title: "Stutter the first word", short: "“I-I-I-I want…”", why: "Repeats the first half-beat of the vocal four times as it comes in — a classic remix trick that announces the voice.", vibes: ["short", "hard"], listenAt: Math.max(0, entryOf(lead) - stutter.bar) }));
    }
    const swell = new Draft(session);
    if (reverseSwell(swell)) {
      ideas.push(swell.idea({ id: "moment-swell", kind: "moment", role: "remixer", icon: "waves", title: "Reverse swell", short: "A whoosh into the first line", why: "The vocal's first bar played backwards, rising into its first word — a sucked-in whoosh that sets up the entrance.", vibes: ["chill", "club"], listenAt: Math.max(0, entryOf(lead) - 2 * swell.bar) }));
    }
  }
  const filter = new Draft(session);
  if (filterBuild(filter)) {
    ideas.push(filter.idea({ id: "moment-filter", kind: "moment", role: "beatmaker", icon: "cloud-fog", title: "Muffled intro", short: "The beat opens up as the vocal lands", why: "The beat starts muffled, like from the next room, and opens up just as the vocal comes in.", vibes: ["club", "lofi"], listenAt: 0 }));
  }
  return [...ideas, ...partIdeas(session), ...dynamicsIdeas(session)];
}

/** A lane's audio switched off between `from` and `to` (seconds), and back on after. */
function gap(from: number, to: number, step = 0.03): AutoPoint[] {
  return [...(from > step ? [{ t: 0, v: 1 }, { t: from - step, v: 1 }] : []), { t: Math.max(0, from), v: 0 }, { t: to - step, v: 0 }, { t: to, v: 1 }];
}

/**
 * Arrangement moves made with volume and filter alone: the beat dropping
 * out under the first line, one beat handing over to another, the verses
 * held back so the chorus lifts.
 */
function dynamicsIdeas(session: Session): Idea[] {
  const ideas: Idea[] = [];
  const lead = session.vocal;
  const lanes = session.lanes;
  const backing = lanes.filter((l) => isBacking(l.kind));
  if (!lead || !backing.length) return ideas;
  const bar = beatLength(session.projectBpm) * 4;
  const entry = entryOf(lead);
  const end = endOf(lead);

  // Acapella: the beat drops out for the vocal's first two bars, then crashes in.
  {
    const draft = new Draft(session);
    for (const lane of backing) draft.patch(lane.laneId, { automation: { ...lane.automation, volume: gap(entry, entry + 2 * bar) } });
    draft.lines.push(`The beat stops for the first 2 bars of singing (from bar ${Math.round(entry / bar) + 1}), then comes back in`);
    ideas.push(draft.idea({ id: "moment-acapella", kind: "moment", role: "remixer", icon: "mic-vocal", title: "Acapella moment", short: "Voice alone, then the beat crashes in", why: "Letting the first line be heard on its own makes everyone listen — and the beat landing after it feels huge.", vibes: ["radio", "hard", "short"], listenAt: Math.max(0, entry - bar) }));
  }

  // Beat switch: two full beats at the same speed — the second takes over halfway.
  const beats = backing.filter((l) => l.kind === "beat" && l.bpm);
  if (beats.length >= 2) {
    const [a, b] = beats;
    const speed = (l: StudioLane) => l.bpm! * l.tempoRatio;
    if (Math.abs(Math.log(speed(a) / speed(b))) < 0.015 && end - entry > 16 * bar) {
      const at = entry + Math.max(8, Math.round((end - entry) / 2 / (8 * bar)) * 8) * bar;
      const draft = new Draft(session);
      draft.patch(a.laneId, { automation: { ...a.automation, volume: [{ t: 0, v: 1 }, { t: at - 0.03, v: 1 }, { t: at, v: 0 }] } });
      draft.patch(b.laneId, { automation: { ...b.automation, volume: [{ t: 0, v: 0 }, { t: at - 0.03, v: 0 }, { t: at, v: 1 }] } });
      draft.lines.push(`“${a.trackTitle}” until bar ${Math.round(at / bar) + 1}, then “${b.trackTitle}” takes over`);
      ideas.push(draft.idea({ id: "moment-beat-switch", kind: "moment", role: "beatmaker", icon: "shuffle", title: "Beat switch", short: "A new beat takes over halfway", why: "Halfway through, the second beat takes over under the same vocal — the switch-up that makes people replay a track.", vibes: ["hard", "club"], listenAt: Math.max(0, at - 2 * bar) }));
    }
  }

  // Verses held back, chorus opens up — from the clips' names.
  const chorus = clipsOf(lead)
    .filter((c) => c.label === "Chorus")
    .map((c) => [clipStart(lead, c), clipEnd(lead, c)] as const)
    .sort((x, y) => x[0] - y[0])
    .reduce<[number, number][]>((spans, [s, e]) => {
      const last = spans[spans.length - 1];
      if (last && s - last[1] < bar) last[1] = Math.max(last[1], e);
      else spans.push([s, e]);
      return spans;
    }, []);
  if (chorus.length && chorus.length < 8) {
    const draft = new Draft(session);
    const held = { volume: 0.8, filter: 0.7 };
    for (const lane of backing) {
      const volume: AutoPoint[] = [{ t: 0, v: held.volume }];
      const filter: AutoPoint[] = [{ t: 0, v: held.filter }];
      for (const [s, e] of chorus) {
        volume.push({ t: Math.max(0, s - 0.05), v: held.volume }, { t: s, v: 1 }, { t: e, v: 1 }, { t: e + 0.05, v: held.volume });
        filter.push({ t: Math.max(0, s - bar), v: held.filter }, { t: s, v: 1 }, { t: e, v: 1 }, { t: e + 0.05, v: held.filter });
      }
      draft.patch(lane.laneId, { automation: { ...lane.automation, volume, filter } });
    }
    draft.lines.push(`The beat sits back a little in the verses and opens up fully on ${chorus.length === 1 ? "the chorus" : `all ${chorus.length} choruses`}`);
    ideas.push(draft.idea({ id: "moment-dynamics", kind: "moment", role: "engineer", icon: "chart-no-axes-column-increasing", title: "Chorus lift", short: "Verses sit back, choruses open up", why: "A song that's the same loudness all the way through gets tiring. Holding the beat back in the verses makes every chorus feel like a lift.", vibes: ["radio", "club", "chill"], listenAt: Math.max(0, chorus[0][0] - 2 * bar) }));
  }
  return ideas;
}

/** Drops and breakdowns, made with the beat's own drums and bass (Demucs's parts) when they're lanes of the mix. */
function partIdeas(base: Session): Idea[] {
  const parts = withParts(base);
  if (!parts) return [];
  const { session, change: lanes } = parts;
  const lead = session.vocal ?? session.lanes.find((l) => l.kind === "vocals");
  const drums = session.lanes.filter((l) => l.kind === "drums");
  const bass = session.lanes.filter((l) => l.kind === "bass");
  if (!lead || (!drums.length && !bass.length)) return [];
  const bar = beatLength(session.projectBpm) * 4;
  const entry = entryOf(lead);
  const end = endOf(lead);
  const step = 0.03;
  const ideas: Idea[] = [];
  const silence = (lanes: StudioLane[], from: number, to: number, draft: Draft) => {
    for (const lane of lanes) {
      const points = [...(from > step ? [{ t: 0, v: 1 }, { t: from - step, v: 1 }] : []), { t: Math.max(0, from), v: 0 }, { t: to - step, v: 0 }, { t: to, v: 1 }];
      draft.patch(lane.laneId, { automation: { ...lane.automation, volume: points } });
    }
  };

  // The moment to build towards: the beat's own drop when it has one,
  // else where the vocal comes in.
  const dropAt = session.pair && session.drop?.kind === "drop" ? beatBarTime(new Draft(session), session.drop.bar) : null;
  const moment = dropAt !== null && dropAt >= 3 * bar ? dropAt : entry;
  const what = moment === dropAt ? "the drop" : "the vocal";
  const atBar = Math.round(moment / bar) + 1;

  if (drums.length && moment >= 3 * bar) {
    const draft = new Draft(session);
    silence(drums, moment - 2 * bar, moment, draft);
    draft.lines.push(`Drums out for the 2 bars before ${what} (bar ${atBar}), slamming back in with it`);
    ideas.push(draft.idea({ id: "parts-drop", kind: "moment", role: "beatmaker", icon: "drum", title: "Drum drop", short: "Drums vanish, then slam back", why: `Pull the drums for two bars and ${what} hits twice as hard when they come back.`, vibes: ["club", "hard"], listenAt: Math.max(0, moment - 4 * bar), lanes }));
  }
  if (moment >= 2 * bar) {
    const draft = new Draft(session);
    silence([...drums, ...bass], 0, moment, draft);
    draft.lines.push(`Only the melody until ${what} (bar ${atBar}), then drums and bass come in`);
    ideas.push(draft.idea({ id: "parts-intro", kind: "moment", role: "beatmaker", icon: "piano", title: "Melody-only intro", short: `Drums & bass come in with ${what}`, why: `Start with just the chords and melody, and bring the drums and bass in with ${what} — the song builds instead of starting at full speed.`, vibes: ["radio", "chill"], listenAt: 0, lanes }));
  }
  if (end - entry > 24 * bar) {
    const middle = entry + Math.round((end - entry) / 2 / (8 * bar)) * 8 * bar;
    const draft = new Draft(session);
    silence([...drums, ...bass], middle, middle + 4 * bar, draft);
    draft.lines.push(`Drums and bass out for 4 bars from bar ${Math.round(middle / bar) + 1}`);
    ideas.push(draft.idea({ id: "parts-breakdown", kind: "moment", role: "beatmaker", icon: "circle-dashed", title: "Breakdown", short: "Strip it back halfway through", why: "Just the vocal and melody for four bars halfway through, then everything back in — gives a long remix a second peak.", vibes: ["club", "chill"], listenAt: Math.max(0, middle - 2 * bar), lanes }));
  }
  return ideas;
}

/** Trims a lane so nothing plays after `seconds`. */
function trimAfter(lane: StudioLane, seconds: number): LaneClip[] | null {
  const kept: LaneClip[] = [];
  for (const c of clipsOf(lane)) {
    const start = clipStart(lane, c);
    const end = clipEnd(lane, c);
    if (start >= seconds - 0.05) continue;
    if (end <= seconds) {
      kept.push(c);
      continue;
    }
    const keep = (seconds - start) * lane.tempoRatio * (c.stretch ?? 1);
    kept.push(c.reverse ? { ...c, from: c.to - keep } : { ...c, to: c.from + keep });
  }
  return kept.length ? kept : null;
}

/**
 * Ends the beat 4 bars after the last vocal line when it would otherwise
 * play on for more than 8, fading out. False when it doesn't run long.
 */
function tightenOutro(draft: Draft) {
  const bar = draft.bar;
  const lanes = [...draft.lanes.values()];
  const vocals = lanes.filter((l) => l.kind === "vocals");
  const backing = lanes.filter((l) => isBacking(l.kind));
  if (!vocals.length || !backing.length) return false;
  const beatStart = Math.min(...backing.map(entryOf));
  const beatEnd = Math.max(...backing.map(endOf));
  const vEnd = Math.max(...vocals.map(endOf));
  if (beatEnd - vEnd <= 8 * bar) return false;
  const target = beatStart + Math.ceil((vEnd - beatStart) / bar + 4) * bar;
  let trimmed = false;
  for (const lane of backing) {
    if (endOf(lane) <= target) continue;
    const clips = trimAfter(lane, target);
    if (!clips) continue;
    draft.patch(lane.laneId, { clips, fx: { ...lane.fx, fadeOut: Math.max(lane.fx.fadeOut, 3) } });
    trimmed = true;
  }
  if (trimmed) draft.lines.push(`Beat ends 4 bars after the last vocal line (bar ${Math.round(target / bar) + 1}), fading out`);
  return trimmed;
}

/** Fixes for the mix as it stands — read from where the clips are right now, whoever put them there. */
function fixIdeas(session: Session): Idea[] {
  const ideas: Idea[] = [];
  const bar = beatLength(session.projectBpm) * 4;
  const vocals = session.lanes.filter((l) => l.kind === "vocals");
  const backing = session.lanes.filter((l) => isBacking(l.kind));
  if (!session.lanes.length) return ideas;
  const bars = (seconds: number) => Math.round(seconds / bar);

  // Dead air before anything plays.
  const earliest = Math.min(...session.lanes.map(entryOf));
  if (earliest > 1.5) {
    const draft = new Draft(session);
    for (const lane of draft.lanes.values()) {
      const automation = Object.fromEntries(
        Object.entries(lane.automation).map(([k, points]) => [k, (points as AutoPoint[] | undefined)?.map((p) => ({ ...p, t: Math.max(0, p.t - earliest) }))])
      );
      draft.patch(lane.laneId, { offsetSeconds: lane.offsetSeconds - earliest, automation });
    }
    draft.lines.push(`Every lane ${earliest.toFixed(1)}s earlier, keeping them in step`);
    ideas.push(draft.idea({ id: "fix-start", kind: "fix", role: "remixer", icon: "fast-forward", title: "Cut the silence at the start", short: `${earliest.toFixed(1)}s of nothing removed`, why: "Nothing plays for the first seconds — listeners skip. Everything moves up together, so nothing falls out of sync.", listenAt: 0 }));
  }

  const lead = session.vocal ?? vocals[0];
  if (lead && backing.length) {
    const beatStart = Math.min(...backing.map(entryOf));
    const beatEnd = Math.max(...backing.map(endOf));
    const vEntry = entryOf(lead);
    const vEnd = Math.max(...vocals.map(endOf));
    const intro = (vEntry - beatStart) / bar;

    // A long wait before the voice. Moving by whole bars keeps every line on its bar.
    if (intro > 16.5) {
      const shift = (Math.floor(intro) - 8) * bar;
      const draft = new Draft(session);
      for (const v of vocals) draft.patch(v.laneId, { offsetSeconds: v.offsetSeconds - shift });
      draft.lines.push(`Vocals ${bars(shift)} bars earlier: in after an 8-bar intro instead of ${Math.floor(intro)}`);
      ideas.push(draft.idea({ id: "fix-late-entry", kind: "fix", role: "remixer", icon: "fast-forward", title: "Bring the vocal in sooner", short: "An 8-bar intro, not a long wait", why: `The vocal waits ${Math.floor(intro)} bars to come in — most listeners are gone by then.`, vibes: ["radio", "short"], listenAt: Math.max(0, beatStart + 7 * bar) }));
    }

    // No intro at all, with beat to spare.
    if (intro < 0.5 && vEnd + 4 * bar <= beatEnd) {
      const draft = new Draft(session);
      for (const v of vocals) draft.patch(v.laneId, { offsetSeconds: v.offsetSeconds + 4 * bar });
      draft.lines.push("Vocals 4 bars later, so the beat has a short intro");
      ideas.push(draft.idea({ id: "fix-intro", kind: "fix", role: "remixer", icon: "door-open", title: "Add a short intro", short: "4 bars of beat first", why: "The vocal starts on the very first beat. Four bars of beat first sets the groove and gives the voice an entrance.", listenAt: 0 }));
    }

    // The biggest gap in the lead vocal while the beat plays on.
    if (lead.clips?.length) {
      const sorted = [...lead.clips].sort((a, b) => clipStart(lead, a) - clipStart(lead, b));
      let gap = { size: 0, index: -1 };
      for (let i = 0; i + 1 < sorted.length; i++) {
        const size = clipStart(lead, sorted[i + 1]) - clipEnd(lead, sorted[i]);
        if (size > gap.size && clipStart(lead, sorted[i + 1]) < beatEnd) gap = { size, index: i };
      }
      if (gap.size > 8 * bar) {
        const shiftBars = Math.floor(gap.size / bar) - 2;
        const later = sorted.slice(gap.index + 1).map((c) => ({ laneId: lead.laneId, clipId: clipId(c) }));
        const draft = new Draft(session);
        draft.adopt(moveClips([...draft.lanes.values()], later, -shiftBars * bar).lanes);
        const at = Math.round(clipEnd(lead, sorted[gap.index]) / bar) + 1;
        draft.lines.push(`Everything after bar ${at} moved ${shiftBars} bars earlier, leaving a 2-bar breath`);
        ideas.push(draft.idea({ id: "fix-gap", kind: "fix", role: "remixer", icon: "magnet", title: "Close the long gap", short: `A ${Math.round(gap.size / bar)}-bar silence in the vocal`, why: `The vocal goes quiet for ${Math.round(gap.size / bar)} bars while the beat carries on — the energy drops.`, listenAt: Math.max(0, clipEnd(lead, sorted[gap.index]) - 2 * bar) }));
      }
    }
  }

  // Two vocals singing over each other (a vocal's own doubles and octaves don't count).
  const singers = vocals.filter((l) => !leadOf(l.laneId));
  if (singers.length > 1) {
    const [a, ...rest] = singers;
    const span = (l: StudioLane) => clipsOf(l).map((c) => [clipStart(l, c), clipEnd(l, c)] as const);
    const overlap = (x: StudioLane, y: StudioLane) => {
      let total = 0;
      for (const [s1, e1] of span(x)) for (const [s2, e2] of span(y)) total += Math.max(0, Math.min(e1, e2) - Math.max(s1, s2));
      return total;
    };
    const clashing = rest.filter((l) => overlap(a, l) > 0.3 * Math.min(endOf(a) - entryOf(a), endOf(l) - entryOf(l)));
    if (clashing.length) {
      const draft = new Draft(session);
      clashing.forEach((l, i) => {
        draft.patch(l.laneId, { volume: Math.round(l.volume * 0.7 * 100) / 100, fx: { ...l.fx, pan: i % 2 ? -0.35 : 0.35, highpass: Math.max(l.fx.highpass, 160) } });
        draft.lines.push(`${l.trackTitle}: quieter, to the ${i % 2 ? "left" : "right"}, thinner low end`);
      });
      ideas.push(draft.idea({ id: "fix-vocal-clash", kind: "fix", role: "engineer", icon: "arrow-left-right", title: "Separate the vocals", short: "Lead in the middle, the other to the side", why: "Two vocals sing over each other most of the time, so neither is clear. The lead stays in the middle; the other steps back and to the side.", listenAt: Math.max(0, entryOf(clashing[0])) }));
    }
  }

  return ideas;
}

function soundIdeas(session: Session): Idea[] {
  const levels = balancedLevels(session);
  const hasVocal = session.lanes.some((l) => l.kind === "vocals");
  const recipes = MIXES.filter((r) => r.id !== "balanced" && (hasVocal || (r.id !== "upfront" && r.id !== "echo")));
  const listenAt = session.vocal ? Math.max(0, entryOf(session.vocal)) : 0;
  const ideas = recipes.map((recipe) => {
    const draft = new Draft(session);
    applyMix(draft, levels, recipe);
    return draft.idea({ id: `sound-${recipe.id}`, role: "engineer", icon: recipe.icon, title: recipe.title, short: recipe.short, why: recipe.why, vibes: recipe.vibes, listenAt });
  });
  // Worked out from the vocal and beat themselves: first, when there's a vocal to fit.
  const pro = proMixIdea(session);
  if (hasVocal && session.vocal) {
    const recipe = fittedRecipe(session);
    const draft = new Draft(session);
    applyMix(draft, levels, recipe);
    ideas.unshift(draft.idea({ id: "sound-fitted", role: "engineer", icon: recipe.icon, title: recipe.title, short: recipe.short, why: recipe.why, vibes: recipe.vibes, listenAt }));
  }
  if (pro) ideas.unshift(pro);
  return ideas;
}

// --- Vocal layers -------------------------------------------------------------------------

type Layer = { suffix: string; label: string; pitch: number; offset: number; level: number; fx: Partial<LaneFx> };

/** A copy of the lead vocal as a layer lane of its own, playing in step with it. */
function layerLane(lead: StudioLane, layer: Layer): StudioLane {
  return normaliseLane({
    ...lead,
    laneId: `${lead.laneId}~layer-${layer.suffix}`,
    name: `${laneName(lead)} · ${layer.label}`.slice(0, 40),
    solo: false,
    muted: false,
    xfade: null,
    volume: Math.round(Math.min(1.5, lead.volume * layer.level) * 100) / 100,
    pitchSemitones: lead.pitchSemitones + layer.pitch,
    offsetSeconds: lead.offsetSeconds + layer.offset,
    clips: lead.clips?.map((c) => ({ ...c })) ?? null,
    automation: { ...lead.automation },
    fx: { ...lead.fx, duck: 0, ...layer.fx },
  });
}

const LAYERS: { id: string; icon: IconName; title: string; short: string; why: string; vibes: Vibe[]; layers: Layer[] }[] = [
  {
    id: "double",
    icon: "users",
    title: "Double the vocal",
    short: "Thick and wide, like a stacked hook",
    why: "Two quieter copies of the vocal, a few milliseconds late and panned left and right — the classic way producers make a hook sound big and wide.",
    vibes: ["club", "hard", "radio"],
    layers: [
      { suffix: "dbl-l", label: "double L", pitch: 0, offset: 0.013, level: 0.5, fx: { pan: -0.75, width: 0, highpass: 160, reverb: 0.12, delay: 0 } },
      { suffix: "dbl-r", label: "double R", pitch: 0, offset: 0.024, level: 0.5, fx: { pan: 0.75, width: 0, highpass: 160, reverb: 0.12, delay: 0 } },
    ],
  },
  {
    id: "octave-down",
    icon: "sliders-vertical",
    title: "Octave layer",
    short: "A deep voice an octave under",
    why: "The vocal an octave lower, quiet and dark, right under the lead — adds weight and attitude, a staple of trap and hard remixes.",
    vibes: ["hard", "club"],
    layers: [{ suffix: "oct-down", label: "octave down", pitch: -12, offset: 0, level: 0.35, fx: { lowpass: 4500, highpass: 70, reverb: 0.06, delay: 0, width: 0 } }],
  },
  {
    id: "octave-up",
    icon: "sparkles",
    title: "Airy octave",
    short: "A light shimmer an octave above",
    why: "The vocal an octave higher, very quiet and full of reverb, floating above the lead — the airy pop and chill trick.",
    vibes: ["chill", "radio", "lofi"],
    layers: [{ suffix: "oct-up", label: "octave up", pitch: 12, offset: 0, level: 0.2, fx: { highpass: 500, reverb: 0.4, reverbSize: 3.2, width: 0.6, delay: 0 } }],
  },
  {
    id: "fifth",
    icon: "music",
    title: "Fifth harmony",
    short: "A second voice singing a fifth above",
    why: "A quiet copy of the vocal a fifth higher (7 semitones), off to one side — the simplest harmony there is: it follows every note of the lead and sits in almost any key. Best on long, held notes.",
    vibes: ["radio", "chill", "club"],
    layers: [{ suffix: "fifth", label: "harmony a fifth up", pitch: 7, offset: 0.008, level: 0.3, fx: { pan: 0.4, highpass: 280, reverb: 0.22, reverbSize: 2.4, width: 0.2, delay: 0 } }],
  },
  {
    id: "choir",
    icon: "users",
    title: "Choir stack",
    short: "Low, fifth and high voices around the lead",
    why: "Three quiet voices around the lead — an octave below in the middle, a fifth above on the left and an octave above on the right — for a big, choir-like hook. Best on the chorus.",
    vibes: ["club", "radio", "chill"],
    layers: [
      { suffix: "choir-lo", label: "choir low", pitch: -12, offset: 0.004, level: 0.22, fx: { lowpass: 5000, highpass: 80, reverb: 0.2, width: 0, delay: 0 } },
      { suffix: "choir-5th", label: "choir fifth", pitch: 7, offset: 0.011, level: 0.22, fx: { pan: -0.6, highpass: 260, reverb: 0.3, reverbSize: 3, width: 0, delay: 0 } },
      { suffix: "choir-hi", label: "choir high", pitch: 12, offset: 0.017, level: 0.16, fx: { pan: 0.6, highpass: 500, reverb: 0.36, reverbSize: 3.2, width: 0, delay: 0 } },
    ],
  },
];

/** Doubles and octave layers for the lead vocal, as extra lanes that follow it. */
function layerIdeas(session: Session): Idea[] {
  const lead = session.vocal;
  if (!lead || leadOf(lead.laneId)) return [];
  const ideas: Idea[] = [];
  for (const recipe of LAYERS) {
    const lanes = recipe.layers.map((l) => layerLane(lead, l));
    // Already in the mix (kept before): nothing to add.
    if (lanes.some((l) => session.lanes.some((x) => x.laneId === l.laneId))) continue;
    if (lanes.some((l) => Math.abs(l.pitchSemitones) > 12)) continue;
    const draft = new Draft(session);
    // Ties the idea to the lead, so it's only offered while the lead is here.
    draft.patch(lead.laneId, {});
    draft.lines.push(...recipe.layers.map((l) => `New lane “${laneName(lead)} · ${l.label}”: ${l.pitch ? `${l.pitch > 0 ? "+" : ""}${l.pitch} st, ` : ""}${Math.round(l.level * 100)}% of the vocal's level`));
    ideas.push(
      draft.idea({
        id: `layer-${recipe.id}`,
        kind: "moment",
        role: "engineer",
        icon: recipe.icon,
        title: recipe.title,
        short: recipe.short,
        why: recipe.why,
        vibes: recipe.vibes,
        listenAt: vocalListen(draft),
        lanes: { add: lanes, remove: [] },
      })
    );
  }
  return ideas;
}

// --- Rhythm: pump and gate ------------------------------------------------------------------

/** The beat pumping under the vocal (sidechain feel), and a gated build into the drop. */
function rhythmIdeas(session: Session): Idea[] {
  const ideas: Idea[] = [];
  const backing = session.lanes.filter((l) => isBacking(l.kind));
  if (!backing.length) return ideas;
  const beat = beatLength(session.projectBpm);
  const bar = beat * 4;
  const songEnd = Math.max(...session.lanes.map(endOf));
  {
    const draft = new Draft(session);
    for (const lane of backing) {
      draft.patch(lane.laneId, { automation: { ...lane.automation, volume: spliceAutomation(lane.automation.volume, entryOf(lane), endOf(lane), pumpPattern(entryOf(lane), endOf(lane), beat, { depth: 0.45 })) } });
    }
    draft.lines.push("The beat dips on every beat and swells back up — the pumping, breathing feel of dance music");
    ideas.push(draft.idea({ id: "moment-pump", kind: "moment", role: "beatmaker", icon: "heart-pulse", title: "Pumping beat", short: "Breathes on every beat", why: "Dance producers make the music duck on every kick so it pumps and breathes. This draws that pump on the beat, no kick needed.", vibes: ["club", "hard"], listenAt: session.vocal ? Math.max(0, entryOf(session.vocal)) : 0 }));
  }
  const dropAt = session.pair && session.drop?.kind === "drop" ? beatBarTime(new Draft(session), session.drop.bar) : null;
  const vocalAt = session.vocal ? entryOf(session.vocal) : null;
  const at = dropAt ?? vocalAt;
  if (at !== null && at >= 3 * bar && at < songEnd) {
    const from = at - 2 * bar;
    const draft = new Draft(session);
    for (const lane of backing) {
      draft.patch(lane.laneId, { automation: { ...lane.automation, volume: spliceAutomation(lane.automation.volume, from, at, gatePattern(from, at, beat / 4, { duty: 0.5, floor: 0 })) } });
    }
    const what = dropAt !== null ? "the drop" : "the vocal";
    draft.lines.push(`The beat chopped into sixteenths for the 2 bars before ${what} (bar ${Math.round(at / bar) + 1}), then it all hits`);
    ideas.push(draft.idea({ id: "moment-gate", kind: "moment", role: "beatmaker", icon: "sliders-horizontal", title: "Gated build", short: `Stuttering beat into ${what}`, why: `A trance gate chops the beat on and off sixteen times a bar for the two bars before ${what} — tension that makes the landing hit harder.`, vibes: ["club", "hard"], listenAt: Math.max(0, from - 2 * bar) }));
  }
  return ideas;
}

// --- Slowed + reverb, sped up ---------------------------------------------------------------

/** The whole song `k` times as fast and `semitones` higher — everything together, like a record played at another speed. */
function scaleSpeed(draft: Draft, k: number, semitones: number) {
  const lanes = [...draft.lanes.values()];
  if (lanes.some((l) => l.tempoRatio * k < 0.5 || l.tempoRatio * k > 2 || Math.abs(l.pitchSemitones + semitones) > 12)) return false;
  for (const lane of lanes) {
    const automation = Object.fromEntries(
      Object.entries(lane.automation).map(([param, points]) => [param, (points as AutoPoint[] | undefined)?.map((p) => ({ ...p, t: p.t / k }))])
    );
    draft.patch(lane.laneId, { tempoRatio: lane.tempoRatio * k, offsetSeconds: lane.offsetSeconds / k, pitchSemitones: lane.pitchSemitones + semitones, automation });
  }
  draft.projectBpm = Math.round(draft.bpm * k * 10) / 10;
  return true;
}

const SPEED_STYLES: { id: string; icon: IconName; title: string; short: string; why: string; vibe: Vibe; k: number; semitones: number; mix: Pick<MixRecipe, "vocalDb" | "vocal" | "backing"> }[] = [
  {
    id: "slowed",
    icon: "cloud-rain",
    title: "Slowed + reverb",
    short: "15% slower, deeper, drenched in reverb",
    why: "The TikTok and YouTube favourite: the whole song slowed down and pitched lower like a record played too slow, with a big washy reverb on the voice.",
    vibe: "chill",
    k: 0.85,
    semitones: -3,
    mix: {
      vocalDb: 0,
      vocal: { highpass: 120, compress: true, reverb: 0.42, reverbSize: 4.2, width: 0.35, eqHigh: -1, delay: 0.12, delayDivision: "1/4", delayFeedback: 0.3 },
      backing: { lowpass: 9000, eqLow: 2, reverb: 0.14, reverbSize: 3.5, duck: 0.15, fadeOut: 6 },
    },
  },
  {
    id: "sped-up",
    icon: "rabbit",
    title: "Sped up",
    short: "20% faster and higher — nightcore energy",
    why: "Faster and higher like nightcore and sped-up edits: brighter, more energetic, made for short videos.",
    vibe: "short",
    k: 1.2,
    semitones: 3,
    mix: {
      vocalDb: 1,
      vocal: { highpass: 140, compress: true, eqHigh: 2.5, reverb: 0.1 },
      backing: { highpass: 30, eqLow: 1.5, eqHigh: 1, duck: 0.25, fadeOut: 3 },
    },
  },
];

function speedStyleIdeas(session: Session): Idea[] {
  if (!session.lanes.length) return [];
  const levels = balancedLevels(session);
  const ideas: Idea[] = [];
  for (const style of SPEED_STYLES) {
    // In sync, in key and level first — then the whole thing re-speeded.
    const { draft, done } = fixMix(session, new Set(ALL_FIXES));
    if (!scaleSpeed(draft, style.k, style.semitones)) continue;
    applyMix(draft, levels, style.mix);
    draft.lines.unshift(
      ...(done.length ? [`First: ${done.join(", ")}`] : []),
      `Everything ${style.k < 1 ? `${Math.round((1 - style.k) * 100)}% slower` : `${Math.round((style.k - 1) * 100)}% faster`} and ${Math.abs(style.semitones)} semitones ${style.semitones < 0 ? "lower" : "higher"} (${draft.bpm.toFixed(0)} BPM)`
    );
    ideas.push(
      draft.idea({
        id: `full-${style.id}`,
        kind: "full",
        role: "remixer",
        icon: style.icon,
        title: style.title,
        short: style.short,
        why: style.why,
        vibes: [style.vibe],
        listenAt: session.vocal ? Math.max(0, entryOf(draft.lane(session.vocal.laneId)) - draft.bar) : 0,
      })
    );
  }
  return ideas;
}

// --- Mastering --------------------------------------------------------------------------------

/** The master preset that suits a vibe (see MASTER_PRESETS). */
export function masterFor(vibes: Vibe[]): string {
  const has = (v: Vibe) => vibes.includes(v);
  if (has("club") || has("hard")) return "club";
  if (has("lofi") || has("chill")) return "warm";
  if (has("short")) return "loud";
  if (has("radio")) return "bright";
  return "clean";
}

// --- Sync templates ---------------------------------------------------------------------------

type SyncTemplate = {
  id: string;
  icon: IconName;
  title: string;
  short: string;
  why: string;
  /** Who keeps their speed: "gentlest" bends the audio least. */
  tempo: TempoChoice | "gentlest";
  /** Who moves key: the vocal to the beat's, or the beat (and every backing lane) to the vocal's. */
  keyTo: "beat" | "vocal";
  entry: Entry;
  structure: Structure;
  vibes: Vibe[];
};

export const SYNC_TEMPLATES: SyncTemplate[] = [
  {
    id: "perfect",
    icon: "target",
    title: "Perfect sync",
    short: "Least stretching, every lane locked",
    why: "The tempo that bends the audio least, the vocal moved into the beat's key, every line on the beat's bars after its intro — and every other lane (other beats, the beat's drums and bass, vocal layers) at the same speed, in key, on the same grid.",
    tempo: "gentlest",
    keyTo: "beat",
    entry: "auto",
    structure: "as-sung",
    vibes: ["any", "radio"],
  },
  {
    id: "beat-leads",
    icon: "drum",
    title: "Beat leads",
    short: "Beat untouched, vocal fits to it",
    why: "The beat keeps its own speed and key; the vocal is stretched and shifted to fit it. Best when the beat is the star or has a strong groove.",
    tempo: "beat",
    keyTo: "beat",
    entry: "auto",
    structure: "as-sung",
    vibes: ["club", "hard"],
  },
  {
    id: "vocal-leads",
    icon: "mic",
    title: "Vocal leads",
    short: "Singer untouched, the music follows",
    why: "The vocal keeps its natural speed and key — the beat and every other lane are stretched and shifted to the singer. Best for a voice that sounds odd sped up or pitched.",
    tempo: "vocal",
    keyTo: "vocal",
    entry: "auto",
    structure: "as-sung",
    vibes: ["chill", "radio"],
  },
  {
    id: "middle",
    icon: "handshake",
    title: "Meet halfway",
    short: "Both bend half as much",
    why: "Vocal and beat each move half the way to a tempo between them, so neither is stretched far — often the least noticeable.",
    tempo: "middle",
    keyTo: "beat",
    entry: "auto",
    structure: "as-sung",
    vibes: ["lofi", "chill"],
  },
  {
    id: "straight-in",
    icon: "fast-forward",
    title: "Vocal from bar 1",
    short: "No intro — straight in",
    why: "Everything synced, with the vocal starting on the beat's very first bar — for short clips and edits that get to the point.",
    tempo: "gentlest",
    keyTo: "beat",
    entry: 0,
    structure: "as-sung",
    vibes: ["short"],
  },
  {
    id: "long-intro",
    icon: "sliders-horizontal",
    title: "8-bar intro",
    short: "DJ-friendly intro, then the vocal",
    why: "Everything synced, with eight bars of beat before the vocal comes in — room for a DJ to mix in, or for the groove to build.",
    tempo: "gentlest",
    keyTo: "beat",
    entry: 8,
    structure: "as-sung",
    vibes: ["club"],
  },
  {
    id: "tight",
    icon: "magnet",
    title: "No gaps",
    short: "Synced, long breaks closed up",
    why: "Everything synced and in the vocal's own order, with long instrumental gaps between its sections cut short so it never goes quiet for long.",
    tempo: "gentlest",
    keyTo: "beat",
    entry: "auto",
    structure: "tight",
    vibes: ["radio", "short"],
  },
];

/** One-tap ways to sync and match the vocal, the beat and every other lane. */
function syncTemplateIdeas(session: Session): Idea[] {
  const { pair } = session;
  if (!pair) return [];
  const seen = new Set<string>();
  const ideas: Idea[] = [];
  for (const template of SYNC_TEMPLATES) {
    const t = withTiming(template, session.options);
    const draft = new Draft(session);
    try {
      arrange(draft, { tempo: t.tempo === "gentlest" ? gentlestTempo(pair) : t.tempo, structure: t.structure, entry: t.entry });
    } catch {
      continue;
    }
    if (t.keyTo === "vocal") fixBeatKey(draft);
    else fixKey(draft);
    lockAllLanes(draft, t.keyTo);
    // Two ready-made templates that come out the same (an "auto" entry that is 8 bars anyway) are one.
    // The "who leads" ones are always there, even when one comes out like another: each is a choice of its own.
    const signature = JSON.stringify([draft.patches, draft.projectBpm]);
    if (seen.has(signature) && !LEAD_SYNCS.includes(t.id)) continue;
    seen.add(signature);
    ideas.push(
      draft.idea({ id: `sync-${t.id}`, kind: "sync", role: "beatmaker", icon: t.icon, title: t.title, short: t.short, why: t.why, vibes: t.vibes, listenAt: vocalListen(draft) })
    );
  }
  return ideas;
}

// --- Keeping tracks whole -----------------------------------------------------------------

/**
 * `idea` as it is — or, when the person asked for tracks to be kept whole,
 * without cutting anything: a lane the idea laid out in its own order
 * (phrase by phrase on the beat) plays as one whole take from where its
 * first phrase landed; a beat it looped or trimmed keeps its whole take.
 * An idea that only works by chopping a vocal (reordering, repeating or
 * reversing it) isn't offered (null).
 */
export function wholeIfAsked(session: Session, idea: Idea | null): Idea | null {
  if (!idea || !session.options.keepWhole) return idea;
  const draft = new Draft(session);
  let changed = false;
  for (const [id, patch] of Object.entries(idea.patches)) {
    const before = session.lanes.find((l) => l.laneId === id) ?? idea.lanes?.add.find((l) => l.laneId === id);
    if (!before || !("clips" in patch) || JSON.stringify(patch.clips ?? null) === JSON.stringify(before.clips ?? null)) {
      draft.patch(id, patch);
      continue;
    }
    const after = normaliseLane({ ...before, ...patch, offsetSeconds: Math.max(0, patch.offsetSeconds ?? before.offsetSeconds) });
    if (playsInOrder(after)) {
      draft.patch(id, { ...patch, clips: null, offsetSeconds: asWholeTake(after).offsetSeconds });
      changed = true;
    } else if (before.kind === "vocals") {
      return null;
    } else {
      // A looped beat starts with its own first bars where it was: keep where the idea put it.
      draft.patch(id, { ...patch, clips: before.clips ?? null, offsetSeconds: patch.offsetSeconds ?? before.offsetSeconds });
      changed = true;
    }
  }
  if (!changed) return idea;
  draft.projectBpm = idea.projectBpm;
  draft.lines.push(
    ...idea.lines.filter((l) => !/looped|ends 4 bars|section/.test(l)),
    "Every track kept whole — nothing cut into clips (the vocal starts where its first line lands on the beat)"
  );
  const { id, role, icon, title, short, why, kind, vibes, listenAt, lanes } = idea;
  return draft.idea({ id, role, icon, title, short, why, kind, vibes, listenAt, lanes });
}

/** One family of ideas, worked out for a session. */
// --- Songs together -----------------------------------------------------------------------------

/** The key a vocal and beat are matched under in Session.pairs. */
export function pairKey(vocalId: string, beatId: string) {
  return `${vocalId}|${beatId}`;
}

/** A song's name for the switches: "Ye Rooze Khoob Miad", not "Hichkas - Ye Rooze Khoob Miad (Official)". */
export function songName(song: MixSong) {
  return splitSongTitle(song.title).song || song.title;
}

/** The session with another vocal and beat as its pair (they were matched when it listened). */
function pairedOn(session: Session, vocal: StudioLane, beat: StudioLane): Session | null {
  const pair = session.pairs?.get(pairKey(vocal.laneId, beat.laneId));
  return pair ? { ...session, vocal, beat, pair, drop: findDrop(pair.structure) } : null;
}

/** Mutes every lane `keep` doesn't want (a layer goes with its lead); unmutes those it does that were muted. */
function keepOnly(draft: Draft, keep: (lane: StudioLane) => boolean) {
  for (const lane of draft.lanes.values()) {
    const owner = draft.lanes.get(leadOf(lane.laneId) ?? lane.laneId) ?? lane;
    const wanted = keep(owner);
    if (lane.muted === !wanted) continue;
    draft.patch(lane.laneId, { muted: !wanted });
  }
}

/** `lane` (a line of `anchor`'s song) put back in step with `anchor`, wherever the draft moved it. */
function follow(draft: Draft, lane: StudioLane, anchor: StudioLane) {
  const was = draft.session.lanes.find((l) => l.laneId === lane.laneId);
  const anchorWas = draft.session.lanes.find((l) => l.laneId === anchor.laneId);
  const now = draft.lanes.get(anchor.laneId);
  if (!was || !anchorWas || !now) return;
  const p: LanePatch = {
    tempoRatio: (was.tempoRatio * now.tempoRatio) / anchorWas.tempoRatio,
    offsetSeconds: now.offsetSeconds + ((was.offsetSeconds - anchorWas.offsetSeconds) * anchorWas.tempoRatio) / now.tempoRatio,
    pitchSemitones: was.pitchSemitones + (now.pitchSemitones - anchorWas.pitchSemitones),
  };
  // A beat made to last (its body played again): the song's other lines repeat with it.
  if (JSON.stringify(was.clips ?? null) === JSON.stringify(anchorWas.clips ?? null)) p.clips = now.clips?.map((c) => ({ ...c })) ?? null;
  draft.patch(lane.laneId, p);
}

/** One song's vocal over another's beat, everything fixed — the rest of both songs muted. */
function vocalSwap(session: Session, singer: MixSong, host: MixSong): { draft: Draft; on: Session; dropAt: number | null } | null {
  const vocal = singer.vocals[0];
  const beat = mainBacking(host);
  const on = vocal && beat ? pairedOn(session, vocal, beat) : null;
  if (!on) return null;
  const { draft, dropAt } = fixMix(on, new Set(ALL_FIXES), { onDrop: true });
  // The host's own lines (drums, bass, melody) stay with its beat.
  for (const lane of host.backing) if (lane.laneId !== beat!.laneId && !(lane.laneId in draft.patches)) follow(draft, lane, beat!);
  return { draft, on, dropAt };
}

function swapIdea(session: Session, singer: MixSong, host: MixSong): Idea | null {
  const made = vocalSwap(session, singer, host);
  if (!made) return null;
  const { draft, dropAt } = made;
  const vocal = singer.vocals[0];
  keepOnly(draft, (l) => l.laneId === vocal.laneId || host.backing.some((b) => b.laneId === l.laneId));
  draft.lines.unshift(`Only “${songName(singer)}”'s vocal and “${songName(host)}”'s music play — the rest of both songs is muted`);
  return draft.idea({
    id: `mash-swap:${vocal.laneId}:${mainBacking(host)!.laneId}`,
    kind: "idea",
    role: "remixer",
    icon: "shuffle",
    title: `${songName(singer)} vocal × ${songName(host)} beat`,
    short: "One song's voice over the other's music",
    why: `“${songName(singer)}”'s vocal over “${songName(host)}”'s music, synced line by line — speeds matched, keys fixed, the chorus on the drop where there is one — and the parts of both songs that would clash muted.`,
    listenAt: dropAt !== null ? Math.max(0, dropAt - 4 * draft.bar) : vocalListen(draft),
  });
}

/** A vocal's share of a stretch of the timeline where it's actually singing (0..1), from its analysis. */
function singingShare(session: Session, lane: StudioLane, from: number, to: number) {
  const analysis = session.analyses.get(lane.laneId);
  const energy = analysis?.energy;
  if (!energy?.length || lane.clips?.length) return 0;
  const sorted = Float32Array.from(energy).sort();
  const loud = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
  if (!(loud > 0)) return 0;
  const rate = analysis!.onsetRate;
  let on = 0;
  let all = 0;
  for (let t = from; t < to; t += 0.1) {
    const i = Math.round((t - lane.offsetSeconds) * lane.tempoRatio * rate);
    all++;
    if ((energy[i] ?? 0) > loud * 0.1) on++;
  }
  return all ? on / all : 0;
}

/**
 * Who sings each of the guest's sections in a duet (true: the host), from
 * how much the host sings over each (0–1). Turns alternate, the guest
 * first, and the host takes its turn where it really sings (over 40%).
 * When that gives the host no turn at all — its singing falls between the
 * guest's sections — the host gets the sections it sings most in (over
 * 15%), never two in a row, at most half of them. All false: no duet.
 */
export function duetTurns(shares: number[]): boolean[] {
  const host = shares.map(() => false);
  let turn: "guest" | "host" = "guest";
  shares.forEach((share, i) => {
    if (turn === "host" && share > 0.4) {
      host[i] = true;
      turn = "guest";
    } else turn = "host";
  });
  if (host.some(Boolean)) return host;
  const picks = shares
    .map((share, i) => ({ share, i }))
    .filter(({ share, i }) => i > 0 && share > 0.15)
    .sort((a, b) => b.share - a.share);
  let count = 0;
  for (const { i } of picks) {
    if (count >= Math.floor(shares.length / 2)) break;
    if (host[i - 1] || host[i + 1]) continue;
    host[i] = true;
    count++;
  }
  return host;
}

/**
 * Two singers over one song's music, taking turns: the guest's sections
 * laid on the host's bars, and section by section either the guest sings
 * or the host's own vocal does — never both at once.
 */
function duetIdea(session: Session, guest: MixSong, host: MixSong): Idea | null {
  const hostVocal = host.vocals[0];
  if (!hostVocal) return null;
  const made = vocalSwap(session, guest, host);
  if (!made) return null;
  const { draft } = made;
  const guestVocal = draft.lane(guest.vocals[0].laneId);
  follow(draft, hostVocal, mainBacking(host)!);
  const host_ = draft.lane(hostVocal.laneId);
  // The guest's sections: its clips grouped by their label (or a gap of over a bar).
  const clips = clipsOf(guestVocal).filter((c) => !c.muted).sort((a, b) => a.at - b.at);
  const sections: { clips: LaneClip[]; start: number; end: number; label: string }[] = [];
  for (const c of clips) {
    const start = clipStart(guestVocal, c);
    const end = clipEnd(guestVocal, c);
    const last = sections[sections.length - 1];
    if (last && (c.label ? c.label === last.label : true) && start - last.end < draft.bar) {
      last.clips.push(c);
      last.end = end;
    } else sections.push({ clips: [c], start, end, label: c.label ?? "" });
  }
  if (sections.length < 2) return null;
  const hostTurns = duetTurns(sections.map((section) => singingShare(session, host_, section.start, section.end)));
  const hostSilent: { start: number; end: number }[] = [];
  const guestMuted = new Set<LaneClip>();
  const said: string[] = [];
  sections.forEach((section, i) => {
    if (hostTurns[i]) {
      for (const c of section.clips) guestMuted.add(c);
      said.push(`${clock(section.start)} ${songName(host)}`);
    } else {
      hostSilent.push({ start: section.start - 0.05, end: section.end + 0.25 });
      said.push(`${clock(section.start)} ${songName(guest)}${section.label ? ` (${section.label})` : ""}`);
    }
  });
  if (!guestMuted.size) return null;
  draft.patch(guestVocal.laneId, { clips: clipsOf(guestVocal).map((c) => (guestMuted.has(c) ? { ...c, muted: true } : c)) });
  const points: AutoPoint[] = [{ t: 0, v: 1 }];
  for (const s of hostSilent) points.push({ t: Math.max(0, s.start - 0.04), v: 1 }, { t: Math.max(0, s.start), v: 0 }, { t: s.end, v: 0 }, { t: s.end + 0.04, v: 1 });
  draft.patch(host_.laneId, { automation: { ...host_.automation, volume: points } });
  keepOnly(draft, (l) => l.laneId === guestVocal.laneId || l.laneId === hostVocal.laneId || host.backing.some((b) => b.laneId === l.laneId));
  draft.lines.unshift(`Taking turns: ${said.join(" → ")}`);
  return draft.idea({
    id: `mash-duet:${guestVocal.laneId}:${hostVocal.laneId}`,
    kind: "idea",
    role: "remixer",
    icon: "users",
    title: `Duet: ${songName(guest)} + ${songName(host)}`,
    short: "Both singers take turns over one beat",
    why: `“${songName(guest)}”'s singer joins “${songName(host)}”: laid on its bars, the two take turns section by section — where the host sings their own part, the guest waits — so the voices never pile up.`,
    listenAt: Math.max(0, sections[0].start - draft.bar),
  });
}

/** A beat's bars as heard on the timeline (null when it's cut into clips: then its bars aren't one line). */
function barsOn(lane: StudioLane, structure: BeatStructure) {
  if (lane.clips?.length) return null;
  return (bar: number) => lane.offsetSeconds + structure.grid.time(structure.downbeat + 4 * bar) / lane.tempoRatio;
}

/** The bars of a song's main backing, from any pair it was matched in. */
function structureOf(session: Session, beat: StudioLane) {
  for (const [key, pair] of session.pairs ?? []) if (key.endsWith(`|${beat.laneId}`)) return pair.structure;
  return null;
}

/**
 * A DJ blend from one song into the next: the second stretched to the
 * first's tempo and moved into its key, started on a bar line 16 bars
 * before the first one ends. Over those bars its drums and melody come in
 * first, the bass lines swap half-way (when both songs have one of their
 * own), the first song's vocal bows out, and its filter closes as it fades.
 */
function blendIdea(session: Session, from: MixSong, to: MixSong): Idea | null {
  const a = mainBacking(from);
  const b = mainBacking(to);
  if (!a || !b || !a.bpm || !b.bpm) return null;
  const sa = structureOf(session, a);
  const sb = structureOf(session, b);
  const barA = sa && barsOn(a, sa);
  if (!sa || !sb || !barA) return null;
  const draft = new Draft(session);
  const target = a.bpm * a.tempoRatio;
  const fit = tempoFit(target, b.bpm);
  if (!fit || fit.stretch < 0.74 || fit.stretch > 1.35) return null;
  const bar = (4 * 60) / target;
  // 16 bars to blend over; 8 for a short song.
  let length = 16;
  let at = Math.floor((sa.endBar - length) / 4) * 4;
  if (at < 8) {
    length = 8;
    at = Math.floor((sa.endBar - length) / 4) * 4;
  }
  if (at < 4) return null;
  const T = barA(at);
  const L = length * bar;
  const mid = T + L / 2;
  // Into the first song's key, the whole of the second song together.
  const keyA = effectiveKey(a);
  const keyB = effectiveKey(b);
  const shift = keyA && keyB && (keyFit(keyB, keyA) === "far" || keyFit(keyB, keyA) === "clash") ? bestKeyShift(keyB, keyA).semitones : 0;
  const bStart = T - sb.grid.time(sb.downbeat) / fit.stretch;
  if (bStart < 0) return null;
  for (const lane of to.lanes) {
    if (leadOf(lane.laneId)) continue;
    const offset = bStart + ((lane.offsetSeconds - b.offsetSeconds) * b.tempoRatio) / fit.stretch;
    draft.patch(lane.laneId, { tempoRatio: fit.stretch, offsetSeconds: Math.max(0, offset), pitchSemitones: lane.pitchSemitones + shift, clips: null, muted: false });
  }
  const swapBass = from.backing.some((l) => l.kind === "bass") && to.backing.some((l) => l.kind === "bass");
  const rise = (start: number, end: number): AutoPoint[] => [{ t: 0, v: 0 }, { t: start, v: 0 }, { t: end, v: 1 }];
  const fall = (start: number, end: number): AutoPoint[] => [{ t: 0, v: 1 }, { t: start, v: 1 }, { t: end, v: 0 }];
  for (const lane of from.lanes) {
    if (leadOf(lane.laneId)) continue;
    const now = draft.lane(lane.laneId);
    if (lane.kind === "vocals") {
      draft.patch(lane.laneId, { automation: { ...now.automation, volume: fall(T + L / 4, mid) } });
      continue;
    }
    const volume = swapBass && lane.kind === "bass" ? fall(mid - 0.03, mid) : fall(mid, T + L);
    draft.patch(lane.laneId, { automation: { ...now.automation, volume, filter: [{ t: 0, v: 1 }, { t: mid, v: 1 }, { t: T + L, v: 0.25 }] } });
    // Nothing of it left after the blend (unless tracks are kept whole).
    if (!session.options.keepWhole) {
      const clips = trimAfter(draft.lane(lane.laneId), T + L + 0.05);
      if (clips) draft.patch(lane.laneId, { clips });
    }
  }
  for (const lane of to.lanes) {
    if (leadOf(lane.laneId)) continue;
    const now = draft.lane(lane.laneId);
    const volume =
      lane.kind === "vocals" ? rise(mid, mid + bar) : swapBass && lane.kind === "bass" ? rise(mid - 0.03, mid) : lane.kind === "beat" ? rise(T, mid) : rise(T, T + L / 4);
    draft.patch(lane.laneId, { automation: { ...now.automation, volume, filter: undefined } });
  }
  draft.lines.unshift(
    `“${songName(to)}” starts on bar ${at + 1} of “${songName(from)}” (${clock(T)}), at ${target.toFixed(0)} BPM${shift ? `, ${shift > 0 ? "+" : ""}${shift} st into its key` : ""}`,
    swapBass
      ? `Over ${length} bars: its drums and melody come in first, the bass lines swap at ${clock(mid)}, “${songName(from)}” closes and fades`
      : `Over ${length} bars: it rises in while “${songName(from)}”'s vocal bows out, then “${songName(from)}” closes and fades by ${clock(T + L)}`
  );
  return draft.idea({
    id: `mash-blend:${from.id}:${to.id}`,
    kind: "idea",
    role: "beatmaker",
    icon: "disc-3",
    title: `DJ blend: ${songName(from)} → ${songName(to)}`,
    short: `${length} bars mixing one song into the next`,
    why: `Like a DJ: “${songName(to)}” is matched to “${songName(from)}”'s speed and key and comes in on its bar line ${length} bars before the end — ${swapBass ? "drums and melody first, then the bass lines swap half-way" : "rising in"} — while “${songName(from)}” filters out and fades.`,
    listenAt: Math.max(0, T - 2 * bar),
  });
}

// --- A new song from everything -----------------------------------------------------------
//
// Every song in the mix made into one new song (see newSong.ts for the
// plan): each vocal's sections and each beat's bars, from what was heard
// when the songs were matched pair by pair (Session.pairs), planned into
// intro → verses → choruses on drops → bridge → final chorus → outro, then
// laid out here: each beat cut on bar lines at the new song's tempo and
// key, each vocal's sections placed phrase by phrase on the new song's bars.

export const NEW_SONG_ID = "new-song";

/** A vocal's sections as the plan needs them: length, loudness, notes, whether it's a chorus, its first line. */
function sectionsForPlan(pair: PairContext, lane: StudioLane): NsSection[] {
  const { heard, vocalAnalysis: a } = pair;
  const lines = stemLyrics(lane);
  const counts = new Map<string, number>();
  for (const l of lines) counts.set(lineKey(l.text), (counts.get(lineKey(l.text)) ?? 0) + 1);
  const raw = heard.sections.map((section, index) => {
    let energy = 0;
    let frames = 0;
    const chroma = new Array<number>(12).fill(0);
    for (const p of section.phrases) {
      for (let i = Math.floor(p.start * a.onsetRate); i < p.end * a.onsetRate && i < a.energy.length; i++) {
        energy += a.energy[i];
        frames++;
      }
      for (let f = Math.floor(p.start * a.chromaRate); f < p.end * a.chromaRate && f * 12 + 11 < a.chroma.length; f++) {
        for (let k = 0; k < 12; k++) chroma[k] += a.chroma[f * 12 + k];
      }
    }
    const first = section.phrases[0]?.start ?? 0;
    const last = section.phrases[section.phrases.length - 1]?.end ?? first;
    const sung = lines.filter((l) => l.at >= first - 0.6 && l.at < last);
    const repeated = sung.filter((l) => (counts.get(lineKey(l.text)) ?? 0) >= 2).length;
    return {
      index,
      bars: Math.max(1, Math.ceil(section.end - section.start - 0.01)),
      energy: frames ? energy / frames : 0,
      chroma,
      lyricChorus: sung.length >= 2 ? repeated / sung.length >= 0.5 : null,
      line: sung[0]?.text,
    };
  });
  const loudest = Math.max(...raw.map((r) => r.energy), 1e-9);
  const median = [...raw].map((r) => r.energy).sort((x, y) => x - y)[Math.floor(raw.length / 2)] ?? 0;
  const byLyrics = raw.some((r) => r.lyricChorus !== null);
  return raw.map((r) => ({
    index: r.index,
    bars: r.bars,
    energy: r.energy / loudest,
    chroma: r.chroma,
    line: r.line,
    // A chorus: its lines come back (the lyrics, when they're timed) — else its notes do, at full voice.
    chorus: byLyrics
      ? r.lyricChorus === true
      : r.energy >= median && raw.some((o) => o !== r && o.energy >= median * 0.8 && chromaMatch(o.chroma, r.chroma) >= 0.92),
  }));
}

/** The pair a vocal (or a beat) was heard in: with its own song's other half first, else any. */
function pairWith(session: Session, vocal: StudioLane | null, beat: StudioLane | null): PairContext | null {
  for (const [key, pair] of session.pairs ?? []) {
    const [v, b] = key.split("|");
    if ((!vocal || v === vocal.laneId) && (!beat || b === beat.laneId)) return pair;
  }
  return null;
}

/** What the plan is made from: each song's lead vocal and main beat, with the pair each was heard in. */
function newSongInput(session: Session, songs: MixSong[], spineId?: string) {
  const vocals: { input: NsVocal; lane: StudioLane; pair: PairContext; song: MixSong }[] = [];
  const beats: { input: NsBeat; lane: StudioLane; pair: PairContext; song: MixSong }[] = [];
  for (const song of songs) {
    const vocal = song.vocals[0];
    const beat = mainBacking(song);
    if (vocal) {
      const spine = spineId ? draftLane(session, spineId) : null;
      const pair = (spine && pairWith(session, vocal, spine)) ?? (beat && pairWith(session, vocal, beat)) ?? pairWith(session, vocal, null);
      if (pair?.heard.sections.length) {
        // Sung over its own beat, a vocal is in that beat's key — read more surely from a whole beat than from a voice.
        const own = beat ? pairWith(session, vocal, beat) ?? pairWith(session, null, beat) : null;
        vocals.push({
          input: { id: vocal.laneId, song: songName(song), bpm: pair.reading, key: own?.beatKey ?? pair.vocalKey, sections: sectionsForPlan(pair, vocal) },
          lane: vocal,
          pair,
          song,
        });
      }
    }
    if (beat) {
      const pair = pairWith(session, null, beat);
      if (pair) {
        const { structure } = pair;
        beats.push({
          input: { id: beat.laneId, song: songName(song), bpm: pair.beatBpm, key: pair.beatKey, introBars: structure.introBars, endBar: structure.endBar, barEnergy: structure.barEnergy },
          lane: beat,
          pair,
          song,
        });
      }
    }
  }
  return { vocals, beats };
}

function draftLane(session: Session, id: string) {
  return session.lanes.find((l) => l.laneId === id) ?? null;
}

/** Cuts land this long before the bar line, so a clip's fade-in is over when the kick lands. */
const NEW_SONG_CUT = 0.012;

/** A new song from every song in the mix — null with fewer than two songs, or nothing usable. */
export function newSongIdea(session: Session): Idea | null {
  const songs = mashableSongs(session.lanes).slice(0, 4);
  if (songs.length < 2) return null;
  const tweaks = session.options.newSong ?? {};
  let input = newSongInput(session, songs);
  let plan: NsPlan;
  try {
    plan = planNewSong({ vocals: input.vocals.map((v) => v.input), beats: input.beats.map((b) => b.input), tweaks });
    // The vocals heard again against the spine, so their bars are counted at its tempo (half or double time settled).
    const spine = plan.slots.find((s) => s.name === "Intro")?.beat?.id;
    if (spine) {
      input = newSongInput(session, songs, spine);
      plan = planNewSong({ vocals: input.vocals.map((v) => v.input), beats: input.beats.map((b) => b.input), tweaks });
    }
  } catch {
    return null;
  }

  const draft = new Draft(session);
  draft.projectBpm = plan.bpm;
  const bar = draft.bar;
  const partOf = (id: string) => plan.parts.find((p) => p.id === id);

  // --- The beats: each cut on bar lines, at the new tempo, in the new key ---
  const playing = new Set<string>();
  for (const b of input.beats) {
    const part = partOf(b.lane.laneId);
    const slots = plan.slots.filter((s) => s.beat?.id === b.lane.laneId);
    if (!part?.used || !slots.length) continue;
    const { structure, beatBpm } = b.pair;
    const ratio = part.speed;
    // Bars of the new song per bar of this beat: 2 for a beat counted at half time.
    const per = Math.max(0.25, Math.round(((240 / beatBpm / ratio) / bar) * 4) / 4);
    const src = (n: number) => structure.grid.time(structure.downbeat + 4 * n);
    const body = { from: Math.max(0, Math.min(structure.introBars, structure.endBar - 8)), to: structure.endBar };
    const clips: LaneClip[] = [];
    for (const slot of slots) {
      // The bar before a drop: the beat stops, a breath of silence.
      let left = (slot.bars - (slot.build ? 1 : 0)) / per;
      let at = slot.start * bar;
      let from = slot.beat!.fromBar;
      while (left > 0.01) {
        if (from >= body.to) from = body.from;
        const run = Math.min(left, body.to - from);
        clips.push({ from: Math.max(0, src(from) - NEW_SONG_CUT), to: src(from + run) - NEW_SONG_CUT, at: Math.max(0, at - NEW_SONG_CUT) * ratio, label: slot.label });
        at += run * per * bar;
        left -= run;
        from += run;
      }
    }
    // The song's other lines (its drums, bass and melody) play the same cuts.
    for (const lane of b.song.backing) {
      draft.patch(lane.laneId, {
        tempoRatio: ratio,
        offsetSeconds: 0,
        pitchSemitones: lane.kind === "drums" ? 0 : part.semitones,
        clips: clips.map((c) => ({ ...c })),
        muted: false,
      });
      playing.add(lane.laneId);
    }
  }

  // --- The vocals: each section placed phrase by phrase on the new song's bars ---
  const timeline = steadyStructure(plan.bpm, plan.bars + 8);
  for (const v of input.vocals) {
    const part = partOf(v.lane.laneId);
    const placements = plan.slots.flatMap((slot) => slot.vocals.filter((x) => x.id === v.lane.laneId).map((x) => ({ slot, x })));
    if (!part?.used || !placements.length) continue;
    const { heard } = v.pair;
    // One section per placement, cut to the bars it has — whole lines only.
    const sections = placements.map(({ x }) => {
      const section = heard.sections[x.section];
      const phrases = section.phrases.filter((p) => p.bar - section.bar + (p.endBeat - p.startBeat + p.inBeats) / 4 <= x.bars + 0.25);
      return { ...section, phrases: phrases.length ? phrases : section.phrases.slice(0, 1) };
    });
    const ratio = plan.bpm / v.pair.reading;
    const placed = placeVocal(
      { analysis: v.pair.vocalAnalysis, bpm: v.pair.reading, tempoRatio: ratio, offsetSeconds: 0, title: songName(v.song), duration: v.lane.originalDuration, guide: v.pair.guide ?? undefined },
      { analysis: { ...v.pair.beatAnalysis, onsets: new Float32Array(1), lowOnsets: new Float32Array(1) }, bpm: plan.bpm, tempoRatio: 1, offsetSeconds: 0, title: "the new song", duration: plan.seconds },
      timeline,
      { ...heard, sections },
      placements.map(({ slot, x }, i) => ({ section: i, bar: slot.start + x.at })),
      0,
      placements.map(({ slot }) => slot.label)
    );
    if (!placed) continue;
    draft.patch(v.lane.laneId, { tempoRatio: ratio, pitchSemitones: part.semitones, offsetSeconds: placed.offsetSeconds, clips: placed.clips, muted: false });
    playing.add(v.lane.laneId);
  }
  if (![...playing].some((id) => draft.lane(id).kind === "vocals")) return null;
  keepOnly(draft, (lane) => playing.has(lane.laneId));
  // One lyric sheet for the new song: each singer's timed lines, at every place they're sung now.
  const sheet = linesInEveryPlay(input.vocals.filter((v) => playing.has(v.lane.laneId)).map((v) => ({ lane: draft.lane(v.lane.laneId), lines: stemLyrics(v.lane) })));

  const clockAt = (b: number) => clock(b * bar);
  draft.lines.push(
    `${Math.round(plan.seconds / 60)}:${String(Math.round(plan.seconds % 60)).padStart(2, "0")} at ${Math.round(plan.bpm)} BPM${plan.key ? ` in ${keyLabel(plan.key)}` : ""}, from ${songs.length} songs`,
    ...plan.notes,
    ...plan.slots.map((s) => `${clockAt(s.start)} ${s.label}: ${s.why}`)
  );
  const firstDrop = plan.slots.find((s) => s.drop);
  const singers = new Set(plan.slots.flatMap((s) => s.vocals.map((x) => x.id))).size;
  const lineOf = new Map(input.vocals.map((v) => [v.lane.laneId, v.input.sections]));
  const idea = draft.idea({
    id: NEW_SONG_ID,
    kind: "idea",
    role: "remixer",
    icon: "sparkles",
    title: "A new song from everything",
    short: `${singers} singer${singers === 1 ? "" : "s"}, one song: verses, drops, a bridge and a final chorus`,
    why: `Every song in the mix heard and made into one: one tempo and key, choruses on the drops, verses passed round the singers, beats changing on 8- and 16-bar lines with a breath before each drop. Each part says why below.`,
    listenAt: firstDrop ? Math.max(0, (firstDrop.start - 4) * bar) : 0,
  });
  idea.song = {
    plan,
    names: Object.fromEntries([...input.vocals, ...input.beats].map((x) => [x.lane.laneId, songName(x.song)])),
    lines: Object.fromEntries(plan.slots.map((s, i) => [i, s.vocals.map((x) => lineOf.get(x.id)?.find((sec) => sec.index === x.section)?.line ?? "").filter(Boolean)[0] ?? ""])),
    sheet,
  };
  return idea;
}

/** Every way of playing the songs in the mix together. */
function mashupIdeas(session: Session): Idea[] {
  const songs = mashableSongs(session.lanes).slice(0, 3);
  if (songs.length < 2) return [];
  const ideas: Idea[] = [];
  // One that can't be worked out (a pair that didn't match well) never takes the others with it.
  const add = (make: () => Idea | null) => {
    try {
      const idea = make();
      if (idea) ideas.push(idea);
    } catch {
      // left out
    }
  };
  for (const a of songs) {
    for (const b of songs) {
      if (a === b || !a.vocals.length || !b.backing.length) continue;
      add(() => swapIdea(session, a, b));
      add(() => duetIdea(session, a, b));
    }
  }
  for (const a of songs) for (const b of songs) if (a !== b) add(() => blendIdea(session, a, b));
  add(() => newSongIdea(session));
  return ideas;
}

type IdeaSource = (session: Session) => Idea[];

/** Every family of ideas, in the order they're listed. */
const SOURCES: IdeaSource[] = [
  (session) => {
    const auto = makeItGood(session);
    return auto ? [auto] : [];
  },
  syncTemplateIdeas,
  fixIdeas,
  fullRemixIdeas,
  speedStyleIdeas,
  momentIdeas,
  rhythmIdeas,
  layerIdeas,
  (session) => (session.pair ? arrangementIdeas(session) : []),
  soundIdeas,
  mashupIdeas,
];

/**
 * Which family made each idea (ids are stable), so one idea can be worked
 * out again on its own — not every idea the studio has, every time.
 */
const sourceOf = new Map<string, IdeaSource>();

/** All the studio's ideas for the session — each kind with those suiting the chosen vibe first. */
/** `session` with nothing said about a pair when its vocal or beat has left the mix (a beat swapped for its parts, say). */
function presentPair(session: Session): Session {
  return session.pair && !(session.vocal && session.beat) ? { ...session, pair: null, drop: null } : session;
}

export function studioIdeas(heard: Session): Idea[] {
  const session = presentPair(heard);
  const all = SOURCES.flatMap((source) => {
    const ideas = source(session);
    for (const idea of ideas) sourceOf.set(idea.id, source);
    return ideas;
  });
  return rankIdeas(
    all.map((idea) => wholeIfAsked(session, idea)).filter((idea): idea is Idea => !!idea),
    session.options.vibe
  );
}

const KIND_ORDER: Record<IdeaKind, number> = { auto: 0, sync: 1, fix: 2, full: 3, moment: 4, idea: 5 };

export function rankIdeas(ideas: Idea[], vibe: Vibe): Idea[] {
  const fits = (i: Idea) => (vibe !== "any" && i.vibes.includes(vibe) ? 0 : 1);
  return ideas
    .map((idea, index) => ({ idea, index }))
    .sort((a, b) => KIND_ORDER[a.idea.kind] - KIND_ORDER[b.idea.kind] || fits(a.idea) - fits(b.idea) || a.index - b.index)
    .map((x) => x.idea);
}

const SYNC_ID = "beatmaker-sync";

/**
 * With more than one beat or vocal, every lane locked to one tempo and
 * grid — the classic one-click AI Match. Slower (it listens to every lane).
 */
export async function syncEverythingIdea(session: Session): Promise<Idea | null> {
  if (session.lanes.length < 3 && session.pair) return null;
  const { plans } = await suggestMatches({ tempo: true, arrange: true, levels: false, fx: false });
  const plan = plans[0];
  if (!plan) return null;
  const draft = new Draft(session);
  for (const [id, patch] of Object.entries(plan.patches)) {
    const { volume: _volume, fx: _fx, ...timing } = patch;
    void _volume;
    void _fx;
    draft.patch(id, timing);
  }
  draft.projectBpm = plan.projectBpm;
  draft.lines.push(...plan.lines.filter((l) => !/level|chain|dipped/.test(l)));
  return wholeIfAsked(session, draft.idea({
    id: SYNC_ID,
    kind: "fix",
    role: "beatmaker",
    icon: "link",
    title: `Lock every lane to ${plan.projectBpm.toFixed(0)} BPM`,
    short: "Every lane at one speed, on one grid",
    why: `${plan.title}: every lane stretched to one speed, the beat's bars lined up and each vocal laid line by line.`,
    listenAt: 0,
  }));
}

/**
 * `idea` worked out again for `session` (the mix with other ideas already
 * on it, when they're combined). Null when it no longer makes sense there.
 */
export function recompileIdea(idea: Idea, heard: Session): Idea | null {
  const session = presentPair(heard);
  // Locking every lane to one tempo sets all their timing outright: it holds
  // (kept whole if the person has asked for that since).
  if (idea.id === SYNC_ID) return wholeIfAsked(session, idea);
  if (idea.id.startsWith("fix:")) return mixFix(session, fixesOf(idea));
  // Another idea may have put the parts in already: then there's nothing left for this one to do.
  if (idea.id === PARTS_ID) return partsIdea(session);
  const source = sourceOf.get(idea.id);
  if (!source) return studioIdeas(session).find((i) => i.id === idea.id) ?? null;
  const again = source(session).find((i) => i.id === idea.id);
  return again ? wholeIfAsked(session, again) : null;
}

/** The ideas worked out again for `session` (the mix after the person changed it, or new options). */
export function reworkIdeas(session: Session, ideas: Idea[]): Idea[] {
  const locked = ideas.filter((idea) => idea.id === SYNC_ID).map((idea) => wholeIfAsked(session, idea));
  return [...studioIdeas(session), ...locked.filter((idea): idea is Idea => !!idea)];
}

// --- Applying --------------------------------------------------------------------------------

/** Whether every lane the idea was made for is still here, playing the same stem. */
export function ideaFits(idea: Idea, lanes: StudioLane[]) {
  const { add = [], remove = [] } = idea.lanes ?? {};
  if (!remove.every((id) => lanes.some((l) => l.laneId === id))) return false;
  const after = [...lanes.filter((l) => !remove.includes(l.laneId)), ...add];
  return Object.keys(idea.patches).every((id) => {
    const lane = after.find((l) => l.laneId === id);
    return !!lane && lane.stemId === idea.stems[id];
  });
}

/** Whether two ideas can be on at once: they touch different things. */
/**
 * What slot an idea fills, when only one of its kind can be on: a sound
 * (mix recipe), or the Mix check's fixes (merged into one idea, or all of
 * them as Make it sound good). Null for
 * ideas that stack freely (moments, layers…).
 */
function slotOf(idea: Idea): string | null {
  // Make it sound good is every fix at once: it and the Mix check's fixes take each other's place.
  if (idea.id.startsWith("fix:") || idea.id === AUTO_ID) return "fix";
  if (idea.id.startsWith("sound-")) return "sound";
  // One feeling at a time: "underwater" takes the place of "dreamy" (assistant/vibes.ts).
  if (idea.id.startsWith("vibe-")) return "vibe";
  return null;
}

/**
 * Whether two ideas can be on at once. Ideas stack like layers in a DAW —
 * each worked out on top of the ones before, the later one winning where
 * they set the same knob — so choosing one never throws the others away.
 * Only the same kind of choice replaces the last: one timing (a sync
 * template, a style, Make it sound good, a song shape — they all place
 * the vocal), one sound, one set of fixes.
 */
export function compatible(a: Idea, b: Idea) {
  if (a.id === b.id) return false;
  const slot = slotOf(a);
  if (slot && slot === slotOf(b)) return false;
  // Hands-on changes go on top of whatever is on.
  if (a.edits || b.edits) return true;
  const timing = (i: Idea) => i.aspects.includes("arrangement") || i.aspects.includes("tempo");
  return !(timing(a) && timing(b));
}

// --- Mix check ---------------------------------------------------------------------------------

export type CheckStatus = "good" | "warn" | "bad";

export type Check = {
  id: string;
  icon: IconName;
  label: string;
  status: CheckStatus;
  /** What's going on, in plain words. */
  text: string;
  /** What fixes it (see mixFix). */
  fix?: FixId;
};

/** What each fix is called in the Mix check — one name for all the checks it fixes. */
export const FIX_LABEL: Record<FixId, string> = {
  sync: "Speed & timing",
  key: "Key",
  length: "Ending",
  balance: "Volume",
};

/**
 * The Mix check's checks gathered by the fix that sorts them out: speed,
 * timing and the other lanes all come right with one fix ("sync"), so
 * they're one row with one Fix — never three buttons where pressing one
 * makes the other two vanish. Checks no fix can sort out (how natural it
 * sounds) are rows of their own. Its status is its worst check's; in the
 * order first found.
 */
export type FixGroup = { id: string; fix: FixId | null; label: string; status: CheckStatus; checks: Check[] };

const SEVERITY: Record<CheckStatus, number> = { good: 0, warn: 1, bad: 2 };

export function fixGroups(checks: Check[]): FixGroup[] {
  const groups: FixGroup[] = [];
  for (const check of checks) {
    const group = check.fix && groups.find((g) => g.fix === check.fix);
    if (group) {
      group.checks.push(check);
      if (SEVERITY[check.status] > SEVERITY[group.status]) group.status = check.status;
    } else {
      groups.push({ id: check.fix ?? check.id, fix: check.fix ?? null, label: check.fix ? FIX_LABEL[check.fix] : check.label, status: check.status, checks: [check] });
    }
  }
  return groups;
}

/**
 * What's wrong with the mix right now, in plain words, each with the idea
 * that fixes it: speed, timing, key, volume, how the two end. Only real
 * problems — how the vocal should sound is the person's taste. Read from `lanes` as they are (an idea being tried included),
 * with what the session heard.
 */
export function checkMix(session: Session, lanes: StudioLane[]): Check[] {
  const checks: Check[] = [];
  const { pair } = session;
  const find = (lane: StudioLane | null) => (lane && lanes.find((l) => l.laneId === lane.laneId)) ?? null;
  const vocal = find(session.vocal);
  // With the beat swapped for its parts (a drop being tried), its drums stand in for it.
  const beat =
    find(session.beat) ??
    (session.beat && (lanes.find((l) => l.laneId === `${session.beat!.laneId}~drums`) ?? lanes.find((l) => l.laneId.startsWith(`${session.beat!.laneId}~`)))) ??
    null;
  const vocals = lanes.filter((l) => l.kind === "vocals");
  const backing = lanes.filter((l) => isBacking(l.kind));

  if (pair && vocal && beat) {
    const vocalBpm = pair.reading * vocal.tempoRatio;
    const beatBpm = pair.beatBpm * beat.tempoRatio;
    const off = Math.abs(Math.log(vocalBpm / beatBpm));
    const arranged = !!vocal.clips?.length;
    checks.push({
      id: "speed",
      icon: "timer",
      label: "Speed",
      status: off < 0.012 ? "good" : off < 0.04 ? "warn" : "bad",
      text:
        off < 0.012
          ? `Vocal and beat move at the same speed (${beatBpm.toFixed(0)} BPM)`
          : `Vocal at ${vocalBpm.toFixed(0)} BPM, beat at ${beatBpm.toFixed(0)} BPM — they ${off < 0.04 ? "slowly drift apart" : "fight each other"}`,
      fix: "sync",
    });
    checks.push({
      id: "timing",
      icon: "puzzle",
      label: "On the beat",
      status: off >= 0.012 ? "bad" : arranged || session.options.keepWhole ? "good" : "warn",
      text:
        off >= 0.012
          ? "The lines can't land on the beat until the speeds match"
          : arranged
            ? "Every vocal line sits on the beat's bars"
            : session.options.keepWhole
              ? "Kept whole, as you asked — it starts on the beat and plays as sung"
              : "The vocal is one long take — its lines may not land on the beat",
      fix: "sync",
    });
    const { vocalKey, beatKey } = keysNow(pair, vocal, beat);
    const fit = keyFit(vocalKey, beatKey);
    // Measured when the vocal has a melody: its notes against the beat's chords, where they land now.
    const scan = harmonyOf(session, { vocal, beat });
    if (scan) {
      const status = harmonyStatus(scan.now);
      const advice = adviseShift(scan);
      const part = keyStretch(session, lanes);
      const partNote = part ? ` · rubs most at ${clock(part.start)}–${clock(part.end)} (${st(part.shift)} there fixes it)` : "";
      checks.push({
        id: "key",
        icon: "music",
        label: "Key",
        status,
        text:
          status === "good"
            ? `In tune — ${share(scan.now.inChord)} of the sung notes sit in the beat's chords (${keyLabel(vocalKey)} over ${keyLabel(beatKey)})${partNote}`
            : `Only ${share(scan.now.inChord)} of the sung notes sit in the beat's chords — ${status === "bad" ? "notes sound wrong together" : "some lines rub"}${
                advice.shift ? ` (${st(advice.shift)} on the vocal gets ${share(advice.best.inChord)})` : ""
              }${partNote}`,
        fix: "key",
      });
    } else {
      checks.push({
        id: "key",
        icon: "music",
        label: "Key",
        status: fit === "clash" ? "bad" : fit === "far" ? "warn" : "good",
        text:
          fit === "clash"
            ? `The keys clash (${keyLabel(vocalKey)} over ${keyLabel(beatKey)}) — notes sound wrong together`
            : fit === "far"
              ? `The keys rub a little (${keyLabel(vocalKey)} over ${keyLabel(beatKey)})`
              : `In tune together (${keyLabel(vocalKey)} over ${keyLabel(beatKey)})`,
        fix: "key",
      });
    }

    // Stretched or re-keyed far, any voice starts to sound processed.
    const bend = Math.max(Math.abs(Math.log(vocal.tempoRatio)), Math.abs(Math.log(beat.tempoRatio)));
    const pitchBend = Math.abs(vocal.pitchSemitones);
    if (bend > Math.log(1.1) || pitchBend > 3) {
      const which = Math.abs(Math.log(vocal.tempoRatio)) >= Math.abs(Math.log(beat.tempoRatio)) ? "vocal" : "beat";
      const ratio = which === "vocal" ? vocal.tempoRatio : beat.tempoRatio;
      checks.push({
        id: "natural",
        icon: "mic",
        label: "Natural sound",
        status: bend > Math.log(1.22) || pitchBend > 5 ? "bad" : "warn",
        text: [
          bend > Math.log(1.1) ? `The ${which} plays ${share(Math.abs(ratio - 1))} ${ratio > 1 ? "faster" : "slower"} than recorded` : "",
          pitchBend > 3 ? `the vocal is ${st(vocal.pitchSemitones)} from how it was sung` : "",
        ]
          .filter(Boolean)
          .join(", and ")
          .concat(" — it can start to sound processed. “Meet halfway” bends both less, or pick a beat closer in tempo and key."),
      });
    }
  }

  if (vocal && backing.length) {
    const ref = beat ?? backing[0];
    const vl = session.analyses.get(vocal.laneId)?.loudness ?? 0;
    // The beat as it plays: every line of its recording together. Parts swapped in carry the beat's level, so the beat's loudness still applies.
    const played = playedLoudness(session, recordingOf(lanes, ref));
    const bl = played > 0 ? played : (session.beat ? session.analyses.get(session.beat.laneId)?.loudness ?? 0 : 0) * ref.volume;
    const heardDb = heardBalance(session, lanes, vocal, ref);
    if (heardDb !== null) {
      checks.push({
        id: "volume",
        icon: "volume-2",
        label: "Volume",
        status: heardDb < -6 || heardDb > 7 ? "bad" : heardDb < -2.5 || heardDb > 3.5 ? "warn" : "good",
        text:
          heardDb < -2.5
            ? `The vocal is buried under the beat (${Math.abs(heardDb).toFixed(1)} dB under where records put it)`
            : heardDb > 3.5
              ? `The vocal is much louder than the beat (${heardDb.toFixed(1)} dB over where records put it)`
              : "Vocal and beat are balanced, as heard",
        fix: "balance",
      });
    } else if (vl > 0 && bl > 0) {
      const ratio = (vl * vocal.volume) / bl / VOCAL_LIFT;
      checks.push({
        id: "volume",
        icon: "volume-2",
        label: "Volume",
        status: ratio < 0.5 || ratio > 2.2 ? "bad" : ratio < 0.75 || ratio > 1.5 ? "warn" : "good",
        text: ratio < 0.75 ? "The vocal is buried under the beat" : ratio > 1.5 ? "The vocal is much louder than the beat" : "Vocal and beat are balanced",
        fix: "balance",
      });
    }
  }

  // Every other lane (another beat, another vocal, the beat's parts) at the same speed.
  {
    const ref = beat ?? backing.find((l) => l.bpm) ?? null;
    const refBpm = ref?.bpm ? (pair && ref.laneId === beat?.laneId ? pair.beatBpm : ref.bpm) * ref.tempoRatio : null;
    // The beat's own parts and a vocal's layers move with it anyway: only other songs are worth checking.
    const companion = (l: StudioLane) => !!ref && (l.laneId.startsWith(`${ref.laneId}~`) || sameSong(l, ref) || (!!vocal && sameSong(l, vocal)));
    const others = lanes.filter((l) => l.bpm && l.laneId !== ref?.laneId && l.laneId !== vocal?.laneId && !leadOf(l.laneId) && !companion(l));
    if (refBpm && others.length) {
      const off = others.filter((l) => {
        const fit = tempoFit(refBpm, l.bpm! * l.tempoRatio);
        return !fit || Math.abs(Math.log(fit.stretch)) > 0.012;
      });
      checks.push(
        off.length
          ? {
              id: "lanes",
              icon: "link",
              label: "Every lane",
              status: "bad",
              text: `${off.length === 1 ? `“${laneName(off[0])}” plays` : `${off.length} lanes play`} at another speed than the beat (${refBpm.toFixed(0)} BPM)`,
              fix: "sync",
            }
          : { id: "lanes", icon: "link", label: "Every lane", status: "good", text: `All ${others.length + 1 + (vocal && vocal.laneId !== ref?.laneId ? 1 : 0)} lanes move at one speed` }
      );
    }
  }

  if (vocals.length && backing.length) {
    const bar = beatLength(session.projectBpm) * 4;
    const vEnd = Math.max(...vocals.map(endOf));
    const bEnd = Math.max(...backing.map(endOf));
    checks.push(
      vEnd > bEnd + bar
        ? {
            id: "length",
            icon: "flag",
            label: "Ending",
            status: "bad",
            text: session.options.keepWhole
              ? "The vocal keeps singing after the beat stops — fixing it means looping the beat, so switch Cutting to “Cut into lines”"
              : "The vocal keeps singing after the beat stops",
            fix: "length",
          }
        : bEnd - vEnd > 8 * bar
          ? { id: "length", icon: "flag", label: "Ending", status: "warn", text: `The beat plays on for ${Math.round((bEnd - vEnd) / bar)} bars after the singing ends`, fix: "length" }
          : { id: "length", icon: "flag", label: "Ending", status: "good", text: "Vocal and beat end together" }
    );
  }
  return checks;
}
