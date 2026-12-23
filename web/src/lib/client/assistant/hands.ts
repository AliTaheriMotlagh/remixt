import type { IconName } from "@/components/Icon";
import { isBacking } from "@/lib/stemKinds";
import { harmonyOf, leadOf, type HandEdit, type Idea } from "../aiIdeas";
import { aspectsOfEdits } from "../aiTrial";
import { adviseShift } from "../harmony";
import { beatLength, laneName, type LaneFx, type StudioLane } from "../studioStore";
import type { Field, Part } from "./lexicon";
import type { Ask, Size, Target } from "./understand";
import { barOf, forVoice, singing, timesOf, whereIs, type Range, type Stage, type Where } from "./where";
import { bpmOf, count, dbOf, listOf, num, percentOf, say, semitonesOf, type Say } from "./words";

// The assistant's own hands: "a bit louder", "less reverb in the chorus",
// "mute the drums before the drop" as changes to the lanes — each one an
// idea with its own switch. Amounts add up: asked for "more", the same
// change grows; asked for less, it shrinks.

/** The lane a line belongs to: a part an earlier change made a lane of its own counts as the lane it came from. */
const baseId = (id: string) => id.replace(/~sec\d+$/, "");

export const PART_NAME: Record<Part, Say> = {
  vocal: say("vocal", "خواننده"),
  beat: say("beat", "بیت"),
  drums: say("drums", "درام"),
  bassline: say("bassline", "خط بیس"),
  melody: say("melody", "ملودی"),
  layers: say("harmonies", "هارمونی‌ها"),
  all: say("whole song", "کل آهنگ"),
};

const IS_PART: Record<Part, (l: StudioLane) => boolean> = {
  vocal: (l) => l.kind === "vocals" && !leadOf(l.laneId),
  beat: (l) => isBacking(l.kind),
  drums: (l) => l.kind === "drums",
  bassline: (l) => l.kind === "bass",
  melody: (l) => l.kind === "other",
  layers: (l) => !!leadOf(l.laneId),
  all: (l) => !leadOf(l.laneId),
};

/** The lanes a target means, each once. */
export function lanesOf(target: Target, lanes: StudioLane[]): StudioLane[] {
  const picked = lanes.filter((l) => target.lanes.includes(baseId(l.laneId)) || target.parts.some((p) => IS_PART[p](l)));
  const seen = new Set<string>();
  return picked.flatMap((l) => {
    const laneId = baseId(l.laneId);
    if (seen.has(laneId)) return [];
    seen.add(laneId);
    return [l.laneId === laneId ? l : { ...l, laneId }];
  });
}

export function targetName(target: Target, lanes: StudioLane[]): Say {
  const named = target.lanes.map((id) => lanes.find((l) => baseId(l.laneId) === id)).filter((l) => !!l).map((l) => say(`“${laneName(l)}”`, `«${laneName(l)}»`));
  return listOf([...target.parts.map((p) => PART_NAME[p]), ...named]);
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const capital = (s: Say) => say(cap(s.en), s.fa);

/** A change worked out: an idea to try, or why it can't be. */
export type Hand = { idea: Idea; name: Say; note?: Say; at?: number } | { cannot: Say };

type Turn = Extract<Ask, { do: "turn" }>;

/** Steps by size: a little, some, a lot, as much as sounds fine. */
const STEPS: Partial<Record<Field, Record<Size, number>>> = {
  level: { little: 1.5, some: 3, lot: 6, max: 9 },
  bass: { little: 1.5, some: 3, lot: 6, max: 9 },
  mids: { little: 1.5, some: 3, lot: 5, max: 8 },
  treble: { little: 1.5, some: 3, lot: 5, max: 8 },
  reverb: { little: 0.07, some: 0.14, lot: 0.28, max: 0.45 },
  echo: { little: 0.07, some: 0.14, lot: 0.26, max: 0.4 },
  drive: { little: 0.08, some: 0.15, lot: 0.3, max: 0.5 },
  width: { little: 0.15, some: 0.3, lot: 0.5, max: 0.8 },
  pan: { little: 0.25, some: 0.5, lot: 0.8, max: 1 },
  duck: { little: 0.15, some: 0.3, lot: 0.5, max: 0.7 },
  speed: { little: 0.03, some: 0.06, lot: 0.12, max: 0.2 },
  pitch: { little: 1, some: 2, lot: 4, max: 7 },
};

const DEFAULT_PART: Record<Field, Part> = {
  level: "all", speed: "all", pitch: "all", reverb: "vocal", echo: "vocal", treble: "vocal", bass: "beat", mids: "vocal", drive: "beat", width: "beat", pan: "vocal", punch: "beat", duck: "beat", timing: "vocal", fadeIn: "all", fadeOut: "all",
};

const LOOK: Record<Field, { icon: IconName; name: Say }> = {
  level: { icon: "volume-2", name: say("volume", "بلندی") },
  speed: { icon: "timer", name: say("speed", "سرعت") },
  pitch: { icon: "music", name: say("pitch", "پیچ") },
  reverb: { icon: "cloud-fog", name: say("reverb", "ریورب") },
  echo: { icon: "repeat", name: say("echo", "اکو") },
  bass: { icon: "volume-2", name: say("bass", "بیس") },
  mids: { icon: "sliders-horizontal", name: say("mids", "صدای میانی") },
  treble: { icon: "sparkles", name: say("highs", "شفافیت") },
  drive: { icon: "flame", name: say("drive", "درایو") },
  width: { icon: "arrow-left-right", name: say("width", "پهنا") },
  pan: { icon: "arrow-left-right", name: say("left or right", "چپ و راست") },
  punch: { icon: "hammer", name: say("punch", "پانچ") },
  duck: { icon: "waves", name: say("ducking", "داکینگ") },
  timing: { icon: "timer", name: say("timing", "زمان‌بندی") },
  fadeIn: { icon: "trending-up", name: say("fade-in", "فید این") },
  fadeOut: { icon: "waves", name: say("fade-out", "فید اوت") },
};

function handIdea(id: string, icon: IconName, name: Say, edits: HandEdit[], extra: Partial<Idea> = {}): Idea {
  return {
    id, role: "engineer", kind: "idea", icon, title: name.en, short: "What you asked for", why: "You asked the assistant for this.", lines: [name.en], patches: {}, aspects: aspectsOfEdits(edits), vibes: [], stems: {}, edits, ...extra,
  };
}

/** Where a request is heard, or why it can't be. */
export function place(ask: { spans: Turn["spans"] }, stage: Stage, wide = false): Where | null | { cannot: Say } {
  if (!ask.spans.length) return null;
  const where = whereIs(ask.spans, stage, { wide });
  if (where.none) {
    const { heard } = where.none;
    const what = where.name;
    return {
      cannot: heard
        ? say(`I only hear ${heard} ${what.en}${heard > 1 ? "s" : ""} in this song.`, `توی این آهنگ فقط ${num(heard).fa} ${what.fa} می‌شنوم.`)
        : where.none.place === "loop"
          ? say("Nothing is selected: drag a loop on the timeline first.", "چیزی انتخاب نشده؛ اول روی تایم‌لاین یک لوپ بکش.")
          : say(`I can't find the ${what.en} in this mix.`, `${what.fa} رو توی این میکس پیدا نمی‌کنم.`),
    };
  }
  if (!where.ranges.length) return { cannot: say("That's outside the song.", "اونجا بیرون از آهنگه.") };
  return where;
}

const slug = (where: Where | null) => (where ? `:${where.ranges.map((r) => Math.round(r.start)).join("-")}` : "");
const scopeOf = (where: Where) => ({ range: { ...where.ranges[0], label: cap(where.name.en) }, also: where.ranges.slice(1), lanes: null });
const inThere = (name: Say, where: Where | null) => (where ? say(`${name.en} — ${where.name.en}`, `${name.fa}، ${where.name.fa}`) : name);
const started = (where: Where | null, stage: Stage) => (where ? Math.max(0, where.ranges[0].start - barOf(stage)) : undefined);

/** Every change this session's asks have added up to, by idea id (only counted while the idea is still on). */
export type Totals = Map<string, number>;

/** One thing turned up, down or off. `lag`: how late the voice was measured to be, in seconds. */
export function turn(ask: Turn, stage: Stage, totals: Totals, on: Set<string>, lag: number | null = null): Hand {
  const { lanes, session, projectBpm } = stage;
  const { field } = ask;
  const where = place(ask, stage);
  if (where && "cannot" in where) return where;
  const target: Target = ask.target.parts.length || ask.target.lanes.length ? ask.target : { parts: [DEFAULT_PART[field]], lanes: [] };
  const all = target.parts.includes("all");
  const found = lanesOf(target, lanes);
  const who = targetName(target, lanes);
  if (!found.length) return { cannot: say(`The mix has no ${who.en}.`, `توی میکس ${who.fa} نیست.`) };
  const look = LOOK[field];
  const key = all ? "all" : [...target.parts, ...target.lanes].join("+");
  const id = `ask:${field}:${key}${slug(where)}${ask.amount?.to || ask.off ? ":to" : ""}`;
  const at = started(where, stage);
  const amount = ask.amount;
  const before = on.has(id) ? (totals.get(id) ?? 0) : 0;
  const { dir } = ask;
  /** The change in all, with what was asked before. */
  const sum = (step: number) => {
    const total = Math.round((before + step) * 1000) / 1000;
    totals.set(id, total);
    return total;
  };
  const make = (name: Say, edits: HandEdit[], { note, idea = {} }: { note?: Say; idea?: Partial<Idea> } = {}): Hand => {
    if (!edits.length) return { cannot: say("That's already how it is.", "همین الان هم همین‌طوره.") };
    const full = capital(inThere(name, where));
    return { idea: handIdea(id, look.icon, full, edits, { ...idea, ...(at !== undefined ? { listenAt: at } : {}) }), name: full, note, at };
  };
  const more = (x: number) => x > 0;
  const scope = where ? { scope: scopeOf(where) } : {};

  if (field === "speed") {
    if (where) return { cannot: say("Speed only works on the whole song: one part at another speed would break the beat.", "سرعت رو فقط برای کل آهنگ می‌شه عوض کرد؛ یک قسمت با سرعت دیگه ریتم رو به هم می‌ریزه.") };
    const step = STEPS.speed![ask.size];
    const to = amount?.to ? (amount.unit === "bpm" ? amount.value / projectBpm : amount.unit === "percent" ? amount.value / 100 : amount.value) : null;
    const by = amount && !amount.to ? (amount.unit === "bpm" ? amount.value / projectBpm : amount.unit === "times" ? amount.value - 1 : amount.unit === "percent" ? amount.value / 100 : step) : step;
    const speed = to ?? 1 + sum(dir * Math.abs(by));
    if (Math.abs(speed - 1) < 0.002) return { cannot: say("That's already its speed.", "همین الان هم همین سرعته.") };
    if (speed < 0.5 || speed > 2 || lanes.some((l) => l.tempoRatio * speed < 0.5 || l.tempoRatio * speed > 2)) return { cannot: say("That's further than a song can be stretched: between half and double speed is possible.", "این بیشتر از حد کش اومدن آهنگه؛ بین نصف تا دو برابر سرعت می‌شه.") };
    const pct = percentOf(Math.abs(speed - 1));
    const name = amount?.unit === "bpm" && amount.to ? say(`whole song at ${bpmOf(amount.value).en}`, `کل آهنگ با ${bpmOf(amount.value).fa}`) : say(`whole song ${pct.en} ${speed > 1 ? "faster" : "slower"}`, `کل آهنگ ${pct.fa} ${speed > 1 ? "تندتر" : "کندتر"}`);
    return make(name, [{ speed }], { note: !all ? say("Everything moves together, so the voice stays on the beat.", "همه‌چیز با هم عوض می‌شه تا صدا روی بیت بمونه.") : undefined });
  }

  if (field === "timing") {
    if (where) return { cannot: say("I can only move a whole line, not one part of it.", "فقط کل یک خط رو می‌تونم جابه‌جا کنم، نه یک قسمتش رو.") };
    if (all) return { cannot: say("Moving everything together changes nothing. Tell me which line: the vocal or the beat?", "اگه همه با هم جابه‌جا بشن فرقی نمی‌کنه. کدوم خط؟ خواننده یا بیت؟") };
    const beat = beatLength(projectBpm);
    const measured = !amount && (ask.size === "little" || ask.size === "some") && lag && Math.sign(-lag) === dir ? Math.abs(lag) : null;
    const seconds = amount ? Math.abs(amount.value) * (amount.unit === "beats" ? beat : amount.unit === "bars" ? 4 * beat : 1) : (measured ?? { little: beat / 4, some: beat / 2, lot: beat, max: 4 * beat }[ask.size]);
    const moved = sum(dir * seconds);
    const far = Math.abs(moved);
    const text = far >= beat * 0.24 ? count(far / beat, "beat", "beats", "ضرب", 2) : count(far * 1000, "ms", "ms", "میلی‌ثانیه");
    return make(say(`${who.en} ${text.en} ${moved > 0 ? "later" : "earlier"}`, `${who.fa} ${text.fa} ${moved > 0 ? "دیرتر" : "زودتر"}`), moved ? found.map((l) => ({ laneId: l.laneId, nudgeSeconds: moved })) : [], {
      note: measured ? say("That's exactly how far off I measured it.", "دقیقاً همون‌قدری که اندازه گرفتم عقب یا جلو بود.") : undefined,
    });
  }

  if (field === "pitch") {
    const pitched = found.filter((l) => l.kind !== "drums");
    let step = amount?.unit === "semitones" ? Math.abs(amount.value) : STEPS.pitch![ask.size];
    let note: Say | undefined;
    const vocal = session?.vocal && pitched.find((l) => l.laneId === session.vocal!.laneId);
    const beat = session?.beat && lanes.find((l) => l.laneId === session.beat!.laneId);
    const scan = session && vocal && beat && !pitched.some((l) => l.laneId === beat.laneId) ? harmonyOf(session, { vocal, beat }) : null;
    const fits = (s: number) => scan?.byShift.get((((dir * s + 6) % 12) + 12) % 12 - 6)?.inChord ?? 0;
    // No number given: the step that way, near the one meant, that stays in tune with the beat.
    if (scan && !amount) step = [step - 1, step, step + 1, step + 2].filter((s) => s > 0).reduce((best, s) => (fits(s) > fits(best) + 0.03 ? s : best), step);
    if (ask.off) {
      const moved = pitched.filter((l) => l.pitchSemitones);
      return make(say(`${who.en} at its own pitch`, `${who.fa} با زیر و بمی اصلی`), moved.map((l) => ({ laneId: l.laneId, pitchSemitones: 0 })));
    }
    const shift = sum(dir * step);
    if (Math.abs(shift) > 12) return { cannot: say("Past an octave it stops sounding like a voice.", "بیشتر از یک اکتاو دیگه شبیه صدا نیست.") };
    if (scan && shift) {
      const after = fits(step);
      const advice = adviseShift(scan);
      note =
        after >= scan.now.inChord - 0.05
          ? say(`${percentOf(after).en} of the sung notes sit in the beat's chords there.`, `اینجا ${percentOf(after).fa} نت‌ها توی آکوردهای بیته.`)
          : say(`Careful: only ${percentOf(after).en} of the notes fit the beat there (${percentOf(scan.now.inChord).en} before). ${advice.shift ? `The best fit is ${advice.shift > 0 ? "+" : "−"}${semitonesOf(advice.shift).en}.` : "It fitted best where it was."}`, `حواست باشه: اینجا فقط ${percentOf(after).fa} نت‌ها با بیت می‌خونه (قبلاً ${percentOf(scan.now.inChord).fa}).`);
    }
    const s = semitonesOf(shift);
    return make(say(`${who.en} ${s.en} ${more(shift) ? "higher" : "lower"}`, `${who.fa} ${s.fa} ${more(shift) ? "بالاتر" : "پایین‌تر"}`), shift ? pitched.map((l) => ({ laneId: l.laneId, shift })) : [], { note, idea: scope });
  }

  if (field === "level") {
    if (ask.off) return silence({ do: "mute", on: true, target, spans: ask.spans }, stage);
    if (amount?.to && (amount.unit === "percent" || amount.unit === "times") && !where) {
      const volume = Math.min(1.5, Math.max(0, amount.unit === "percent" ? amount.value / 100 : amount.value));
      return make(say(`${who.en} at ${percentOf(volume).en}`, `${who.fa} روی ${percentOf(volume).fa}`), found.map((l) => ({ laneId: l.laneId, volume })));
    }
    const given = amount ? (amount.unit === "db" ? Math.abs(amount.value) : amount.unit === "percent" ? Math.abs(20 * Math.log10(Math.max(0.1, 1 + (dir * Math.abs(amount.value)) / 100))) : amount.unit === "times" ? Math.abs(20 * Math.log10(Math.max(0.1, amount.value))) : null) : null;
    const db = Math.max(-40, Math.min(18, sum(dir * (given ?? STEPS.level![ask.size]))));
    const louder = say(`${who.en} ${dbOf(db).en} ${db > 0 ? "louder" : "quieter"}`, `${who.fa} ${dbOf(db).fa} ${db > 0 ? "بلندتر" : "آروم‌تر"}`);
    if (!db) return make(louder, []);
    if (where) return make(louder, found.map((l) => ({ laneId: l.laneId, within: l.kind === "vocals" ? forVoice(where.ranges, stage) : where.ranges, gainDb: db })));
    if (all) return make(louder, [{ master: { gain: db }, by: true }]);
    // A fader already near its top: the rest comes down instead.
    const top = Math.max(...found.map((l) => l.volume), 0.01);
    const room = Math.max(0, 20 * Math.log10(1.5 / top) + (on.has(id) ? before : 0));
    const ids = new Set(found.map((l) => l.laneId));
    const others = lanesOf({ parts: ["all"], lanes: [] }, lanes).filter((l) => !ids.has(l.laneId));
    if (db > room + 0.2 && others.length) {
      const down = Math.round((db - room) * 10) / 10;
      return make(louder, [...(room > 0.2 ? found.map((l) => ({ laneId: l.laneId, gainDb: room })) : []), ...others.map((l) => ({ laneId: l.laneId, gainDb: -down }))], {
        note: say(`Its fader reached the top, so the rest came down ${dbOf(down).en} instead.`, `فیدرش به آخر رسید، برای همین بقیه ${dbOf(down).fa} پایین اومدن.`),
      });
    }
    return make(louder, found.map((l) => ({ laneId: l.laneId, gainDb: db })));
  }

  if (field === "fadeIn" || field === "fadeOut") {
    const into = field === "fadeIn";
    const bar = barOf(stage);
    const seconds = ask.off ? 0 : amount ? Math.abs(amount.value) * (amount.unit === "bars" ? bar : amount.unit === "beats" ? bar / 4 : 1) : { little: 2, some: 4, lot: 8, max: 12 }[ask.size];
    const edits = found.flatMap((l): HandEdit[] => {
      // The lanes still sounding at the very end fade together, each by its own share of the last seconds.
      const from = into ? l.offsetSeconds : l.offsetSeconds + l.duration;
      const length = !seconds ? 0 : into ? seconds - from : from - (stage.duration - seconds);
      if (seconds ? length < 0.2 : !l.fx[field]) return [];
      return [{ laneId: l.laneId, fx: { [field]: Math.round(length * 10) / 10 } }];
    });
    const s = count(seconds, "second", "seconds", "ثانیه", 1);
    const hear = into ? 0 : Math.max(0, stage.duration - seconds - 4);
    return make(seconds ? say(`${look.name.en} over ${s.en}`, `${look.name.fa} در ${s.fa}`) : say(`no ${look.name.en}`, `بدون ${look.name.fa}`), edits, { idea: { listenAt: hear } });
  }

  // --- Effects: moved from where they are, on each lane ---
  const fxKey = ({ reverb: "reverb", echo: "delay", drive: "drive", width: "width", pan: "pan", duck: "duck", bass: "eqLow", mids: "eqMid", treble: "eqHigh", punch: "eqLow" } as const)[field];
  const isEq = field === "bass" || field === "mids" || field === "treble";
  if (ask.off || (field === "pan" && !dir)) {
    const off: Partial<LaneFx> = field === "punch" ? { compress: false } : { [fxKey]: 0 };
    const lit = found.filter((l) => (field === "punch" ? l.fx.compress : Math.abs(l.fx[fxKey]) > 0.005));
    if (!lit.length) return { cannot: say(`There's no ${look.name.en} on the ${who.en} to take off${field === "reverb" ? ": what you hear is in the recording itself" : ""}.`, `روی ${who.fa} ${look.name.fa} نیست که بردارم${field === "reverb" ? "؛ چیزی که می‌شنوی توی خود ضبطه" : ""}.`) };
    return make(field === "pan" ? say(`${who.en} in the middle`, `${who.fa} وسط`) : say(`${who.en} without ${look.name.en}`, `${who.fa} بدون ${look.name.fa}`), lit.map((l) => ({ laneId: l.laneId, fx: off })), { idea: scope });
  }
  if (amount?.to && amount.unit === "percent" && !isEq && field !== "punch") {
    const value = Math.min(1, amount.value / 100) * (field === "pan" ? dir : 1);
    return make(say(`${who.en} ${look.name.en} ${percentOf(Math.abs(value)).en}`, `${look.name.fa} ${who.fa} ${percentOf(Math.abs(value)).fa}`), found.map((l) => ({ laneId: l.laneId, fx: { [fxKey]: value } })), { idea: scope });
  }
  if (field === "punch") {
    const total = sum(dir * { little: 0.5, some: 1, lot: 2, max: 3 }[ask.size]);
    if (total <= 0) return make(say(`${who.en} softer`, `${who.fa} نرم‌تر`), found.map((l) => ({ laneId: l.laneId, fx: { compress: false }, fxBy: { eqLow: total * 1.5 } })), { idea: scope });
    return make(say(`punchier ${who.en}`, `${who.fa} کوبنده‌تر`), found.map((l) => ({ laneId: l.laneId, fx: { compress: true }, fxBy: l.kind === "vocals" ? { eqMid: total * 1.5 } : { eqLow: total * 1.5, eqHigh: total * 0.7, drive: total * 0.06 } })), { idea: scope });
  }
  const size = amount ? Math.abs(amount.unit === "percent" ? (isEq ? (amount.value / 100) * 12 : amount.value / 100) : amount.unit === "db" ? amount.value : STEPS[field]![ask.size]) : STEPS[field]![ask.size];
  const by = sum(dir * size);
  if (by < 0 && !isEq && field !== "pan" && found.every((l) => l.fx[fxKey] <= 0.005) && !on.has(id))
    return { cannot: say(`There's no ${look.name.en} on the ${who.en} to turn down${field === "reverb" || field === "echo" ? ": what you hear is in the recording itself" : ""}.`, `روی ${who.fa} ${look.name.fa} نیست که کمش کنم${field === "reverb" || field === "echo" ? "؛ چیزی که می‌شنوی توی خود ضبطه" : ""}.`) };
  const edits = !by
    ? []
    : found.map((l): HandEdit => {
        const voice = l.kind === "vocals";
        const extra: Partial<LaneFx> = {};
        if (field === "echo" && by > 0 && l.fx.delay < 0.01) Object.assign(extra, { delayDivision: "1/4.", delayFeedback: 0.35 });
        // Muffled by a filter: opened, rather than brightened behind it.
        if (field === "treble" && by > 0 && l.fx.lowpass < 14000) extra.lowpass = 20000;
        if (field === "bass" && by < 0 && voice) extra.highpass = Math.max(110, l.fx.highpass);
        const fxBy = field === "mids" ? { eqMid: by * 0.6, eqLowMid: by * 0.5 } : field === "bass" && by < 0 ? { eqLow: by, eqLowMid: by * 0.4 } : { [fxKey]: by };
        return { laneId: l.laneId, ...(Object.keys(extra).length ? { fx: extra } : {}), fxBy };
      });
  const text = isEq ? dbOf(by) : percentOf(Math.abs(by));
  const name =
    field === "pan"
      ? say(`${who.en} ${text.en} to the ${by > 0 ? "right" : "left"}`, `${who.fa} ${text.fa} سمت ${by > 0 ? "راست" : "چپ"}`)
      : say(`${who.en}: ${look.name.en} ${by > 0 ? "+" : "−"}${text.en}`, `${look.name.fa} ${who.fa} ${text.fa} ${by > 0 ? "بیشتر" : "کمتر"}`);
  return make(name, edits, { idea: scope });
}

/** Lines switched off (or back on), all the way through or in some parts of the song. */
export function silence(ask: Extract<Ask, { do: "mute" }>, stage: Stage): Hand {
  const where = place(ask, stage);
  if (where && "cannot" in where) return where;
  const target = ask.target.parts.length || ask.target.lanes.length ? ask.target : { parts: ["vocal" as const], lanes: [] };
  const found = lanesOf(target, stage.lanes);
  const who = targetName(target, stage.lanes);
  if (!found.length) return { cannot: say(`The mix has no ${who.en}.`, `توی میکس ${who.fa} نیست.`) };
  const name = capital(inThere(ask.on ? say(`${who.en} off`, `${who.fa} خاموش`) : say(`${who.en} back on`, `${who.fa} روشن`), where));
  const edits = found.map((l): HandEdit => (where ? { laneId: l.laneId, within: l.kind === "vocals" ? forVoice(where.ranges, stage) : where.ranges, muted: ask.on } : { laneId: l.laneId, muted: ask.on }));
  const at = started(where, stage);
  return { idea: handIdea(`ask:mute:${[...target.parts, ...target.lanes].join("+")}${slug(where)}`, "circle-dashed", name, edits, at === undefined ? {} : { listenAt: at }), name, at };
}

/** Only these lines heard. */
export function only(ask: Extract<Ask, { do: "only" }>, stage: Stage): Hand {
  const where = place(ask, stage);
  if (where && "cannot" in where) return where;
  const keep = new Set(lanesOf(ask.target, stage.lanes).map((l) => l.laneId));
  const who = targetName(ask.target, stage.lanes);
  if (!keep.size) return { cannot: say(`The mix has no ${who.en}.`, `توی میکس ${who.fa} نیست.`) };
  const rest = lanesOf({ parts: ["all"], lanes: [] }, stage.lanes).filter((l) => !keep.has(l.laneId));
  const name = capital(inThere(say(`only the ${who.en}`, `فقط ${who.fa}`), where));
  if (!rest.length) return { cannot: say("That's all there is in the mix already.", "همین الان هم فقط همینه.") };
  const at = started(where, stage);
  return { idea: handIdea(`ask:only${slug(where)}`, "mic-vocal", name, rest.map((l) => (where ? { laneId: l.laneId, within: where.ranges, muted: true } : { laneId: l.laneId, muted: true })), at === undefined ? {} : { listenAt: at }), name, at };
}

/** Played backwards, in some part of the song. */
export function backwards(ask: Extract<Ask, { do: "reverse" }>, stage: Stage): Hand {
  let where = place(ask, stage);
  if (where && "cannot" in where) return where;
  const target = ask.target.parts.length || ask.target.lanes.length ? ask.target : { parts: ["vocal" as const], lanes: [] };
  const found = lanesOf(target, stage.lanes);
  const who = targetName(target, stage.lanes);
  if (!found.length) return { cannot: say(`The mix has no ${who.en}.`, `توی میکس ${who.fa} نیست.`) };
  // With no place given: the voice's first two bars, a classic way in.
  const sung = singing(stage);
  if (!where && target.parts.includes("vocal") && sung) where = { ranges: [{ start: sung.start, end: sung.start + 2 * barOf(stage) }], name: say("its first two bars", "دو میزان اولش") };
  const ranges: Range[] = where?.ranges ?? [{ start: 0, end: stage.duration }];
  const name = capital(inThere(ask.on ? say(`${who.en} backwards`, `${who.fa} برعکس`) : say(`${who.en} forwards`, `${who.fa} درست`), where));
  const at = started(where, stage);
  return { idea: handIdea(`ask:reverse:${[...target.parts, ...target.lanes].join("+")}${slug(where)}`, "refresh-cw", name, found.map((l) => ({ laneId: l.laneId, within: ranges, reverse: ask.on })), at === undefined ? {} : { listenAt: at }), name, at };
}

/** Stretches of the whole song taken out. */
export function cutOut(ask: Extract<Ask, { do: "cut" }>, stage: Stage): Hand {
  const where = place(ask, stage, true);
  if (!where) return { cannot: say("Which part should go? Say something like “cut the intro” or “cut 0:30 to 0:45”.", "کدوم قسمت بره؟ مثلاً بگو «اینترو رو ببر» یا «۰:۳۰ تا ۰:۴۵ رو ببر».") };
  if ("cannot" in where) return where;
  const gone = where.ranges.reduce((s, r) => s + r.end - r.start, 0);
  if (gone > stage.duration * 0.9) return { cannot: say("That would leave almost nothing of the song.", "این‌طوری تقریباً چیزی از آهنگ نمی‌مونه.") };
  const name = say(`Cut ${where.name.en} (${timesOf(where.ranges).en})`, `بریدن ${where.name.fa} (${timesOf(where.ranges).fa})`);
  // Last first, so taking one out doesn't move the ones still to go.
  const at = Math.max(0, where.ranges[0].start - barOf(stage));
  return { idea: handIdea(`ask:cut${slug(where)}`, "scissors", name, [...where.ranges].reverse().map((r) => ({ cut: r })), { listenAt: at }), name, at };
}
