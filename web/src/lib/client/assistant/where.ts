import { leadOf, type Session } from "../aiIdeas";
import { originOf } from "../aiScope";
import { clipEnd, clipStart, clipsOf } from "../clipEdit";
import { timelinesOf } from "../harmony";
import { sectionLabels } from "../matchOptions";
import { beatLength, type StudioLane } from "../studioStore";
import type { Place } from "./lexicon";
import type { Span } from "./understand";
import { clockOf, count, listOf, nthOf, num, say, type Say } from "./words";

// Where in the song "the second chorus", "before the drop", "0:30 to 0:45"
// or "here" is, on the timeline of the mix as it plays now. The parts come
// from what was heard: the names an arrangement gave its clips, else the
// vocal's own sections (the one that keeps coming back is the chorus), and
// the beat's biggest lift for the drop. Stretches are whole bars of the
// beat; for the voice, the pickup into the first bar goes with it.

/** A stretch of the timeline, in seconds. */
export type Range = { start: number; end: number };

/** The mix as a request finds it, and where the person is in it. */
export type Stage = {
  session: Session | null;
  lanes: StudioLane[];
  duration: number;
  projectBpm: number;
  playhead: number;
  loop: Range | null;
  selection: Range | null;
};

/** A part of the song the voice sings, on whole bars — `sung` is from its first word to its last. */
export type SongPart = Range & { place: "chorus" | "verse" | "bridge"; sung: Range };

export const barOf = (stage: Pick<Stage, "projectBpm">) => beatLength(stage.projectBpm) * 4;

/** The lead vocal's lines: the lane itself, and parts of it an earlier change made lanes of their own. */
function voices({ session, lanes }: Stage) {
  const lead = session?.vocal?.laneId ?? lanes.find((l) => l.kind === "vocals" && !leadOf(l.laneId))?.laneId;
  return lead ? lanes.filter((l) => l.kind === "vocals" && !leadOf(l.laneId) && originOf(l.laneId) === lead && !l.muted) : [];
}

/** The beat as it plays: its lane, or its drums when it's been swapped for its parts. */
function beatLane({ session, lanes }: Stage) {
  const id = session?.pair?.beatLaneId ?? session?.beat?.laneId;
  return id ? (lanes.find((l) => l.laneId === id) ?? lanes.find((l) => originOf(l.laneId) === id)) : undefined;
}

/** When every bar of the beat starts, on the timeline — carried on evenly before its first and after its last. */
export function barLines(stage: Stage): number[] {
  const bar = barOf(stage);
  const beat = beatLane(stage);
  const structure = stage.session?.pair?.structure;
  const heard: number[] = [];
  if (beat && structure?.grid) {
    for (let n = 0; n < structure.bars; n++) heard.push(...timelinesOf(beat, structure.grid.time(structure.downbeat + 4 * n)));
  }
  const lines = heard.sort((a, b) => a - b).filter((t, i, all) => i === 0 || t - all[i - 1] > bar * 0.5);
  if (!lines.length) lines.push(0);
  const before: number[] = [];
  for (let t = lines[0] - bar; t > -bar * 0.5; t -= bar) before.unshift(Math.max(0, t));
  const filled: number[] = [...before];
  for (const line of lines) {
    // A gap in the beat (cut out, or silent): the bars go on through it.
    let last = filled.at(-1);
    while (last !== undefined && line - last > bar * 1.5) filled.push((last += bar));
    filled.push(line);
  }
  for (let t = filled.at(-1)! + bar; t < stage.duration + bar * 0.5; t += bar) filled.push(t);
  return filled;
}

/** Which bar `t` is in, and how far into it (0..1). */
function inBar(lines: number[], t: number, bar: number) {
  let i = 0;
  while (i + 1 < lines.length && lines[i + 1] <= t + 1e-6) i++;
  return { i, into: (t - lines[i]) / bar };
}

/** The bars a sung stretch fills: a pickup belongs to the bar after it, a last word held over a line to the bar before. */
function onBars(sung: Range, lines: number[], bar: number, limit: number): Range {
  const from = inBar(lines, sung.start, bar);
  const to = inBar(lines, sung.end, bar);
  const first = Math.min(lines.length - 1, from.into > 0.6 ? from.i + 1 : from.i);
  let last = Math.max(first + 1, to.into < 0.2 ? to.i : to.i + 1);
  // Parts run in fours: one that stops singing a bar early still plays its last bar.
  if ((last - first) % 4 === 3 && (lines[last + 1] ?? Infinity) <= limit + 0.1) last++;
  const start = lines[first];
  return { start, end: Math.max(start + bar * 0.5, Math.min(lines[last] ?? lines.at(-1)! + bar, Math.max(limit, sung.end))) };
}

/** Where a stretch of a stem's own time plays, on the timeline. */
function playedAt(lane: StudioLane, from: number, to: number): Range[] {
  const found: Range[] = [];
  for (const clip of clipsOf(lane)) {
    const a = Math.max(from, clip.from);
    const b = Math.min(to, clip.to);
    if (clip.muted || b - a < 0.2) continue;
    const k = (clip.stretch ?? 1) * lane.tempoRatio;
    const at = clipStart(lane, clip);
    const [first, last] = clip.reverse ? [clip.to - b, clip.to - a] : [a - clip.from, b - clip.from];
    found.push({ start: at + first / k, end: at + last / k });
  }
  return found.sort((a, b) => a.start - b.start);
}

/** Stretches closer than `gap` seconds joined into one. */
export function joined(ranges: Range[], gap = 0.02): Range[] {
  const out: Range[] = [];
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && r.start - last.end <= gap) last.end = Math.max(last.end, r.end);
    else out.push({ start: r.start, end: r.end });
  }
  return out;
}

const placeOf = (label: string): SongPart["place"] | null => (/chorus|hook/i.test(label) ? "chorus" : /verse/i.test(label) ? "verse" : /bridge/i.test(label) ? "bridge" : null);

/** The choruses and verses, in the order they play. Empty when nothing's been matched to a beat yet. */
export function songParts(stage: Stage): SongPart[] {
  const bar = barOf(stage);
  const found: { place: SongPart["place"]; label: string; sung: Range }[] = [];
  const lanes = voices(stage);
  // What an arrangement named: each stretch of clips with one name.
  const named = lanes
    .flatMap((lane) => clipsOf(lane).filter((c) => c.label && !c.muted).map((c) => ({ label: c.label!.trim(), start: clipStart(lane, c), end: clipEnd(lane, c) })))
    .filter((c) => placeOf(c.label))
    .sort((a, b) => a.start - b.start);
  if (named.some((c) => placeOf(c.label) === "chorus")) {
    for (const c of named) {
      const last = found.at(-1);
      if (last && last.label === c.label && c.start - last.sung.end < bar * 1.5) last.sung.end = Math.max(last.sung.end, c.end);
      else found.push({ place: placeOf(c.label)!, label: c.label, sung: { start: c.start, end: c.end } });
    }
  } else if (stage.session?.pair) {
    const { pair } = stage.session;
    const labels = pair.heard.sections.length ? sectionLabels(pair) : [];
    pair.heard.sections.forEach((section, i) => {
      const from = section.phrases[0].start;
      const to = section.phrases.at(-1)!.end;
      for (const lane of lanes) {
        for (const sung of joined(playedAt(lane, from, to), bar * 1.5)) {
          if (sung.end - sung.start > bar * 0.5) found.push({ place: placeOf(labels[i]) ?? "verse", label: labels[i], sung });
        }
      }
    });
    found.sort((a, b) => a.sung.start - b.sung.start);
  }
  const lines = barLines(stage);
  return found.map(({ place, sung }, i) => ({ place, sung, ...onBars(sung, lines, bar, found[i + 1]?.sung.start ?? stage.duration) }));
}

/** When the voice first and last sounds: by its words where they were heard, else by its clips. */
export function singing(stage: Stage): Range | null {
  const parts = songParts(stage);
  if (parts.length) return { start: Math.min(...parts.map((p) => p.sung.start)), end: Math.max(...parts.map((p) => p.sung.end)) };
  const clips = voices(stage).flatMap((lane) => clipsOf(lane).filter((c) => !c.muted).map((c) => ({ start: clipStart(lane, c), end: clipEnd(lane, c) })));
  return clips.length ? { start: Math.min(...clips.map((c) => c.start)), end: Math.max(...clips.map((c) => c.end)) } : null;
}

/** Every time the beat's biggest lift plays, and the 8 bars it opens. */
export function drops(stage: Stage): Range[] {
  const beat = beatLane(stage);
  const { drop, pair } = stage.session ?? {};
  if (!beat || !drop || !pair?.structure.grid) return [];
  const bar = barOf(stage);
  const at = timelinesOf(beat, pair.structure.grid.time(pair.structure.downbeat + 4 * drop.bar) + 0.01).sort((a, b) => a - b);
  return at.map((t, i) => ({ start: Math.max(0, t - 0.01), end: Math.min(t + 8 * bar, at[i + 1] ?? Infinity, stage.duration) })).filter((r) => r.end - r.start > bar);
}

/** Every stretch a place's name can mean, in order. */
export function places(place: Place, stage: Stage): Range[] {
  const bar = barOf(stage);
  const { duration } = stage;
  const lines = barLines(stage);
  const barAt = (t: number) => lines[inBar(lines, Math.max(0, t), bar).i];
  const clip = (r: Range) => ({ start: Math.max(0, r.start), end: Math.min(duration, r.end) });
  switch (place) {
    case "chorus":
    case "verse":
      return songParts(stage).filter((p) => p.place === place);
    case "bridge": {
      const named = songParts(stage).filter((p) => p.place === "bridge");
      if (named.length) return named;
      return duration > 0 ? [clip({ start: barAt(duration / 2 - 4 * bar), end: barAt(duration / 2 - 4 * bar) + 8 * bar })] : [];
    }
    case "drop":
      return drops(stage);
    case "entry": {
      const sung = singing(stage);
      return sung ? [clip({ start: barAt(sung.start + bar * 0.4), end: barAt(sung.start + bar * 0.4) + 4 * bar })] : [];
    }
    case "intro": {
      const sung = singing(stage);
      const end = sung && sung.start >= bar * 0.9 ? barAt(sung.start + bar * 0.4) : 4 * bar;
      return duration > 0 ? [clip({ start: 0, end: Math.max(bar, end) })] : [];
    }
    case "ending": {
      const sung = singing(stage);
      const last = Math.max(0, duration - Math.min(8 * bar, duration / 4));
      const after = sung && duration - sung.end >= 2 * bar ? barAt(sung.end + bar * 0.8) : last;
      return duration > 0 ? [{ start: Math.max(after, duration - 16 * bar), end: duration }] : [];
    }
    case "loop":
      return stage.loop ? [stage.loop] : stage.selection ? [stage.selection] : [];
    case "here": {
      if (stage.selection) return [stage.selection];
      if (stage.loop) return [stage.loop];
      const around = songParts(stage).find((p) => stage.playhead >= p.start - 0.05 && stage.playhead < p.end - 0.05);
      const from = barAt(stage.playhead + 0.05);
      return [around ?? clip({ start: from, end: from + 4 * bar })];
    }
  }
}

export const PLACE_NAME: Record<Place, Say> = {
  chorus: say("chorus", "کورس"),
  verse: say("verse", "ورس"),
  bridge: say("middle", "وسط آهنگ"),
  intro: say("intro", "اینترو"),
  ending: say("ending", "پایان"),
  drop: say("drop", "دراپ"),
  entry: say("vocal's entry", "ورود خواننده"),
  here: say("this part", "همین قسمت"),
  loop: say("loop", "لوپ"),
};

/** Where a request means: the stretches, and what to call them. `none`: a place this song doesn't have, and how many there are. */
export type Where = { ranges: Range[]; name: Say; none?: { place: Place; heard: number } };

const timed = (r: Range): Say => {
  const [a, b] = [clockOf(r.start), clockOf(r.end)];
  return say(`${a.en}–${b.en}`, `${a.fa} تا ${b.fa}`);
};

/** The times of some stretches: "0:32–0:48 and 1:20–1:36" (the first few). */
export function timesOf(ranges: Range[]): Say {
  const shown = ranges.slice(0, 3).map(timed);
  const more = ranges.length - shown.length;
  return listOf(more > 0 ? [...shown, say(`${more} more`, `${num(more).fa} جای دیگه`)] : shown);
}

/**
 * The stretches `spans` ask for. `wide`: for taking a stretch out, where
 * "before the drop" is everything before it, not just the bars leading in.
 */
export function whereIs(spans: Span[], stage: Stage, { wide = false } = {}): Where {
  const bar = barOf(stage);
  const { duration } = stage;
  const ranges: Range[] = [];
  const names: Say[] = [];
  // Bars are counted the way the ruler counts them.
  const at = (n: number, unit: "s" | "bar") => (unit === "bar" ? (n - 1) * bar : n);
  const long = (n: number, unit: "s" | "bar") => (unit === "bar" ? n * bar : n);
  const size = (n: number, unit: "s" | "bar") => (unit === "bar" ? count(n, "bar", "bars", "میزان") : count(n, "second", "seconds", "ثانیه"));
  for (const span of spans) {
    if ("place" in span) {
      const all = places(span.place, stage);
      const picked = span.nth ? all.slice(span.nth > 0 ? span.nth - 1 : -1).slice(0, 1) : all;
      if (!picked.length) return { ranges: [], name: PLACE_NAME[span.place], none: { place: span.place, heard: all.length } };
      const own = PLACE_NAME[span.place];
      const one: Say = span.nth
        ? nthOf(own, span.nth)
        : picked.length > 1 && !span.side
          ? say(`every ${own.en}`, `هر ${num(picked.length).fa} ${own.fa}`)
          : say(span.place === "here" ? own.en : `the ${own.en}`, own.fa);
      if (!span.side) {
        ranges.push(...picked);
        names.push(one);
        continue;
      }
      // Those of the same place that aren't picked still end what comes after one.
      const next = (r: Range) => all.find((x) => x.start > r.start + 0.1)?.start ?? duration;
      const opens = span.place === "drop" || span.place === "entry";
      for (const r of span.side === "until" ? picked.slice(0, 1) : picked) {
        if (span.side === "until" || (span.side === "before" && wide)) ranges.push({ start: 0, end: r.start });
        else if (span.side === "before") ranges.push({ start: Math.max(0, r.start - 4 * bar), end: r.start });
        else ranges.push({ start: opens ? r.start : r.end, end: wide ? duration : next(r) });
        if (wide) break;
      }
      names.push(span.side === "before" ? say(`before ${one.en}`, `قبل از ${one.fa}`) : span.side === "after" ? say(`after ${one.en}`, `بعد از ${one.fa}`) : say(`up to ${one.en}`, `تا ${one.fa}`));
    } else if ("from" in span) {
      const r = { start: at(span.from, span.unit), end: span.to === null ? duration : at(span.to, span.unit) };
      ranges.push(r);
      names.push(
        span.unit === "bar" && span.to !== null
          ? say(`bars ${span.from}–${span.to - 1}`, `میزان ${num(span.from).fa} تا ${num(span.to - 1).fa}`)
          : span.to === null
            ? say(`from ${clockOf(r.start).en} on`, `از ${clockOf(r.start).fa} به بعد`)
            : timed(r)
      );
    } else if ("at" in span) {
      // A moment: the part of the song it's in, or the four bars it starts.
      const t = at(span.at, span.unit);
      const lines = barLines(stage);
      const from = span.unit === "bar" ? t : lines[inBar(lines, t + 0.05, bar).i];
      const r = { start: from, end: from + 4 * bar };
      ranges.push(r);
      names.push(span.unit === "bar" ? say(`bars ${span.at}–${span.at + 3}`, `میزان ${num(span.at).fa} تا ${num(span.at + 3).fa}`) : timed({ start: r.start, end: Math.min(duration, r.end) }));
    } else if ("first" in span) {
      ranges.push({ start: 0, end: long(span.first, span.unit) });
      const n = size(span.first, span.unit);
      names.push(say(`the first ${n.en}`, `${n.fa} اول`));
    } else {
      ranges.push({ start: duration - long(span.last, span.unit), end: duration });
      const n = size(span.last, span.unit);
      names.push(say(`the last ${n.en}`, `${n.fa} آخر`));
    }
  }
  const inside = ranges.map((r) => ({ start: Math.max(0, r.start), end: Math.min(duration, r.end) })).filter((r) => r.end - r.start > 0.1);
  return { ranges: joined(inside), name: listOf(names) };
}

/**
 * The same stretches for the voice: each opened up to the first word sung
 * into it (a pickup), and closed after a last word held over its end.
 */
export function forVoice(ranges: Range[], stage: Stage): Range[] {
  const bar = barOf(stage);
  const sung = songParts(stage).map((p) => p.sung);
  return ranges.map((r) => {
    const into = sung.find((s) => s.start < r.start && r.start - s.start < bar * 0.45);
    const over = sung.find((s) => s.end > r.end && s.end - r.end < bar * 0.25);
    return { start: into ? Math.max(0, into.start - 0.03) : r.start, end: over ? over.end + 0.05 : r.end };
  });
}
