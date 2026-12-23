import type { Idea } from "../aiIdeas";
import { LOUDNESS_TARGETS, type MasterResult } from "../mixEngineer";
import { num, say, type Say } from "./words";

/** The mastering as an idea to try, with a switch like any other. */
export const MASTERING_ID = "ask:master";

export type Master = (target: "streaming" | "loud") => Promise<{ idea: Idea; name: Say; text: Say }>;

/** Masters the mix as it is now to a loudness target, by measuring it. */
export function mastered(done: MasterResult): Awaited<ReturnType<Master>> {
  const [from, to, aim] = [done.before.lufs, done.after.lufs, done.target.lufs].map((x) => num(x, 1));
  const name = say(`Mastered for ${done.target.id === "loud" ? "the club" : "streaming"}`, done.target.id === "loud" ? "مسترینگ برای کلاب" : "مسترینگ برای پخش آنلاین");
  const short = done.short ? say(" Any louder and it would be squashed.", " بلندتر از این له می‌شه.") : say("", "");
  return {
    idea: {
      id: MASTERING_ID, role: "engineer", kind: "idea", icon: "target", title: name.en, short: `${from.en} → ${to.en} LUFS on its loudest part`, why: "Measured on its loudest 20 seconds, set, and measured again.", lines: done.notes, patches: {}, aspects: ["effects"], vibes: [], stems: {}, edits: [{ master: done.master }],
    },
    name,
    text: say(`${name.en}: its loudest part went from ${from.en} to ${to.en} LUFS (whole-song target ${aim.en}).${short.en}`, `${name.fa}: بلندی قسمت اوجش از ${from.fa} به ${to.fa} LUFS رسید (هدف کل آهنگ ${aim.fa}).${short.fa}`),
  };
}

export const masterMix: Master = async (id) => {
  const { measureMaster } = await import("../autoMaster");
  return mastered(await measureMaster(LOUDNESS_TARGETS.find((t) => t.id === id)!));
};
