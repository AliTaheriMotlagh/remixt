import { countsToDigits, fixTypos, readText, type Lang } from "./language";
import { KNOWN_WORDS, look, type Field, type Hit, type Part, type Place, type Word } from "./lexicon";

// What a request asks for. The lexicon says which words are in it; this
// puts them together the way people mean them: "too loud" is a wish for
// quieter, "not enough bass" for more, "louder than the beat" is about the
// voice, "and wider" still about whatever came before it, "from 0:30 to
// 0:45" is where. Out comes a short list of plain asks — turn this, try
// that, tell me about it — for act.ts to carry out. Pure: text in, asks out.

/** How much: "a bit", nothing said, "a lot", "as much as possible". */
export type Size = "little" | "some" | "lot" | "max";

/** A number given with the ask. `to`: where to end up ("to 120 bpm"), not by how much. */
export type Amount = { unit: "db" | "percent" | "semitones" | "bpm" | "beats" | "bars" | "seconds" | "times"; value: number; to: boolean };

/** Where in the song. */
export type Span =
  /** A part by name — the nth one, the last (-1), or every one — or the stretch before, after or up to it. */
  | { place: Place; nth?: number; side?: "before" | "after" | "until" }
  | { from: number; to: number | null; unit: "s" | "bar" }
  | { at: number; unit: "s" | "bar" }
  | { first: number; unit: "s" | "bar" }
  | { last: number; unit: "s" | "bar" };

/** What it's about: parts of the mix by role, and lanes by name. Neither: up to what's asked. */
export type Target = { parts: Part[]; lanes: string[] };

/** An idea of the studio's, by what people call it. */
export type Want = Extract<
  Word,
  | "good" | "sync" | "key" | "balance" | "natural" | "clash"
  | "dropMoment" | "bigDrop" | "build" | "breakdown" | "acapella" | "stutter" | "filter" | "pump" | "gate" | "switch" | "energy" | "calmer" | "swell"
  | "harmony" | "double" | "octave" | "choir" | "layer"
  | "club" | "festival" | "lofi" | "chill" | "hard" | "radio" | "short" | "slowed" | "spedup" | "surprise" | "echoOut" | "proMix" | "master"
  | "mashup" | "duet" | "blend" | "swap" | "newsong" | "longIntro" | "rightAway" | "noGaps" | "chorusFirst" | "extended"
>;

/** A place in the app to open, or a thing done there. */
export type Door = Extract<
  Word,
  "save" | "export" | "publish" | "record" | "lyrics" | "split" | "removeSinger" | "video" | "share" | "upload" | "shortcuts" | "mixer" | "easyMode" | "proMode" | "vocalMode" | "history" | "autotune" | "library"
>;

export type Control = Extract<Word, "keep" | "undo" | "undoAll" | "redo" | "before" | "after" | "play" | "stop" | "best" | "another" | "finish" | "next" | "names" | "clear"> | "help";

export type Topic = "why" | "check" | "changes" | "key" | "speed" | "length" | "drop" | "entry" | "balance" | "timing" | "tone" | "effects" | "lanes" | "parts";

export type Ask = { howto?: boolean } & (
  | { do: "turn"; field: Field; dir: 1 | -1 | 0; off?: boolean; size: Size; amount?: Amount; target: Target; spans: Span[] }
  | { do: "mute"; on: boolean; target: Target; spans: Span[] }
  | { do: "only"; target: Target; spans: Span[] }
  | { do: "reverse"; on: boolean; target: Target; spans: Span[] }
  | { do: "cut"; spans: Span[] }
  | { do: "loop"; on: boolean; spans: Span[] }
  | { do: "idea"; want: Want; on: boolean; up?: boolean; target: Target; spans: Span[] }
  | { do: "vibe"; id: string; on: boolean; target: Target; spans: Span[] }
  /** "More", "a bit less", "the beat too", "no, the beat": the last thing again, further, back, or on something else. */
  | { do: "again"; dir: 1 | -1 | 0; size: Size; target: Target; instead?: boolean }
  | { do: "control"; what: Control; spans: Span[] }
  | { do: "tell"; topic: Topic; target: Target }
  | { do: "explain"; term: string }
  | { do: "find"; kind: "vocals" | "beat" | null }
  | { do: "open"; what: Door; target: Target }
  | { do: "talk"; what: "hello" | "thanks" | "praise" | "bad" | "yes" | "no" | "who" }
);

/** What must stay as it is ("but don't touch the key"). */
export type Avoid = { fields: Field[]; parts: Part[] };

export type Request = { lang: Lang; asks: Ask[]; avoid: Avoid; unknown: string[] };

const WANTS = new Set<Word>([
  "good", "sync", "key", "balance", "natural", "clash", "dropMoment", "bigDrop", "build", "breakdown", "acapella", "stutter", "filter", "pump", "gate", "switch", "energy", "calmer", "swell",
  "harmony", "double", "octave", "choir", "layer", "club", "festival", "lofi", "chill", "hard", "radio", "short", "slowed", "spedup", "surprise", "mashup", "duet", "blend", "swap", "newsong",
  "longIntro", "rightAway", "noGaps", "chorusFirst", "extended", "echoOut", "proMix", "master",
]);
const DOORS = new Set<Word>(["save", "export", "publish", "record", "lyrics", "split", "removeSinger", "video", "share", "upload", "shortcuts", "mixer", "easyMode", "proMode", "vocalMode", "history", "autotune", "library"]);
const CONTROLS = new Set<Word>(["keep", "undo", "undoAll", "redo", "before", "after", "play", "stop", "best", "another", "finish", "next", "names", "clear"]);
const TALK = new Set<Word>(["hello", "thanks", "praise", "bad", "yes", "no", "who"]);
/** Moments that are already about the drop: "a build-up before the drop" is one thing. */
const AT_THE_DROP = new Set<Word>(["bigDrop", "build", "breakdown", "acapella", "stutter", "filter", "gate", "swell", "switch", "pump"]);
const STYLES = new Set<Word>(["club", "festival", "lofi", "chill", "hard", "radio", "short", "slowed", "spedup"]);

// --- Numbers and times ------------------------------------------------------------------------------

const NUM = "(\\d+(?:\\.\\d+)?)";
const CLOCK = "(\\d{1,2}):(\\d{2})";

type Found<T> = { value: T; at: number; length: number };

/** Every match of `pattern`, taken out of the text (blanked, so places in it stay put). */
function take<T>(text: string, pattern: RegExp, read: (m: RegExpExecArray) => T | null): { text: string; found: Found<T>[] } {
  const found: Found<T>[] = [];
  let left = text;
  for (const m of text.matchAll(pattern)) {
    const value = read(m as RegExpExecArray);
    if (value === null) continue;
    found.push({ value, at: m.index, length: m[0].length });
    left = left.slice(0, m.index) + " ".repeat(m[0].length) + left.slice(m.index + m[0].length);
  }
  return { text: left, found };
}

const SECONDS = "(?:seconds?|secs?|s|ثانیه)";
const BARS = "(?:bars?|measures?|میزان)";
const seconds = (m: string, s: string) => Number(m) * 60 + Number(s);

/** Stretches of the song given in time or bars, taken out of the text. */
function takeSpans(text: string): { text: string; spans: Found<Span>[] } {
  const spans: Found<Span>[] = [];
  const pull = (pattern: string, read: (m: RegExpExecArray) => Span | null) => {
    const { text: left, found } = take(text, new RegExp(`(?<![a-z\\d\\u0600-\\u06FF])${pattern}(?![a-z\\d\\u0600-\\u06FF])`, "g"), read);
    text = left;
    spans.push(...found);
  };
  const unit = (word: string | undefined): "s" | "bar" => (word && new RegExp(`^${BARS}$`).test(word) ? "bar" : "s");
  const FROM = "(?:from |between |starting at |از )?(?:the )?(?:ثانیه |دقیقه |میزان )?";
  const TO = " ?(?:to|and|until|till|through|تا|و|-) ?";
  // From 0:30 to 0:45 · 30 to 45 seconds · bars 17 to 24
  pull(`${FROM}${CLOCK}${TO}${CLOCK}`, (m) => ({ from: seconds(m[1], m[2]), to: seconds(m[3], m[4]), unit: "s" }));
  pull(`${FROM}${NUM} ?(?:${SECONDS})?${TO}${NUM} ?${SECONDS}`, (m) => (Number(m[2]) > Number(m[1]) ? { from: Number(m[1]), to: Number(m[2]), unit: "s" } : null));
  pull(`(?:from |between |از )?${BARS} ${NUM}${TO}(?:${BARS} )?${NUM}`, (m) => (Number(m[2]) >= Number(m[1]) ? { from: Number(m[1]), to: Number(m[2]) + 1, unit: "bar" } : null));
  // The first 10 seconds · the last 8 bars
  pull(`(?:the )?(?:very )?(?:first|opening) ${NUM} ?(${SECONDS}|${BARS})`, (m) => ({ first: Number(m[1]), unit: unit(m[2]) }));
  pull(`(?:the )?(?:very )?(?:last|final) ${NUM} ?(${SECONDS}|${BARS})`, (m) => ({ last: Number(m[1]), unit: unit(m[2]) }));
  pull(`${NUM} ?(${SECONDS}|${BARS}) ?ی? (?:اول|اولش|ابتدا|ابتدایی)`, (m) => ({ first: Number(m[1]), unit: unit(m[2]) }));
  pull(`${NUM} ?(${SECONDS}|${BARS}) ?ی? (?:اخر|اخرش|پایانی|انتهایی)`, (m) => ({ last: Number(m[1]), unit: unit(m[2]) }));
  // After 1:30 · until 0:45 · at 1:05 · bar 17
  pull(`(?:after|from|since|بعد از|از) (?:دقیقه )?${CLOCK}(?: on| onwards?| به بعد)?`, (m) => ({ from: seconds(m[1], m[2]), to: null, unit: "s" }));
  pull(`(?:until|till|before|up to|تا|قبل از) (?:دقیقه )?${CLOCK}`, (m) => ({ from: 0, to: seconds(m[1], m[2]), unit: "s" }));
  pull(`(?:at |around |on |near |توی |در |روی )?(?:دقیقه )?${CLOCK}`, (m) => ({ at: seconds(m[1], m[2]), unit: "s" }));
  pull(`(?:at |on |around |توی |در |روی )(?:second|ثانیه) ${NUM}`, (m) => ({ at: Number(m[1]), unit: "s" }));
  pull(`(?:at |on |around |from |توی |در |روی |از )?(?:bar|measure|میزان) ${NUM}`, (m) => ({ at: Number(m[1]), unit: "bar" }));
  return { text, spans };
}

/** A quantity said without a digit. */
const ARTICLE = "half an?|half|an?|one|یک|یه|نصف|نیم";

/** Amounts with their unit, taken out of the text. */
function takeAmounts(text: string): { text: string; amounts: Found<Amount>[] } {
  const amounts: Found<Amount>[] = [];
  const whole = text;
  const adding = /(?:^| )(?:add|layer|double|with)(?: |$)|اضافه|لایه/.test(whole);
  /** `words`: what may stand for the number; `alone`: the unit by itself is one of it ("up a half step", «نیم پرده بالا»). */
  const pull = (unitPattern: string, unit: Amount["unit"], { scale = 1, words = ARTICLE, alone = false } = {}) => {
    const number = `(?:([+-]? ?\\d+(?:\\.\\d+)?) ?${words ? `|(${words}) ` : ""})${alone ? "?" : ""}`;
    const { text: left, found } = take(text, new RegExp(`(?<![a-z\\d:.\\u0600-\\u06FF])${number}(${unitPattern})(?![a-z\\u0600-\\u06FF])`, "g"), (m) => {
      const said = words ? m[2] : undefined;
      const value = m[1] ? Number(m[1].replace(/ /g, "")) : said && /^half|^نصف|^نیم/.test(said) ? 0.5 : 1;
      if (!Number.isFinite(value)) return null;
      // "Add an octave down" is a layer, not a distance.
      if (adding && unit === "semitones") return null;
      // "A beat that fits" and "a step back" aren't amounts; "a beat later" and "up a step" are.
      if (!m[1] && (unit === "beats" || unit === "bars" || unit === "semitones") && !/^half|^نصف|^نیم/.test(said ?? "")) {
        const moving = unit === "semitones" ? /up|down|high|low|rais|drop|deep|بالا|پایین|زیر|بم/ : /later|earlier|sooner|late|early|ahead|behind|forward|back|by |move|nudge|delay|push|shift|زودتر|دیرتر|جلوتر|عقبتر/;
        if (!moving.test(whole)) return null;
      }
      const before = whole.slice(0, m.index);
      // «رو» is "on" when something is put there, and only marks what's changed otherwise.
      const to = (/(?:^| )(?:to|at|=|exactly|تا|روی|به) *$/.test(before) && !/up to *$/.test(before)) || (/(?:^| )رو *$/.test(before) && /بذار|بزار|تنظیم|برسون/.test(whole));
      return { unit, value: value * scale, to };
    });
    text = left;
    amounts.push(...found);
  };
  pull("db|decibels?|دسیبل|دسی ?بل", "db");
  pull("%|percent|per cent|درصد", "percent", { words: "" });
  pull("octaves?|اکتاو", "semitones", { scale: 12 });
  pull("half ?steps?|half ?tones?|semi ?tones?|semis?|نیم ?پرده", "semitones", { alone: true });
  pull("st", "semitones", { words: "" });
  pull("whole ?tones?|whole ?steps?|tones?|steps?|پرده", "semitones", { scale: 2 });
  pull("bpm|beats per minute|بی پی ام", "bpm", { words: "" });
  pull("beats?|ضرب", "beats");
  pull("bars?|measures?|میزان", "bars");
  pull("ms|milliseconds?|میلی ?ثانیه", "seconds", { scale: 0.001, words: "" });
  pull("seconds?|secs?|ثانیه", "seconds");
  pull("s", "seconds", { words: "" });
  pull("x|times|برابر", "times", { words: "" });
  return { text, amounts };
}

// --- Clauses ------------------------------------------------------------------------------------------

/** What joins one ask to the next. */
const JOINT = / (?:and then|and also|and|then|but|plus|after that|while|و بعدش?|بعدش|بعد|سپس|و|ولی|اما|همچنین|در ضمن) | [,;.!?] /g;

type Clause = { hits: Hit[]; text: string; spans: Span[]; amounts: Amount[]; lanes: string[] };

const NTH: [RegExp, number][] = [
  [/(?:^| )(?:first|1st|opening)(?: |$)|(?:^| )اول(?:ی|ین)?(?: |$)/, 1],
  [/(?:^| )(?:second|2nd)(?: |$)|(?:^| )دوم(?:ی|ین)?(?: |$)/, 2],
  [/(?:^| )(?:third|3rd)(?: |$)|(?:^| )سوم(?:ی|ین)?(?: |$)/, 3],
  [/(?:^| )(?:fourth|4th)(?: |$)|(?:^| )چهارم(?:ی|ین)?(?: |$)/, 4],
  [/(?:^| )(?:last|final)(?: |$)|(?:^| )(?:اخر|اخری|اخرین)(?: |$)/, -1],
];

/** "The second chorus", "before the drop", «کورس دوم», «قبل از دراپ». */
function placed(place: Place, text: string, at: number, length: number): Span {
  const before = ` ${text.slice(Math.max(0, at - 26), at).trimEnd()} `;
  const after = ` ${text.slice(at + length, at + length + 8).trimStart()} `;
  const side = /(?:before|ahead of|leading (?:up )?(?:in)?to|قبل از|قبل)(?: the| a)?(?: first| second| last)? $/.test(before)
    ? "before"
    : /(?:after|following|بعد از|بعد)(?: the| a)?(?: first| second| last)? $/.test(before)
      ? "after"
      : /(?:until|till|up to|تا)(?: the| a)?(?: first| second| last)? $/.test(before)
        ? "until"
        : undefined;
  const near = before.split(" ").filter(Boolean).slice(-2).join(" ");
  const nth = NTH.find(([word]) => word.test(` ${near} `) || word.test(` ${after.trim().split(" ")[0]} `))?.[1];
  return { place, ...(nth ? { nth } : {}), ...(side ? { side } : {}) };
}

/** A lane's name found in the request: the whole of it, or a word of it nobody would say otherwise. */
function namedLanes(text: string, names: { id: string; title: string }[]): Found<string>[] {
  const found: Found<string>[] = [];
  const count = new Map<string, number>();
  const words = names.map(({ title }) => [...new Set(readText(title).text.split(/[^a-z0-9\u0600-\u06FF]+/).filter((w) => w.length >= 4 && !KNOWN_WORDS.has(w)))]);
  for (const list of words) for (const w of list) count.set(w, (count.get(w) ?? 0) + 1);
  names.forEach(({ id, title }, i) => {
    const full = readText(title).text;
    const spot = (what: string) => {
      const m = new RegExp(`(?<![a-z0-9\\u0600-\\u06FF])${what.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9\\u0600-\\u06FF])`).exec(text);
      return m ? { at: m.index, length: m[0].length } : null;
    };
    const at = (full.length >= 4 ? spot(full) : null) ?? words[i].filter((w) => count.get(w) === 1).map(spot).find((s) => s) ?? null;
    if (at) found.push({ value: id, ...at });
  });
  return found;
}

const isWord = (h: Hit): h is Extract<Hit, { type: "word" }> => h.type === "word";

const NONE: Target = { parts: [], lanes: [] };
const empty = (t: Target) => !t.parts.length && !t.lanes.length;

/** Which way a word says to turn things: 1 up, -1 down, 0 off — null when it doesn't. */
function wayOf(hit: Hit): 1 | -1 | 0 | null {
  if (!isWord(hit)) return null;
  switch (hit.word) {
    case "up":
    case "lacking":
    case "on":
    case "unmute":
    case "twice":
      return 1;
    case "down":
    case "too":
    case "half":
    case "cut":
      return -1;
    case "off":
    case "mute":
    case "undo":
      return 0;
    case "enough":
      return /not|isnt|arent|نیست/.test(hit.text) ? 1 : null;
    default:
      return null;
  }
}

/** Which field an amount's unit speaks of, when nothing else does. */
const FIELD_OF: Partial<Record<Amount["unit"], Field>> = { db: "level", semitones: "pitch", bpm: "speed", beats: "timing", seconds: "timing" };

/** What a question about a field is a question of. */
const TOPIC_OF: Record<Field, Topic> = {
  level: "balance", speed: "speed", pitch: "key", reverb: "effects", echo: "effects", bass: "tone", mids: "tone", treble: "tone", drive: "effects", width: "effects", pan: "effects", punch: "tone", duck: "effects", timing: "timing", fadeIn: "effects", fadeOut: "effects",
};
/** Fields and words whose value can be told, not just explained. */
const TELLABLE: Partial<Record<Word, Topic>> = { key: "key", sync: "timing", dropMoment: "drop", balance: "balance", good: "check", natural: "check", energy: "check", clash: "check", bad: "why" };

function sizeOf(hits: Hit[]): Size {
  const words = hits.filter(isWord);
  if (words.some((h) => h.word === "max")) return "max";
  if (words.some((h) => h.word === "lot" || (h.word === "too" && /way|much too/.test(h.text)))) return "lot";
  if (words.some((h) => h.word === "little" || (h.word === "too" && /bit|little/.test(h.text)))) return "little";
  return "some";
}

/** Whether a clause says to make something so, rather than that it is ("make it muffled" · "it's muffled"). */
const MAKING = /(?:^| )(?:make|turn|give|want|get|go|should be|add|with)(?: |$)|(?:^| )(?:کن|کنش|بکن|بشه|باشه|شه|بده|بساز)(?: |$)/;

/** One clause's asks. `last` is what the clauses before it were about. */
function readClause(c: Clause, lang: Lang, last: { target: Target; dir: 1 | -1 | 0 | null; spans: Span[] }, question: boolean): { asks: Ask[]; avoid: Avoid; bare: boolean; said: typeof last } {
  const asks: Ask[] = [];
  const avoid: Avoid = { fields: [], parts: [] };
  let hits = c.hits;
  const words = () => new Set(hits.filter(isWord).map((h) => h.word));

  // "Louder than the beat": the beat is only what it's measured against.
  const than = hits.findIndex((h) => isWord(h) && h.word === "than");
  if (than >= 0) hits = hits.filter((h, i) => i < than || h.type !== "part");
  // «از بیت بلندتر»
  if (lang === "fa" && hits.some((h) => h.type === "pole" && /تر/.test(h.text))) {
    hits = hits.filter((h) => h.type !== "part" || !/(?:^| )از $/.test(` ${c.text.slice(0, h.at)}`) || hits.filter((x) => x.type === "part").length < 2);
  }
  // "The beat too".
  const closing = hits.at(-1);
  if (closing && isWord(closing) && closing.text === "too" && !c.text.slice(closing.at + 3).trim() && hits.at(-2)?.type === "part") hits = [...hits.slice(0, -1), { ...closing, word: "also" }];
  // "Louder, but not too much": gently, then.
  const checked = hits.findIndex((h, i) => i > 1 && isWord(h) && h.word === "too" && isWord(hits[i - 1]) && ["not", "dont", "except"].includes((hits[i - 1] as { word: Word }).word));
  const gently = checked > 0 && hits.slice(0, checked - 1).some((h) => h.type === "pole" || h.type === "field");
  if (gently) hits = hits.filter((_, i) => i !== checked && i !== checked - 1);
  // "Make the volume higher", "lower the vocal": up and down, not a pitch.
  const pitched = hits.some((h) => (h.type === "field" && h.field === "pitch") || (isWord(h) && (h.word === "key" || h.word === "octave"))) || c.amounts.some((a) => a.unit === "semitones");
  if (!pitched) {
    const thing = hits.some((h) => h.type === "field" || (isWord(h) && h.word === "master"));
    hits = hits.map((h) => (h.type === "pole" && h.field === "pitch" && (/^(higher|high|lower|low)$/.test(h.text) ? thing || (h.text === "lower" && hits.some((x) => x.type === "part")) : false) ? { type: "word", word: h.dir > 0 ? "up" : "down", text: h.text, at: h.at } : h));
  }
  let said = words();
  const has = (...any: Word[]) => any.some((w) => said.has(w));

  const spans = [...c.spans];
  for (const h of hits) if (h.type === "place") spans.push(placed(h.place, c.text, h.at, h.text.length));
  // "Before the drop": the word belongs to the place, it isn't a wish to compare.
  if (spans.some((s) => "side" in s && s.side) || hits.some((h) => isWord(h) && h.word === "dropMoment")) {
    hits = hits.filter((h, i) => !(isWord(h) && (h.word === "before" || h.word === "after") && hits[i + 1] && (hits[i + 1].type === "place" || (isWord(hits[i + 1]) && (hits[i + 1] as { word?: Word }).word === "dropMoment"))));
    said = words();
  }

  const parts = [...new Set(hits.filter((h) => h.type === "part").map((h) => (h as { part: Part }).part))];
  // "A deeper voice": whose pitch it is is in the words themselves.
  if (!parts.length && hits.some((h) => h.type === "pole" && /voice|صدا/.test(h.text) && h.field !== "level")) parts.push("vocal");
  // "This song", said along with a part of it, is only where the part is.
  const own = parts.length > 1 ? parts.filter((p) => p !== "all") : parts;
  const target: Target = { parts: own, lanes: c.lanes };

  // --- Leave it alone ---
  // "They don't fit together" is what's wrong, not what to leave.
  const misfit = has("dont") && hits.some((h) => isWord(h) && h.word === "sync" && /fit|match|work|go |line|هماهنگ|جور/.test(h.text));
  if (has("dont", "keepSame") && !has("keep") && !misfit) {
    const at = hits.findIndex((h) => isWord(h) && (h.word === "dont" || h.word === "keepSame"));
    const names = (h: Hit) => h.type === "field" || h.type === "pole" || (h.type === "part" && h.part !== "all") || (isWord(h) && (h.word === "key" || h.word === "sync"));
    const [before, after] = [hits.slice(0, at), hits.slice(at + 1)];
    // «بدون تغییر گام بهترش کن»: only what's named right after it; "sound good without changing the speed": all that is.
    const first = after.findIndex(names);
    const [left, rest] = first < 0 ? [before, []] : lang === "fa" ? [after.slice(first, first + 1), [...before, ...after.slice(first + 1)]] : [after, before];
    for (const h of left) {
      if (h.type === "field" || h.type === "pole") avoid.fields.push(h.field);
      if (h.type === "part" && h.part !== "all") avoid.parts.push(h.part);
      if (isWord(h) && h.word === "key") avoid.fields.push("pitch");
      if (isWord(h) && h.word === "sync") avoid.fields.push("timing");
    }
    const asking = (h: Hit) => h.type === "field" || h.type === "pole" || h.type === "vibe" || (isWord(h) && (WANTS.has(h.word) || ["best", "finish", "another"].includes(h.word)));
    // "Keep the vocal" on its own says nothing to do.
    if (!rest.some(asking)) return { asks, avoid, bare: false, said: last };
    hits = rest;
    said = words();
  }

  // "The bass is covering the vocal": it's the bass that's too much.
  const over = hits.findIndex((h) => h.type === "pole" && h.field === "level" && h.dir < 0 && /overpower|drown|cover|غالب|میپوش/.test(h.text));
  const culprit = over > 0 ? hits.slice(0, over).find((h) => h.type === "field" || h.type === "part") : undefined;
  if (culprit) {
    const who: Target = culprit.type === "part" ? { parts: [culprit.part], lanes: [] } : NONE;
    asks.push({ do: "turn", field: culprit.type === "field" ? culprit.field : "level", dir: -1, size: sizeOf(hits), target: who, spans });
    return { asks, avoid, bare: false, said: { target: who, dir: -1, spans } };
  }
  // «صداش تیزه»: the voice named only to say something of it.
  if (hits.some((h) => h.type === "vibe" || h.type === "pole" || (h.type === "field" && !/^صدا/.test(h.text)))) hits = hits.filter((h) => !(h.type === "field" && h.field === "level" && /^صدا/.test(h.text)));

  const fields = hits.filter((h): h is Extract<Hit, { type: "pole" | "field" }> => h.type === "pole" || h.type === "field");
  const vibes = hits.filter((h): h is Extract<Hit, { type: "vibe" }> => h.type === "vibe");
  const wants = hits.filter(isWord).filter((h) => WANTS.has(h.word));

  // "Put this song over that one".
  if (c.lanes.length >= 2 && !has("off", "mute", "only") && /(?:^| )(?:over|on top of|onto|with|together|on|روی|رو|با)(?: |$)/.test(c.text)) {
    asks.push({ do: "idea", want: has("duet") ? "duet" : has("blend") ? "blend" : "mashup", on: true, target: { parts: [], lanes: c.lanes }, spans });
    return { asks, avoid, bare: false, said: { target, dir: null, spans } };
  }

  // --- Asking ---
  if (has("why") || (has("bad") && question)) {
    // "Why is the voice so quiet?" has an answer of its own.
    asks.push({ do: "tell", topic: topicOf(c.text, hits.filter((h) => h.type !== "place" && !(isWord(h) && TELLABLE[h.word] === "why")), own) ?? "why", target });
    return { asks, avoid, bare: false, said: last };
  }
  if (has("changed")) {
    asks.push({ do: "tell", topic: "changes", target });
    return { asks, avoid, bare: false, said: last };
  }
  if (has("meaning") || (has("what") && question)) {
    const about = hits.find((h) => h.type === "pole" || h.type === "field" || h.type === "vibe" || h.type === "place" || (isWord(h) && (WANTS.has(h.word) || DOORS.has(h.word))));
    // "What is reverb?", «ریورب چیه؟» asks for the word; "what key is it in?", «گامش چیه؟» for this song's.
    const theWord =
      about &&
      (has("meaning") ||
        (lang === "fa"
          ? !(about.type === "field" && (about.field === "speed" || about.field === "pitch")) && !(isWord(about) && about.word === "key") && /^\s*(?:چیه|چیست|چی)/.test(c.text.slice(about.at + about.text.length))
          : /what(?: is| are|s) (?:an? )?$/.test(c.text.slice(0, about.at))));
    if (about && theWord) {
      const term = about.type === "vibe" ? `vibe:${about.vibe}` : about.type === "word" ? about.word : about.type === "place" ? about.place : about.type === "part" ? about.part : about.field;
      asks.push({ do: "explain", term });
      return { asks, avoid, bare: false, said: last };
    }
  }
  if (question && !has("able", "next", "names", "find", "best", "another")) {
    const topic = topicOf(c.text, hits, own);
    if (topic) {
      asks.push({ do: "tell", topic, target });
      return { asks, avoid, bare: false, said: last };
    }
  }
  if (has("check")) asks.push({ do: "tell", topic: "check", target });
  if (has("able")) asks.push({ do: "control", what: "help", spans });

  // --- Turning things ---
  const size = gently ? "little" : sizeOf(hits);
  const amounts = [...c.amounts];
  /** The way a field is to be turned, from the nearest word that says so: before it in English, after it in Persian. */
  const wayFor = (i: number): 1 | -1 | 0 | null => {
    const scan = (step: 1 | -1) => {
      for (let j = i + step; j >= 0 && j < hits.length; j += step) {
        const h = hits[j];
        if (h.type === "field" || h.type === "pole") return null;
        const way = wayOf(h);
        if (way !== null) return way;
        if (isWord(h) && h.word === "not") return 0;
      }
      return null;
    };
    return lang === "fa" ? (scan(1) ?? scan(-1)) : (scan(-1) ?? scan(1));
  };
  const turns: Extract<Ask, { do: "turn" }>[] = [];
  let bareFields = false;
  hits.forEach((h, i) => {
    if (h.type === "pole") {
      const before = hits.slice(0, i).reverse().find((x) => isWord(x) && ["too", "down", "not", "dont", "up", "lacking", "off"].includes(x.word)) as { word: Word } | undefined;
      let dir = h.dir as 1 | -1;
      if (!h.complaint) {
        if (before?.word === "too" || before?.word === "down") dir = -dir as 1 | -1;
        // "Not too loud": as it is, or nearly.
        if (before?.word === "too" && has("not", "dont")) return;
      } else if (MAKING.test(c.text) && !has("down", "off", "not", "too", "bad")) {
        // "Make it muffled": wanted, not wrong.
        dir = -dir as 1 | -1;
      }
      // A weak voice is thin; weak drums don't hit.
      const field = h.field === "bass" && dir > 0 && /weak|بیجون/.test(h.text) && own.some((p) => p === "drums" || p === "beat") ? "punch" : h.field;
      turns.push({ do: "turn", field, dir, size, target, spans });
    } else if (h.type === "field") {
      const way = wayFor(i);
      // "Reverb like a church": the sound asked for has it.
      if (way === null && !amounts.length && vibes.length) return;
      if (way === null && !amounts.length) bareFields = true;
      turns.push({ do: "turn", field: h.field, dir: way === 0 ? -1 : (way ?? 1), ...(way === 0 ? { off: true } : {}), size, target, spans });
    }
  });
  // To the left, to the right, back to the middle.
  if (has("left", "right", "center") && (turns.some((t) => t.field === "pan") || own.length || c.lanes.length)) {
    turns.splice(0, turns.length, ...turns.filter((t) => t.field !== "pan"));
    turns.push({ do: "turn", field: "pan", dir: has("left") ? -1 : 1, ...(has("center") ? { off: true } : {}), size, target, spans });
  }
  // "Louder" and "volume" about the same thing are one ask; a direction given wins over one assumed.
  const oneEach = turns.filter((t, i) => !turns.some((o, j) => j !== i && o.field === t.field && (j < i ? !(t.off && !o.off) : !!o.off && !t.off)));
  turns.length = 0;
  turns.push(...oneEach);

  // Numbers go to the field that can take them.
  for (const amount of amounts) {
    const field = FIELD_OF[amount.unit];
    const fits = (f: Field) =>
      amount.unit === "db" ? ["level", "bass", "mids", "treble"].includes(f)
      : amount.unit === "semitones" ? f === "pitch"
      : amount.unit === "bpm" ? f === "speed"
      : amount.unit === "beats" || amount.unit === "bars" ? f === "timing"
      : amount.unit === "seconds" ? f === "timing" || f === "fadeIn" || f === "fadeOut"
      : f !== "timing" && f !== "pitch";
    let turn = turns.find((t) => fits(t.field) && !t.amount);
    if (!turn) {
      const alone = field ?? (amount.unit === "percent" || amount.unit === "times" ? (own.length || c.lanes.length ? "level" : null) : null);
      // A number of bars or seconds with something else asked is that thing's business ("an 8 bar intro").
      if (!alone || ((amount.unit === "beats" || amount.unit === "seconds") && (wants.length || vibes.length || !(target.parts.length || target.lanes.length)))) continue;
      const way = hits.map(wayOf).find((w) => w === 1 || w === -1) ?? 1;
      turn = { do: "turn", field: alone, dir: way, size, target, spans };
      turns.push(turn);
    }
    if (amount.value < 0) turn.dir = -1;
    const noun = fields.some((f) => f.type === "field" && f.field === turn!.field) && !hits.some((h) => wayOf(h) !== null);
    turn.amount = { ...amount, value: Math.abs(amount.value), to: amount.unit !== "times" && (amount.to || amount.unit === "bpm" || (noun && amount.unit === "percent") || (has("set") && amount.unit === "percent")) };
    // "10 bpm faster" is by, not to.
    if (amount.unit === "bpm" && !amount.to && amount.value < 40) turn.amount.to = false;
  }
  // "Tempo 120".
  const speed = turns.find((t) => t.field === "speed" && !t.amount);
  const bpm = speed && /(?:^| )(\d{2,3}(?:\.\d+)?)(?: |$)/.exec(c.text);
  if (bpm && Number(bpm[1]) >= 50 && Number(bpm[1]) <= 220) speed.amount = { unit: "bpm", value: Number(bpm[1]), to: true };
  // Twice as loud, half the reverb.
  if (has("twice", "half") && !amounts.length) for (const t of turns) if (t.field !== "fadeIn" && t.field !== "fadeOut") t.amount = { unit: "times", value: has("twice") ? 2 : 0.5, to: false };

  const doing = turns.length > 0;
  // "The chorus on the drop" is an idea; "less bass on the drop" says where.
  const dropAt = hits.find((h) => isWord(h) && h.word === "dropMoment");
  const reverse = has("reverse") && !has("swell");
  const cutting = has("cut") || (has("off") && !doing && !own.length && !c.lanes.length && !wants.some((w) => w.word !== "dropMoment") && !vibes.length);
  const silencing = !doing && (own.some((p) => p !== "all") || c.lanes.length > 0) && !wants.some((w) => w.word !== "dropMoment") && !vibes.length && !DOORS_IN(hits);
  if (dropAt && (doing || reverse || has("play", "loopOn") || wants.some((w) => w.word !== "dropMoment" && w.word !== "good" && !AT_THE_DROP.has(w.word)) || (silencing && has("off", "mute", "only", "cut")))) {
    spans.push(placed("drop", c.text, dropAt.at, dropAt.text.length));
    wants.splice(wants.indexOf(dropAt as (typeof wants)[number]), 1);
  }

  if (doing) asks.push(...turns);
  else if (reverse) asks.push({ do: "reverse", on: !has("off", "not", "undo"), target, spans });
  else if (silencing) {
    const named = own.filter((p) => p !== "all");
    const who: Target = { parts: named, lanes: c.lanes };
    if (has("only") && !has("off", "mute", "up", "down")) asks.push({ do: "only", target: who, spans });
    else if (has("unmute")) asks.push({ do: "mute", on: false, target: who, spans });
    else if (has("off", "mute", "cut", "except")) asks.push(has("except") && !has("mute") ? { do: "only", target: who, spans } : { do: "mute", on: true, target: who, spans });
    else {
      const way = hits.map(wayOf).find((w) => w === 1 || w === -1) ?? null;
      if (way !== null) asks.push({ do: "turn", field: "level", dir: way, size, target: who, spans });
    }
  } else if (cutting && spans.length && !wants.some((w) => w.word !== "dropMoment")) {
    asks.push({ do: "cut", spans });
  }
  if (has("instrumental")) asks.push({ do: "mute", on: true, target: { parts: ["vocal"], lanes: [] }, spans });

  // --- Ideas and sounds ---
  const off = has("off", "mute", "not", "undo") && !doing && !misfit;
  const drop = wants.find((w) => w.word === "dropMoment");
  const intro = spans.some((s) => "place" in s && s.place === "intro");
  for (const h of wants) {
    // "A shorter intro" is about the intro, not the song.
    const want = (intro && h.word === "short" ? "rightAway" : intro && h.word === "extended" ? "longIntro" : h.word) as Want;
    if (h === drop && (wants.some((w) => AT_THE_DROP.has(w.word)) || (doing && !hits.some((x) => x.type === "place")))) continue;
    // A sound of its own already says it ("slowed and sad"), and "good" is what every request is for.
    if (want === "good" && (asks.length || wants.length > 1 || vibes.length || has("finish", "best"))) continue;
    // "Pumping bass" and "a hard kick" turned something already; "in tune" and "key" next to a pitch is that pitch.
    if (want === "key" && doing && turns.some((t) => t.field === "pitch")) continue;
    if (want === "sync" && (has("find") || wants.some((w) => STYLES.has(w.word)) || turns.some((t) => t.field === "timing"))) continue;
    if (want === "octave" && (amounts.some((a) => a.unit === "semitones") || turns.some((t) => t.field === "pitch"))) continue;
    if (want === "layer" && wants.some((w) => ["harmony", "double", "octave", "choir"].includes(w.word))) continue;
    if (asks.some((a) => a.do === "idea" && a.want === want)) continue;
    // "Not in tune", "it isn't balanced": wanted, not to be taken off.
    const on = !off || (!has("off", "mute", "undo") && ["good", "sync", "key", "balance", "natural", "noGaps", "energy", "clash"].includes(want));
    asks.push({ do: "idea", want, on, ...(want === "octave" || want === "key" ? { up: !has("down") && !/low|down|پایین|بم/.test(c.text) } : {}), target, spans });
  }
  for (const v of vibes) if (!asks.some((a) => a.do === "vibe" && a.id === v.vibe)) asks.push({ do: "vibe", id: v.vibe, on: !off, target, spans });

  // --- Around the studio ---
  if (has("loopOff")) asks.push({ do: "loop", on: false, spans: [] });
  else if (has("loopOn")) asks.push({ do: "loop", on: true, spans });
  for (const h of hits.filter(isWord)) {
    // "Shorter, for Instagram" says what for.
    if (h.word === "video" && has("short")) continue;
    if (DOORS.has(h.word) && !has("check") && !asks.some((a) => a.do === "open" && a.what === h.word) && !(h.word === "library" && has("find")) && !(h.word === "save" && has("keep"))) asks.push({ do: "open", what: h.word as Door, target });
  }
  if (has("find")) asks.push({ do: "find", kind: firstOf(c.text, { vocals: /vocal|voice|singer|acapella|وکال|خواننده/, beat: /beat|instrumental|drum|بیت|ریتم/ }) });
  for (const h of hits.filter(isWord)) {
    if (!CONTROLS.has(h.word)) continue;
    const what = h.word as Control;
    // "Remove everything after 3:00".
    if (what === "undoAll" && spans.length) {
      asks.push({ do: "cut", spans });
      continue;
    }
    if (asks.some((a) => a.do === "control" && a.what === what)) continue;
    // "Undo the reverb", "go back to the old bass": that one thing, already turned off above.
    if (what === "undo" && asks.length) continue;
    // "Play it back from the chorus" plays; "before" in the middle of something else is about time.
    if ((what === "before" || what === "after") && asks.length) continue;
    if (what === "stop" && asks.length) continue;
    // "Like it's playing in the next room".
    if (what === "play" && asks.length && /playing/.test(h.text)) continue;
    asks.push({ do: "control", what, spans });
  }

  // --- The last thing, further or on something else ---
  if (!asks.length) {
    const way = hits.map(wayOf).find((w) => w !== null) ?? null;
    if (has("not") && own.length) return { asks, avoid: { fields: [], parts: own }, bare: false, said: last };
    if (has("also") && !empty(target)) asks.push({ do: "again", dir: 0, size, target });
    else if (way !== null && empty(target) && !spans.length) asks.push({ do: "again", dir: way === 1 ? 1 : -1, size, target: NONE });
    else if (/more|بیشتر/.test(c.text) && empty(target) && !spans.length) asks.push({ do: "again", dir: 1, size, target: NONE });
    else if ((has("lot", "max") || has("little")) && empty(target) && !spans.length && !has("yes", "no", "thanks", "praise", "bad")) asks.push({ do: "again", dir: has("little") ? 0 : 1, size, target: NONE });
  }
  if (!asks.length) {
    const talk = hits.filter(isWord).find((h) => TALK.has(h.word));
    if (talk) asks.push({ do: "talk", what: talk.word as Extract<Ask, { do: "talk" }>["what"] });
  }

  // A style first, then what's turned on top of it.
  asks.sort((a, b) => Number(b.do === "idea" || b.do === "vibe") - Number(a.do === "idea" || a.do === "vibe"));

  const bare = !asks.length ? (own.length > 0 || c.lanes.length > 0) && !has("dont", "keepSame") : bareFields && turns.every((t) => t.dir === 1 && !t.amount) && asks.length === turns.length;
  const dir = turns.length ? (turns[0].off ? 0 : turns[0].dir) : null;
  return { asks, avoid, bare, said: { target: empty(target) ? last.target : target, dir, spans: spans.length ? spans : last.spans } };
}

/** Which of `kinds` is said first. */
function firstOf<K extends string>(text: string, kinds: Record<K, RegExp>): K | null {
  const spots = (Object.entries(kinds) as [K, RegExp][]).map(([kind, word]) => ({ kind, at: text.search(word) })).filter((x) => x.at >= 0);
  return spots.sort((a, b) => a.at - b.at)[0]?.kind ?? null;
}

const DOORS_IN = (hits: Hit[]) => hits.some((h) => isWord(h) && (DOORS.has(h.word) || h.word === "find" || h.word === "loopOn"));

/** What a question is about. */
function topicOf(text: string, hits: Hit[], parts: Part[]): Topic | null {
  const word = (...any: Word[]) => hits.some((h) => isWord(h) && any.includes(h.word));
  if (word("dropMoment", "bigDrop")) return "drop";
  if (/when|where|what time|کی |کجا|چه موقع/.test(text) && (hits.some((h) => h.type === "place" && h.place === "entry") || parts.includes("vocal"))) return "entry";
  if (/how long|length|duration|minutes|چند دقیقه|چقدر طول|مدت|طولش/.test(text)) return "length";
  if (hits.some((h) => h.type === "place") && !hits.some((h) => h.type === "pole" || h.type === "field")) return "parts";
  if (/what (songs?|tracks?|lanes?|lines?)|which (songs?|tracks?|lanes?)|whats in|what is in|چه اهنگ|چی توش/.test(text)) return "lanes";
  const field = hits.find((h): h is Extract<Hit, { type: "pole" | "field" }> => h.type === "pole" || h.type === "field");
  if (field && !word("up", "down", "off", "polite")) return TOPIC_OF[field.field];
  for (const h of hits) if (isWord(h) && TELLABLE[h.word] && !word("polite", "up", "off")) return TELLABLE[h.word]!;
  return null;
}

/** Sentences, with whether each one asks rather than tells. */
function questionAt(text: string, hits: Hit[], from: number, to: number): boolean {
  const end = /[.?!;]/.exec(text.slice(to))?.[0];
  const inside = hits.filter((h) => h.at >= from && h.at < to && isWord(h)) as Extract<Hit, { type: "word" }>[];
  const first = inside[0]?.word;
  if (inside.some((h) => h.word === "polite" || h.word === "howto")) return false;
  if (first && ["why", "what", "where", "when", "which", "how", "check"].includes(first)) return true;
  // "Is it too loud" asks; "the vocal is too loud" says so.
  if (first === "is" && !hits.some((h) => h.at >= from && h.at < inside[0].at)) return true;
  if (inside.some((h) => ["what", "where", "when", "which", "how"].includes(h.word) && /[\u0600-\u06FF]/.test(h.text))) return true;
  if (end !== "?") return false;
  // "Louder?" and "make it louder?" still ask for it; "the vocal's too loud?" wonders.
  return !MAKING.test(text.slice(from, to)) && !inside.some((h) => wayOf(h) !== null && h.word !== "too") && !hits.some((h) => h.at >= from && h.at < to && h.type === "pole" && !h.complaint);
}

/** Reads a request. `lanes`: what's in the mix, so a song can be called by its name. */
export function understand(raw: string, lanes: { id: string; title: string }[] = []): Request {
  const read = readText(raw);
  const { lang } = read;
  const named = namedLanes(read.text, lanes);
  let text = read.text;
  // A song's name isn't a request: "Louder Than Bombs" isn't louder.
  for (const n of named) text = text.slice(0, n.at) + " ".repeat(n.length) + text.slice(n.at + n.length);
  text = ` ${countsToDigits(fixTypos(text, KNOWN_WORDS))} `;
  // "No, the beat" · «نه، بیت» · "I meant the beat": what was just done, on something else.
  const against = /^ (?:(?:no|nope|nah|نه)(?= [,.!])|(?:no )?(?:i meant|i mean|i said)(?= )|منظورم)/.exec(text);
  if (against && text.slice(against[0].length).replace(/[ ,.!]/g, "")) text = " ".repeat(against[0].length) + text.slice(against[0].length);
  const contradicts = !!against;
  if (/^ (?:no|nope|nah|no thanks?|no thank you|not now|نه|نخیر|نه مرسی|نه ممنون)[ .!,]*$/.test(text)) return { lang, asks: [{ do: "talk", what: "no" }], avoid: { fields: [], parts: [] }, unknown: [] };
  if (/^ چطوری?[ .!?,]*$/.test(text)) return { lang, asks: [{ do: "talk", what: "hello" }], avoid: { fields: [], parts: [] }, unknown: [] };
  const timed = takeSpans(text);
  const counted = takeAmounts(timed.text);
  const { hits, unknown } = look(counted.text);
  const plain = counted.text;

  const covered = (at: number) => hits.some((h) => at >= h.at && at < h.at + h.text.length);
  const cuts = [...plain.matchAll(JOINT)].filter((m) => !covered(m.index + 1)).map((m) => ({ from: m.index, to: m.index + m[0].length }));
  const clauses: (Clause & { from: number; to: number })[] = [];
  let from = 0;
  for (const cut of [...cuts, { from: plain.length, to: plain.length }]) {
    const to = cut.from;
    const inside = (at: number) => at >= from && at < Math.max(to, from + 1);
    clauses.push({
      from,
      to,
      text: plain.slice(from, to),
      hits: hits.filter((h) => inside(h.at)).map((h) => ({ ...h, at: h.at - from })),
      spans: timed.spans.filter((s) => inside(s.at)).map((s) => s.value),
      amounts: counted.amounts.filter((a) => inside(a.at)).map((a) => a.value),
      lanes: named.filter((n) => inside(n.at + 1)).map((n) => n.value),
    });
    // The space before the next clause's first word stays with it.
    from = cut.to - 1;
  }

  const howto = hits.some((h) => isWord(h) && h.word === "howto");
  const avoid: Avoid = { fields: [], parts: [] };
  const asks: Ask[] = [];
  let last: { target: Target; dir: 1 | -1 | 0 | null; spans: Span[] } = { target: NONE, dir: null, spans: [] };
  /** Fields or parts named with nothing said yet about them: "bass and treble up". */
  let waiting: { asks: Ask[]; target: Target } = { asks: [], target: NONE };
  for (const clause of clauses) {
    if (!clause.hits.length && !clause.lanes.length && !clause.spans.length && !clause.amounts.length) continue;
    // "…but not too much": the last one, gently.
    const words = clause.hits.map((h) => (isWord(h) ? h.word : null));
    const before = asks.at(-1);
    if (before?.do === "turn" && words.every((w) => w && ["not", "dont", "except", "too", "lot", "little", "enough", "max"].includes(w)) && words.some((w) => w === "not" || w === "dont" || w === "except")) {
      before.size = "little";
      continue;
    }
    const got = readClause(clause, lang, last, questionAt(plain, hits, clause.from, clause.to));
    avoid.fields.push(...got.avoid.fields);
    avoid.parts.push(...got.avoid.parts);
    const own: Target = { parts: [...new Set(clause.hits.flatMap((h) => (h.type === "part" ? [h.part] : [])))], lanes: clause.lanes };
    if (got.bare) {
      if (!got.asks.length) {
        // "Louder vocals and beat": the part joins what was just asked, else what's asked next.
        if (before && "target" in before && !waiting.asks.length && ["turn", "mute", "only"].includes(before.do)) asks.push(...asks.filter((a) => a.do === before.do && "target" in a && a.target === before.target).map((a) => ({ ...a, target: own }) as Ask));
        else waiting.target = { parts: [...waiting.target.parts, ...own.parts], lanes: [...waiting.target.lanes, ...own.lanes] };
      } else if (last.dir !== null && before?.do === "turn") {
        // "More bass and treble".
        asks.push(...got.asks.map((a) => (a.do === "turn" ? { ...a, dir: before.dir, off: before.off, target: empty(a.target) ? before.target : a.target, spans: a.spans.length ? a.spans : before.spans } : a)));
      } else waiting.asks.push(...got.asks);
      last = { ...got.said, dir: last.dir };
      continue;
    }
    const turned = got.asks.find((a): a is Extract<Ask, { do: "turn" }> => a.do === "turn");
    for (const w of waiting.asks) asks.push(turned && w.do === "turn" ? { ...w, dir: turned.dir, off: turned.off, size: turned.size, target: empty(w.target) ? turned.target : w.target, spans: turned.spans } : w);
    for (const ask of got.asks) {
      if (!("target" in ask)) {
        asks.push(ask);
        continue;
      }
      // Named just before ("the vocal and the beat louder"), or still what the last clause was about ("vocal louder and wider").
      const merged: Target = empty(waiting.target) ? ask.target : { parts: [...new Set([...waiting.target.parts, ...ask.target.parts])], lanes: [...new Set([...waiting.target.lanes, ...ask.target.lanes])] };
      const carries = ask.do === "turn" || ask.do === "reverse" || ask.do === "vibe";
      const it = clause.hits.some((h) => isWord(h) && h.word === "it") && clause.text.trim().split(" ").length > 3;
      asks.push({ ...ask, target: empty(merged) && carries && !it ? last.target : merged });
    }
    waiting = { asks: [], target: NONE };
    last = got.said;
  }
  // "Split the beat into drums and bass": what it's split into, not things to turn up.
  if (!asks.some((a) => a.do === "open" && (a.what === "split" || a.what === "removeSinger"))) asks.push(...waiting.asks);
  if (!asks.length && !empty(waiting.target)) asks.push({ do: "again", dir: 0, size: "some", target: waiting.target, ...(contradicts || avoid.parts.length ? { instead: true } : {}) });

  // Small talk only counts when nothing's asked: "great, now louder".
  const real = asks.filter((a) => a.do !== "talk");
  const kept = real.length ? real : asks.slice(0, 1);
  // Going back or keeping is said first or last, never both of the same.
  const seen = new Set<string>();
  const once = kept.filter((a) => {
    const key = JSON.stringify(a);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { lang, asks: howto ? once.map((a) => ({ ...a, howto: true })) : once, avoid: { fields: [...new Set(avoid.fields)], parts: [...new Set(avoid.parts)] }, unknown };
}
