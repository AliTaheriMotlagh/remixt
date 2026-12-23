import { compatible, ideaFits, mixSignature, recompileIdea, timingSignature, type Idea, type Session } from "../aiIdeas";
import { lanesWith, scoreMix } from "../mixScore";
import type { StudioLane } from "../studioStore";
import { ideaName } from "./answers";
import { listOf, say, type Say } from "./words";

// The assistant auditioning for you: whole versions of the song — a timing,
// a sound and a moment together — worked out and scored without touching
// the mix, then the best of three different characters to choose between.

export type Version = { id: string; title: Say; what: Say; ideas: Idea[]; score: number };

/** The session as it would be with these lanes. */
function sessionOn(session: Session, lanes: StudioLane[], projectBpm: number): Session {
  const now = (lane: StudioLane | null) => (lane && lanes.find((l) => l.laneId === lane.laneId)) ?? null;
  return { ...session, lanes, projectBpm, vocal: now(session.vocal), beat: now(session.beat), signature: mixSignature(lanes), timing: timingSignature(lanes, projectBpm) };
}

/** `session` with one more idea on it, or null when it doesn't fit there. */
function withIdea(session: Session, idea: Idea, first: boolean): Session | null {
  const made = first ? idea : recompileIdea(idea, session);
  return made && ideaFits(made, session.lanes) ? sessionOn(session, lanesWith(session, made), made.projectBpm ?? session.projectBpm) : null;
}

type Character = { id: string; title: Say; base: string[]; extras: string[][] };

const CHARACTERS: Character[] = [
  { id: "clean", title: say("Clean & true", "تمیز و اصیل"), base: ["auto-good", "sync-perfect", "full-radio", "remixer-radio"], extras: [["sound-pro"], ["moment-dynamics"]] },
  { id: "dance", title: say("Dance floor", "مناسب رقص"), base: ["full-club", "full-festival", "full-hard"], extras: [["moment-big-drop", "parts-drop", "moment-build", "moment-gate"], ["moment-pump"]] },
  { id: "late", title: say("Late night", "آخر شب"), base: ["full-chill", "full-lofi", "full-slowed"], extras: [["layer-double", "layer-fifth"], ["parts-breakdown", "moment-filter"]] },
];

/** An extra may cost the score this much: it's there for the feeling, which the score doesn't hear. */
const WORTH_IT = 4;

/** The best version of each character, best score first. `rest` runs between them, so the page stays alive. */
export async function versions(session: Session, ideas: Idea[], rest: () => Promise<void> = async () => {}): Promise<Version[]> {
  const found: Version[] = [];
  const idea = (id: string) => ideas.find((i) => i.id === id && ideaFits(i, session.lanes));
  for (const c of CHARACTERS) {
    await rest();
    const bases = c.base
      .map(idea)
      .filter((i): i is Idea => !!i)
      .map((i) => ({ i, on: withIdea(session, i, true) }))
      .filter((b): b is { i: Idea; on: Session } => !!b.on)
      .map((b) => ({ ...b, score: scoreMix(b.on, b.on.lanes).total }))
      .sort((a, b) => b.score - a.score);
    const base = bases[0];
    if (!base) continue;
    const picked = [base.i];
    let { on, score } = base;
    for (const group of c.extras) {
      await rest();
      for (const extra of group.map(idea)) {
        if (!extra || !picked.every((p) => compatible(p, extra))) continue;
        const next = withIdea(on, extra, false);
        const after = next && scoreMix(next, next.lanes).total;
        if (!next || after === null || after < score - WORTH_IT) continue;
        picked.push(extra);
        on = next;
        score = after;
        break;
      }
    }
    found.push({ id: c.id, title: c.title, what: listOf(picked.map(ideaName)), ideas: picked, score });
  }
  return found.sort((a, b) => b.score - a.score);
}
