// A made-up pair of songs the AI producer can really match: a vocal at 110
// BPM with a chorus that comes back twice, over a beat at 120 BPM with a
// quiet intro, a breakdown and a drop. Numbers only, no audio.

import type { StemAnalysis } from "../../src/lib/client/analysis.ts";
import { beatStructure, hearVocal, suggestLayout } from "../../src/lib/client/arrange.ts";
import { findDrop, ideaFits, mixSignature, rebaseSession, studioIdeas, timingSignature, type Idea, type Session } from "../../src/lib/client/aiIdeas.ts";
import { revertTrial, useAiTrial } from "../../src/lib/client/aiTrial.ts";
import { normaliseLane } from "../../src/lib/client/clipEdit.ts";
import type { CoproducerContext } from "../../src/lib/client/coproducerTools.ts";
import type { PairContext } from "../../src/lib/client/pairMatch.ts";
import { resetHistory } from "../../src/lib/client/studioHistory.ts";
import { DEFAULT_FX, useStudioStore, type LoadableStem, type StudioLane } from "../../src/lib/client/studioStore.ts";

const RATE = 86;
const CHROMA_RATE = 5;

export function lane(id: string, kind: StudioLane["kind"], seconds: number, bpm: number, opts: Partial<StudioLane> = {}): StudioLane {
  return normaliseLane({ laneId: id, stemId: `stem-${id}`, kind, trackTitle: id, artistName: "Test", volume: 1, muted: false, solo: false, peaks: [], originalDuration: seconds, duration: seconds, offsetSeconds: 0, bpm, musicalKey: null, pitchSemitones: 0, tempoRatio: 1, fx: { ...DEFAULT_FX }, clips: null, xfade: null, automation: {}, ...opts });
}

/** Bars at `bpm`, each with its own power and note; `sung` leaves a breath at every other bar's end. */
function analysis(bpm: number, bars: { power: number; note: number }[], tonic: number, loudness: number, sung: boolean): StemAnalysis {
  const bar = 240 / bpm;
  const seconds = bars.length * bar + 1;
  const energy = new Float32Array(Math.round(seconds * RATE));
  const onsets = new Float32Array(energy.length);
  const chroma = new Float32Array(Math.round(seconds * CHROMA_RATE) * 12);
  bars.forEach(({ power, note }, i) => {
    const end = (i + 1) * bar - (sung && i % 2 ? 0.45 * bar : 0);
    for (let k = Math.round(i * bar * RATE); k < Math.round(end * RATE); k++) energy[k] = power * loudness ** 2;
    if (power > 0) for (let f = Math.round(i * bar * CHROMA_RATE); f < Math.round(end * CHROMA_RATE) && f * 12 < chroma.length; f++) for (let c = 0; c < 12; c++) chroma[f * 12 + c] = c === note ? 0.67 : 0.03;
  });
  const beats = Array.from({ length: bars.length * 4 + 1 }, (_, i) => (i * 60) / bpm);
  for (const b of beats) onsets[Math.min(onsets.length - 1, Math.round(b * RATE))] = 1;
  const first = bars.findIndex((b) => b.power > 0);
  return { key: { tonic, mode: "minor" }, keyConfidence: 0.8, onsets, lowOnsets: onsets, energy, onsetRate: RATE, entry: first * bar, loudness, bpmEstimate: bpm, chroma, chromaRate: CHROMA_RATE, neural: { beats, downbeats: beats.filter((_, i) => i % 4 === 0) } } as StemAnalysis;
}

const run = (n: number, power: number, notes: number[]) => Array.from({ length: n }, (_, i) => ({ power, note: notes[i % notes.length] }));

/** What the beat's lines come as when its song was split into them. */
const PARTS: LoadableStem[] = (["drums", "bass", "other"] as const).map((kind) => ({ id: `stem-beat-${kind}`, kind, track_title: "beat", artist_name: "Test", peaks_json: "[]", track_duration: 128, track_bpm: 120 }));

export function pairSession({ parts = true } = {}): Session {
  // Verse, chorus, verse, chorus, with four bars of nobody between them.
  const verse = [9, 11, 4, 9];
  const chorus = [0, 5, 7, 2];
  const rest = run(4, 0, [0]);
  const vocalA = analysis(110, [...run(8, 0.4, verse), ...rest, ...run(8, 1, chorus), ...rest, ...run(8, 0.4, verse), ...rest, ...run(8, 1, chorus)], 9, 0.08, true);
  const beatA = analysis(120, [...run(8, 0.15, verse), ...run(16, 0.7, verse), ...run(8, 0.15, verse), ...run(24, 1, chorus), ...run(8, 0.3, verse)], 9, 0.16, false);
  const structure = beatStructure(beatA, 120)!;
  const guide = analysis(110, run(44, 0.8, verse), 9, 0.15, false);
  const heard = hearVocal(vocalA, 110, guide)!;
  const suggestion = suggestLayout(heard, structure);
  const vocal = lane("vocal", "vocals", 97, 110, { trackTitle: "Night Train" });
  const beat = lane("beat", "beat", 129, 120, { trackTitle: "Big Room" });
  const lanes = [vocal, beat];
  const pair: PairContext = {
    vocalLaneId: "vocal",
    beatLaneId: "beat",
    vocalAnalysis: vocalA,
    beatAnalysis: beatA,
    guide,
    beatBpm: 120,
    reading: 110,
    tempos: { beat: { projectBpm: 120, beatRatio: 1, vocalRatio: 120 / 110 }, vocal: { projectBpm: 110, beatRatio: 110 / 120, vocalRatio: 1 }, middle: { projectBpm: 114.9, beatRatio: 114.9 / 120, vocalRatio: 114.9 / 110 } },
    structure,
    heard,
    suggestion,
    full: suggestion.dropped.length ? suggestLayout(heard, structure, Infinity) : suggestion,
    vocalKey: vocalA.key,
    beatKey: beatA.key,
    keys: "compatible (same notes)",
  };
  return { lanes, projectBpm: 120, analyses: new Map([["vocal", vocalA], ["beat", beatA]]), vocal, beat, pair, drop: findDrop(structure), beatParts: parts ? PARTS : [], notes: [], signature: mixSignature(lanes), timing: timingSignature(lanes, 120), options: { vibe: "any" } };
}

/** The Studio with that mix loaded, as the assistant sees it. */
export function studio(options?: { parts?: boolean }): CoproducerContext & { ideas: () => Idea[] } {
  revertTrial();
  useAiTrial.setState({ trial: null });
  const heard = pairSession(options);
  let session = heard;
  useStudioStore.setState({ lanes: session.lanes, projectBpm: 120, duration: 129, playhead: 0, selectedClips: [], selectedLaneIds: [], loopStart: 0, loopEnd: 0, isPlaying: false });
  resetHistory();
  let ideas = studioIdeas(session).filter((i) => ideaFits(i, session.lanes));
  return {
    session: () => session,
    ideas: () => ideas,
    listen: async () => {
      const s = useStudioStore.getState();
      if (!useAiTrial.getState().trial && session.timing !== timingSignature(s.lanes, s.projectBpm)) {
        session = rebaseSession(heard);
        ideas = studioIdeas(session);
      }
      return session;
    },
  };
}
