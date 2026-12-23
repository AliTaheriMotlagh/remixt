import type { Amount, Ask, Request, Span, Target } from "../../src/lib/client/assistant/understand.ts";

// What the assistant understood, written short enough to read at a glance
// and to compare in a test: "level+ @vocal", "bass- a lot @beat #drop".

const UNITS: Record<Amount["unit"], string> = { db: "dB", percent: "%", semitones: "st", bpm: "bpm", beats: "beats", bars: "bars", seconds: "s", times: "x" };

const who = (t: Target) => [...t.parts.map((p) => ` @${p}`), ...t.lanes.map((l) => ` =${l}`)].join("");

function where(spans: Span[]) {
  return spans
    .map((s) => {
      if ("place" in s) return ` #${s.side ? `${s.side}-` : ""}${s.place}${s.nth ? s.nth : ""}`;
      if ("from" in s) return ` #${s.from}-${s.to ?? "end"}${s.unit}`;
      if ("at" in s) return ` #@${s.at}${s.unit}`;
      return "first" in s ? ` #first${s.first}${s.unit}` : ` #last${s.last}${s.unit}`;
    })
    .join("");
}

const SIZE = { little: " a bit", some: "", lot: " a lot", max: " max" };

export function brief(ask: Ask): string {
  const how = ask.howto ? "how? " : "";
  switch (ask.do) {
    case "turn":
      return `${how}${ask.field}${ask.off ? " off" : ask.dir > 0 ? "+" : "-"}${ask.amount ? ` ${ask.amount.to ? "to " : ""}${ask.amount.value}${UNITS[ask.amount.unit]}` : ""}${SIZE[ask.size]}${who(ask.target)}${where(ask.spans)}`;
    case "mute":
      return `${how}${ask.on ? "mute" : "unmute"}${who(ask.target)}${where(ask.spans)}`;
    case "only":
      return `${how}only${who(ask.target)}${where(ask.spans)}`;
    case "reverse":
      return `${how}${ask.on ? "reverse" : "forwards"}${who(ask.target)}${where(ask.spans)}`;
    case "cut":
      return `${how}cut${where(ask.spans)}`;
    case "loop":
      return `${how}loop ${ask.on ? "on" : "off"}${where(ask.spans)}`;
    case "idea":
      return `${how}${ask.on ? "" : "no "}${ask.want}${ask.want === "octave" ? (ask.up ? " up" : " down") : ""}${where(ask.spans)}`;
    case "vibe":
      return `${how}${ask.on ? "" : "no "}~${ask.id}${who(ask.target)}${where(ask.spans)}`;
    case "again":
      return `${how}${ask.instead ? "instead" : ask.dir > 0 ? "more" : ask.dir < 0 ? "less" : "again"}${SIZE[ask.size]}${who(ask.target)}`;
    case "control":
      return `${how}!${ask.what}${where(ask.spans)}`;
    case "tell":
      return `${how}?${ask.topic}`;
    case "explain":
      return `${how}what is ${ask.term}`;
    case "find":
      return `${how}find ${ask.kind ?? "song"}`;
    case "open":
      return `${how}open ${ask.what}`;
    case "talk":
      return `(${ask.what})`;
  }
}

export function briefly(request: Request): string {
  const avoid = [...request.avoid.fields, ...request.avoid.parts.map((p) => `@${p}`)];
  return request.asks.map(brief).join(" | ") + (avoid.length ? ` [not ${avoid.join(", ")}]` : "");
}
