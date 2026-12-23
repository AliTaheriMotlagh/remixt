import type { IconName } from "@/components/Icon";
import { checkMix, harmonyOf, heardBalance, keysNow, leadOf, type Check, type Idea, type Session } from "../aiIdeas";
import { diffMix } from "../aiExplain";
import { useAiTrial } from "../aiTrial";
import { adviseShift } from "../harmony";
import { keyFit } from "../musicKey";
import { scoreMix } from "../mixScore";
import { effectiveKey, laneName, type LaneFx, type StudioLane } from "../studioStore";
import { recipe, VIBE_PREFIX } from "./vibes";
import type { Door, Topic } from "./understand";
import { barOf, drops, PLACE_NAME, singing, songParts, type Stage } from "./where";
import { bpmOf, clockOf, count, dbOf, keyOf, listOf, num, percentOf, say, semitonesOf, type Say } from "./words";

// What the assistant knows and can tell: what's wrong with the mix and why,
// its keys, speeds and parts — always with the numbers that were measured —
// what each word of the trade means, and what every idea is called in Persian.

// --- Names ------------------------------------------------------------------------------------------------

const IDEA_FA: Record<string, string> = {
  "auto-good": "بهترش کن: همه‌ی اصلاح‌ها",
  "ask-parts": "بیت، جدا به درام و بیس و ملودی",
  "sync-perfect": "هماهنگی کامل",
  "sync-beat-leads": "سرعت و گام از بیت",
  "sync-vocal-leads": "سرعت و گام از خواننده",
  "sync-middle": "وسط راه، هر دو کمی",
  "sync-straight-in": "شروع خوندن از همون اول",
  "sync-long-intro": "اینتروی بلند",
  "sync-tight": "بدون فاصله‌ی خالی",
  "fix-start": "حذف سکوت اول",
  "fix-late-entry": "خواننده زودتر بیاد",
  "fix-intro": "یک اینتروی کوتاه",
  "fix-gap": "بستن فاصله‌ی خالی",
  "fix-vocal-clash": "جدا کردن دو صدا از هم",
  "full-radio": "نسخه‌ی رادیویی",
  "full-club": "ریمیکس کلاب",
  "full-short": "نسخه‌ی کوتاه",
  "full-lofi": "لوفای",
  "full-chill": "چیل و آروم",
  "full-hard": "هارد",
  "full-festival": "فستیوال",
  "full-slowed": "اسلو + ریورب",
  "full-sped-up": "تندشده",
  "moment-chorus-drop": "کورس روی دراپ",
  "moment-big-drop": "دراپ بزرگ",
  "moment-build": "بیلدآپ",
  "moment-stutter": "تکرار کلمه‌ی اول",
  "moment-swell": "موج برعکس قبل از خوندن",
  "moment-filter": "شروع خفه که باز می‌شه",
  "moment-acapella": "لحظه‌ی بدون موزیک",
  "moment-beat-switch": "عوض شدن بیت",
  "moment-dynamics": "اوج گرفتن کورس‌ها",
  "moment-pump": "بیت پامپ‌دار",
  "moment-gate": "بیلدآپ گیت‌دار",
  "parts-drop": "قطع و وصل درام",
  "parts-intro": "اینترو فقط با ملودی",
  "parts-breakdown": "بریک‌داون",
  "sound-pro": "میکس حرفه‌ای",
  "sound-fitted": "صدای تنظیم‌شده",
  "sound-balanced": "تمیز و متعادل",
  "sound-upfront": "خواننده جلو",
  "sound-wide": "پهن و بزرگ",
  "sound-lofi": "صدای لوفای",
  "sound-punch": "کوبنده",
  "sound-echo": "اکوی آخر جمله‌ها",
  "layer-double": "دابل وکال",
  "layer-octave-down": "یک اکتاو پایین‌تر زیر صدا",
  "layer-octave-up": "یک اکتاو بالاتر روی صدا",
  "layer-fifth": "هارمونی",
  "layer-choir": "گروه کر",
  "remixer-radio": "ترتیب اصلی آهنگ",
  "remixer-hook-first": "اول کورس",
  "remixer-short": "نسخه‌ی کوتاه",
  "remixer-extended": "نسخه‌ی بلند",
  "remixer-chops": "تکه‌تکه کردن صدا",
  "key-part": "درست کردن گام یک قسمت",
  "new-song": "یک آهنگ تازه از همه",
  "beatmaker-sync": "همه‌ی خط‌ها روی یک سرعت",
};
const FIX_FA: Record<string, string> = { sync: "سرعت و زمان‌بندی", key: "گام", length: "پایان", balance: "بلندی صداها" };

/** What an idea is called in both languages. */
export function ideaName(idea: Idea): Say {
  if (idea.id.startsWith("fix:")) return say(idea.title, `اصلاح ${idea.id.slice(4).split("+").map((f) => FIX_FA[f] ?? f).join(" و ")}`);
  if (idea.id.startsWith(VIBE_PREFIX)) return say(idea.title, recipe(idea.id.slice(VIBE_PREFIX.length))?.fa.title ?? idea.title);
  if (idea.id.startsWith("mash-duet:")) return say(idea.title, "دوئت");
  if (idea.id.startsWith("mash-blend:")) return say(idea.title, "وصل دو آهنگ مثل دی‌جی");
  if (idea.id.startsWith("mash-swap:")) return say(idea.title, "صدای این روی موزیک اون");
  return say(idea.title, IDEA_FA[idea.id] ?? idea.title);
}

// --- What's wrong -----------------------------------------------------------------------------------------

/** A check of the mix, said in Persian from the same measurements. */
function checkFa(c: Check, session: Session, lanes: StudioLane[]): string {
  const { pair } = session;
  const vocal = lanes.find((l) => l.laneId === session.vocal?.laneId);
  const beat = lanes.find((l) => l.laneId === session.beat?.laneId);
  const good = c.status === "good";
  if (c.id === "speed" && pair && vocal && beat) {
    const [v, b] = [bpmOf(pair.reading * vocal.tempoRatio).fa, bpmOf(pair.beatBpm * beat.tempoRatio).fa];
    return good ? `سرعت: خواننده و بیت هم‌سرعتن (${b})` : `سرعت: خواننده ${v} و بیت ${b}؛ از هم جدا می‌افتن`;
  }
  if (c.id === "timing") return good ? "زمان‌بندی: جمله‌ها روی ضرب بیت می‌شینن" : "زمان‌بندی: جمله‌ها روی ضرب بیت نمی‌افتن";
  if (c.id === "key" && pair && vocal && beat) {
    const scan = harmonyOf(session, { vocal, beat });
    if (scan) {
      const advice = adviseShift(scan);
      const now = percentOf(scan.now.inChord).fa;
      return good
        ? `گام: هماهنگه، ${now} نت‌ها توی آکوردهای بیته`
        : `گام: فقط ${now} نت‌ها توی آکوردهای بیته${advice.shift ? `؛ با ${semitonesOf(advice.shift).fa} ${advice.shift > 0 ? "بالاتر" : "پایین‌تر"} می‌شه ${percentOf(advice.best.inChord).fa}` : ""}`;
    }
    const { vocalKey, beatKey } = keysNow(pair, vocal, beat);
    return `گام: ${keyOf(vocalKey).fa} روی ${keyOf(beatKey).fa}؛ ${good ? "به هم می‌خورن" : "با هم نمی‌خونن"}`;
  }
  if (c.id === "volume" && vocal && beat) {
    const db = heardBalance(session, lanes, vocal, beat);
    if (good) return "بلندی: خواننده و بیت متعادلن";
    const by = db === null ? "" : ` (${dbOf(db).fa})`;
    return (db ?? (/buried/.test(c.text) ? -1 : 1)) < 0 ? `بلندی: صدای خواننده زیر بیت گم شده${by}` : `بلندی: خواننده از بیت خیلی بلندتره${by}`;
  }
  if (c.id === "natural") return "طبیعی بودن: صدا زیاد کشیده یا جابه‌جا شده و ممکنه مصنوعی بشه";
  if (c.id === "lanes") return good ? "همه‌ی خط‌ها هم‌سرعتن" : "بعضی خط‌ها با سرعت دیگه‌ای پخش می‌شن";
  if (c.id === "length") return good ? "پایان: خواننده و بیت با هم تموم می‌شن" : /keeps singing/.test(c.text) ? "پایان: بیت تموم می‌شه ولی خواننده هنوز می‌خونه" : "پایان: بیت خیلی بعد از خواننده ادامه داره";
  return c.label;
}

export type Finding = { id: string; status: Check["status"]; fix: Check["fix"]; text: Say };

export function findings(session: Session, lanes: StudioLane[]): Finding[] {
  return checkMix(session, lanes).map((c) => ({ id: c.id, status: c.status, fix: c.fix, text: say(`${c.label}: ${c.text}`, checkFa(c, session, lanes)) }));
}

// --- What there is to tell --------------------------------------------------------------------------------

const CHANGE_FA: Record<string, string> = { Speed: "سرعت", Key: "گام", Volume: "بلندی", "On / off": "روشن/خاموش", Starts: "شروع", Cut: "برش", Ends: "پایان", Sound: "افکت", "Volume moves": "حرکت صدا", "Filter sweep": "فیلتر" };

function fxWords(fx: LaneFx): Say[] {
  const out: Say[] = [];
  const add = (v: number, en: string, fa: string) => v > 0.005 && out.push(say(`${en} ${percentOf(v).en}`, `${fa} ${percentOf(v).fa}`));
  add(fx.reverb, "reverb", "ریورب");
  add(fx.delay, "echo", "اکو");
  add(fx.width, "width", "پهنا");
  add(fx.drive, "drive", "درایو");
  add(fx.duck, "ducking", "داکینگ");
  for (const [v, en, fa] of [[fx.eqLow, "bass", "بیس"], [fx.eqMid, "mids", "میانی"], [fx.eqHigh, "highs", "زیر"]] as const) if (v) out.push(say(`${en} ${v > 0 ? "+" : "−"}${dbOf(v).en}`, `${fa} ${dbOf(v).fa} ${v > 0 ? "بیشتر" : "کمتر"}`));
  if (fx.compress) out.push(say("compressor", "کمپرسور"));
  if (fx.highpass > 25) out.push(say("low cut", "حذف بم"));
  if (fx.lowpass < 19000) out.push(say("high cut", "حذف زیر"));
  return out;
}

/** The answer to a question about the mix, line by line. */
export function tell(topic: Topic, stage: Stage & { session: Session }): Say[] {
  const { session, lanes, duration } = stage;
  const { pair } = session;
  const vocal = lanes.find((l) => l.laneId === session.vocal?.laneId) ?? null;
  const beat = lanes.find((l) => l.laneId === session.beat?.laneId) ?? null;
  const all = findings(session, lanes);
  const about = (id: string) => all.filter((f) => f.id === id).map((f) => f.text);
  const both = say("I need a vocal and a beat in the mix to tell that.", "برای گفتن این، باید هم خواننده و هم بیت توی میکس باشه.");
  switch (topic) {
    case "why":
    case "check": {
      const wrong = all.filter((f) => f.status !== "good");
      const total = pair ? scoreMix(session, lanes).total : null;
      const score = total === null ? null : say(`The mix scores ${total} out of 100.`, `امتیاز میکس ${num(total).fa} از ۱۰۰ه.`);
      if (!wrong.length) return [say("I don't hear anything wrong: speed, timing, key and volumes all fit.", "ایرادی نمی‌شنوم: سرعت، زمان‌بندی، گام و بلندی‌ها درستن."), ...(score ? [score] : [])];
      return [...(score ? [score] : []), ...wrong.map((f) => f.text)];
    }
    case "changes": {
      const { trial } = useAiTrial.getState();
      if (!trial?.ideas.length) return [say("Nothing is being tried: the mix is as you left it.", "الان چیزی در حال امتحان نیست؛ میکس همون‌طوریه که گذاشتی.")];
      const diff = diffMix(trial.baseline, trial.result);
      const changed = diff.lanes.filter((l) => l.status !== "same");
      return changed.slice(0, 8).map((l) =>
        say(l.status === "added" ? `${l.name}: added` : l.status === "removed" ? `${l.name}: taken out` : `${l.name}: ${l.changes.map((c) => `${c.label.toLowerCase()} ${c.value}`).join(", ")}`, l.status === "added" ? `${l.name}: اضافه شد` : l.status === "removed" ? `${l.name}: برداشته شد` : `${l.name}: ${l.changes.map((c) => CHANGE_FA[c.label] ?? c.label).join("، ")} عوض شد`)
      );
    }
    case "key": {
      if (pair && vocal && beat) {
        const { vocalKey, beatKey } = keysNow(pair, vocal, beat);
        const fit = keyFit(vocalKey, beatKey);
        const ok = fit === "same" || fit === "relative" || fit === "neighbour";
        return [say(`The vocal is in ${keyOf(vocalKey).en} and the beat in ${keyOf(beatKey).en}${ok ? ": they go together." : ": those two rub."}`, `خواننده ${keyOf(vocalKey).fa} و بیت ${keyOf(beatKey).fa}؛ ${ok ? "به هم می‌خورن." : "با هم نمی‌خونن."}`), ...about("key")];
      }
      const keyed = lanes.filter((l) => effectiveKey(l));
      return keyed.length ? keyed.map((l) => say(`${laneName(l)}: ${keyOf(effectiveKey(l)!).en}`, `${laneName(l)}: ${keyOf(effectiveKey(l)!).fa}`)) : [both];
    }
    case "speed":
      return [say(`The song plays at ${bpmOf(stage.projectBpm).en}.`, `آهنگ با سرعت ${bpmOf(stage.projectBpm).fa} پخش می‌شه.`), ...about("speed")];
    case "length": {
      const sung = singing(stage);
      return [say(`It's ${clockOf(duration).en} long${sung ? `, with singing from ${clockOf(sung.start).en} to ${clockOf(sung.end).en}` : ""}.`, `طولش ${clockOf(duration).fa}ه${sung ? ` و از ${clockOf(sung.start).fa} تا ${clockOf(sung.end).fa} خونده می‌شه` : ""}.`), ...about("length")];
    }
    case "drop": {
      const at = drops(stage);
      return at.length
        ? [say(`The beat lifts most at ${listOf(at.map((r) => clockOf(r.start))).en}.`, `بزرگ‌ترین اوج بیت در ${listOf(at.map((r) => clockOf(r.start))).fa}ه.`)]
        : [say("This beat has no clear drop.", "این بیت دراپ مشخصی نداره.")];
    }
    case "entry": {
      const sung = singing(stage);
      return sung ? [say(`The voice comes in at ${clockOf(sung.start).en}, after ${count(sung.start / barOf(stage), "bar", "bars", "").en}.`, `خواننده در ${clockOf(sung.start).fa} شروع می‌کنه، بعد از ${num(sung.start / barOf(stage)).fa} میزان.`)] : [both];
    }
    case "balance":
      return about("volume").length ? about("volume") : [both];
    case "timing":
      return about("timing").length ? [...about("timing"), ...(pair ? scoreMix(session, lanes).parts.filter((p) => p.id === "groove").map((p) => say(p.text.charAt(0).toUpperCase() + p.text.slice(1), `نشستن روی ریتم: ${percentOf(p.score).fa}`)) : [])] : [both];
    case "tone":
    case "effects": {
      const rows = lanes.map((l) => ({ l, fx: fxWords(l.fx) })).filter((r) => r.fx.length);
      return rows.length ? rows.slice(0, 8).map(({ l, fx }) => say(`${laneName(l)}: ${listOf(fx).en}`, `${laneName(l)}: ${listOf(fx).fa}`)) : [say("No effects anywhere yet: every line plays as recorded.", "هنوز هیچ افکتی نیست؛ همه‌چیز مثل ضبط اصلی پخش می‌شه.")];
    }
    case "lanes": {
      const main = lanes.filter((l) => !leadOf(l.laneId));
      return [say(`${count(lanes.length, "line", "lines", "").en} in the mix: ${main.map(laneName).slice(0, 8).join(", ")}.`, `${num(lanes.length).fa} خط توی میکسه: ${main.map(laneName).slice(0, 8).join("، ")}.`)];
    }
    case "parts": {
      const parts = songParts(stage);
      return parts.length ? parts.map((p) => say(`${clockOf(p.start).en} ${PLACE_NAME[p.place].en}`, `${clockOf(p.start).fa} ${PLACE_NAME[p.place].fa}`)) : [both];
    }
  }
}

// --- What words mean --------------------------------------------------------------------------------------

const TERMS: Record<string, Say> = {
  level: say("Volume: how loud a line plays against the others.", "ولوم: این‌که هر خط نسبت به بقیه چقدر بلند باشه."),
  speed: say("Speed (tempo) is counted in beats per minute, BPM. Changing it here leaves the pitch alone.", "سرعت یا تمپو با تعداد ضرب در دقیقه (BPM) شمرده می‌شه. اینجا عوض کردنش زیر و بمی صدا رو تغییر نمی‌ده."),
  pitch: say("Pitch: how high or low the notes are, counted in semitones. 12 semitones is an octave.", "پیچ: زیر و بمی نت‌ها که با نیم‌پرده شمرده می‌شه. ۱۲ نیم‌پرده یک اکتاوه."),
  reverb: say("Reverb: the sound of a room around a voice. More of it sounds bigger and further away.", "ریورب: صدای فضای دور خواننده. هرچی بیشتر، بزرگ‌تر و دورتر."),
  echo: say("Echo (delay): the sound repeats after itself, in time with the beat.", "اکو یا دیلی: صدا بعد از خودش و هماهنگ با ریتم تکرار می‌شه."),
  bass: say("Bass: the lowest part of the sound, felt more than heard. Too much makes a mix muddy.", "بیس: بم‌ترین بخش صدا که بیشتر حس می‌شه. زیادش میکس رو گنگ می‌کنه."),
  mids: say("Mids: the middle of the sound, where voices and guitars live.", "فرکانس‌های میانی: جایی که صدای خواننده و گیتار هست."),
  treble: say("Treble (highs): the bright top of the sound. It makes words clear; too much is harsh.", "تریبل: بخش زیر و روشن صدا. کلمه‌ها رو واضح می‌کنه؛ زیادش گوش رو اذیت می‌کنه."),
  drive: say("Drive: gentle distortion that adds warmth or grit.", "درایو: کمی دیستورشن که صدا رو گرم یا زبر می‌کنه."),
  width: say("Width: how far a sound spreads between left and right.", "پهنا: این‌که صدا چقدر بین چپ و راست پخش بشه."),
  pan: say("Pan: placing a sound to the left or the right.", "پن: گذاشتن صدا سمت چپ یا راست."),
  punch: say("Punch: how hard the hits land. A compressor evens the sound so they hit firmly.", "پانچ: این‌که ضربه‌ها چقدر محکم باشن. کمپرسور صدا رو یکدست می‌کنه تا محکم‌تر بخوره."),
  duck: say("Ducking: the beat dips a little while someone sings, so the voice has room.", "داکینگ: وقتی خواننده می‌خونه بیت کمی پایین میاد تا جا باز بشه."),
  pump: say("Sidechain pumping: the music dips on every beat and swells back, so it breathes.", "پامپ یا ساید‌چین: موزیک با هر ضرب پایین می‌ره و برمی‌گرده، انگار نفس می‌کشه."),
  timing: say("Timing: whether the words land on the beat, early or late.", "زمان‌بندی: این‌که کلمه‌ها روی ضرب بیفتن، زودتر یا دیرتر."),
  fadeIn: say("Fade-in: the song starts silent and rises.", "فید این: آهنگ از سکوت آروم‌آروم بلند می‌شه."),
  fadeOut: say("Fade-out: the song gets quieter until it's gone.", "فید اوت: آهنگ آروم‌آروم کم می‌شه تا تموم بشه."),
  master: say("Mastering: the last step, which sets the finished song's tone and loudness. Streaming apps play songs at about −14 LUFS (a measure of loudness as we hear it).", "مسترینگ: قدم آخر که رنگ و بلندی نهایی آهنگ رو تنظیم می‌کنه. اپ‌های پخش آهنگ‌ها رو حدود ۱۴- LUFS پخش می‌کنن که واحد بلندی از دید گوشه."),
  key: say("Key: the family of notes a song uses. Two songs in keys that share their notes sound right together.", "گام: خانواده‌ی نت‌هایی که آهنگ استفاده می‌کنه. دو آهنگ با گام نزدیک، کنار هم خوب شنیده می‌شن."),
  sync: say("Sync: two songs at one speed with their beats lined up.", "سینک: دو آهنگ با یک سرعت و ضرب‌های روی هم."),
  balance: say("Balance: every line at a loudness that lets the others be heard.", "بالانس: بلندی هر خط طوری که بقیه هم شنیده بشن."),
  drop: say("The drop: the moment the full beat hits after a build-up.", "دراپ: لحظه‌ای که بعد از اوج گرفتن، بیت کامل می‌کوبه."),
  build: say("Build-up: tension that rises until the drop.", "بیلدآپ: هیجانی که تا دراپ بیشتر و بیشتر می‌شه."),
  breakdown: say("Breakdown: the beat strips back so its return feels bigger.", "بریک‌داون: بیت خلوت می‌شه تا برگشتنش قوی‌تر حس بشه."),
  acapella: say("Acapella: the voice alone, no music.", "آکاپلا: فقط صدای خواننده، بدون موزیک."),
  stutter: say("Stutter: a word repeated quickly, like “I-I-I”.", "استاتر: تکرار سریع یک کلمه، مثل «من‌من‌من»."),
  filter: say("Filter: hides the highs so it sounds muffled, then opens up.", "فیلتر: صداهای زیر رو می‌گیره تا خفه بشه و بعد باز می‌شه."),
  gate: say("Gate: chops a sound on and off in rhythm.", "گیت: صدا رو با ریتم قطع و وصل می‌کنه."),
  harmony: say("Harmony: a second voice on other notes, sung along with the first.", "هارمونی: صدای دوم با نت‌های دیگه، همراه صدای اصلی."),
  double: say("Double: the same voice laid over itself, for a thicker sound.", "دابل: همون صدا روی خودش تا پرتر بشه."),
  octave: say("Octave: the same note, twice as high or half as low.", "اکتاو: همون نت، ولی خیلی بالاتر یا پایین‌تر."),
  mashup: say("Mashup: one song's voice over another song's music.", "مش‌آپ: صدای یک آهنگ روی موزیک یک آهنگ دیگه."),
  chorus: say("Chorus: the part that keeps coming back, the one people sing along to.", "کورس: بخشی که مدام تکرار می‌شه و همه باهاش می‌خونن."),
  verse: say("Verse: the part that tells the story, between the choruses.", "ورس: بخشی که داستان رو می‌گه، بین کورس‌ها."),
  bridge: say("Bridge: a part unlike the others, usually before the last chorus.", "بریج: بخشی متفاوت، معمولاً قبل از کورس آخر."),
  intro: say("Intro: what plays before the singing starts.", "اینترو: چیزی که قبل از خوندن پخش می‌شه."),
  lofi: say("Lo-fi: soft, warm and a little worn, for relaxing.", "لوفای: نرم، گرم و کمی کهنه، برای آرامش."),
  slowed: say("Slowed + reverb: the song played slower with a big, dreamy space.", "اسلو + ریورب: آهنگ کندتر با فضای بزرگ و رویایی."),
  split: say("Splitting: taking a song apart into its voice, drums, bass and melody.", "جدا کردن: تقسیم آهنگ به صدای خواننده، درام، بیس و ملودی."),
  proMix: say("Pro mix: every line measured, then its tone, level and space set from the numbers.", "میکس حرفه‌ای: هر خط اندازه‌گیری می‌شه و رنگ، بلندی و فضاش از روی عددها تنظیم می‌شه."),
  bassline: say("Bassline: the low melody that carries the chords.", "خط بیس: ملودی بمی که آکوردها رو نگه می‌داره."),
};

export function explain(term: string): Say | null {
  if (term.startsWith("vibe:")) {
    const r = recipe(term.slice(5));
    return r ? say(`${r.title}: ${r.short.toLowerCase()}.`, `${r.fa.title}: ${r.fa.short}.`) : null;
  }
  const same: Record<string, string> = { bigDrop: "drop", dropMoment: "drop", swell: "build", spedup: "speed", choir: "harmony", layer: "harmony", duet: "mashup", blend: "mashup", vocal: "acapella", clash: "key", autotune: "key", beat: "level", natural: "pitch" };
  return TERMS[term] ?? TERMS[same[term] ?? ""] ?? null;
}

/** What each place in the app is for, and what its button says. */
export const DOORS: Record<Door, { icon: IconName; label: Say; text: Say }> = {
  save: { icon: "heart", label: say("Save it", "ذخیره کن"), text: say("Give it a name and it's saved to your remixes.", "یه اسم بهش بده تا توی ریمیکس‌هات ذخیره بشه.") },
  export: { icon: "disc-3", label: say("Where's export?", "دانلود کجاست؟"), text: say("The Export button is in the bar at the top of the Studio, next to Save: it gives you an audio file.", "دکمه‌ی Export بالای استودیو کنار Save هست و فایل صوتی رو بهت می‌ده.") },
  publish: { icon: "megaphone", label: say("Save & publish", "ذخیره و انتشار"), text: say("Save it with “Publish” ticked and anyone can hear it.", "موقع ذخیره، تیک Publish رو بزن تا همه بتونن گوش بدن.") },
  record: { icon: "mic", label: say("Open the vocal booth", "باز کردن اتاق ضبط"), text: say("The Vocalist studio records you over the beat, with the words in front of you.", "استودیوی خواننده صدات رو روی بیت ضبط می‌کنه و متن آهنگ جلوت هست.") },
  lyrics: { icon: "music", label: say("Open the lyrics", "باز کردن متن آهنگ"), text: say("The words are in the Vocalist studio, in time with the song.", "متن آهنگ توی استودیوی خواننده‌ست، هماهنگ با آهنگ.") },
  split: { icon: "scissors", label: say("Split it", "جداش کن"), text: say("This takes a beat apart into drums, bass and melody, on your own device.", "این بیت رو روی دستگاه خودت به درام، بیس و ملودی جدا می‌کنه.") },
  removeSinger: { icon: "users", label: say("Take a singer out", "حذف یک خواننده"), text: say("With two people singing, this takes one of them out.", "اگه دو نفر می‌خونن، این یکی رو حذف می‌کنه.") },
  video: { icon: "smartphone", label: say("Make a clip", "ساخت کلیپ"), text: say("This makes a short video of it for Instagram, TikTok or YouTube.", "این یک ویدیوی کوتاه برای اینستاگرام، تیک‌تاک یا یوتیوب می‌سازه.") },
  share: { icon: "users", label: say("Save & share", "ذخیره و اشتراک"), text: say("Save it first; then it has a link to share.", "اول ذخیره‌ش کن؛ بعد لینک برای فرستادن داره.") },
  upload: { icon: "rocket", label: say("Upload a song", "آپلود آهنگ"), text: say("Upload any song and it's split into voice and beat on your device.", "هر آهنگی رو آپلود کنی، روی دستگاه خودت به صدا و بیت جدا می‌شه.") },
  shortcuts: { icon: "zap", label: say("Shortcuts", "میان‌برها"), text: say("Press ? in the Studio to see every keyboard shortcut.", "توی استودیو کلید ? رو بزن تا همه‌ی میان‌برها رو ببینی.") },
  mixer: { icon: "sliders-vertical", label: say("Open the mixer", "باز کردن میکسر"), text: say("The mixer has a fader for every line, in the Producer studio.", "میکسر برای هر خط یک فیدر داره، توی استودیوی حرفه‌ای.") },
  easyMode: { icon: "thumbs-up", label: say("Easy studio", "استودیوی ساده"), text: say("The Easy studio shows big, simple cards.", "استودیوی ساده کارت‌های بزرگ و آسون داره.") },
  proMode: { icon: "sliders-horizontal", label: say("Producer studio", "استودیوی حرفه‌ای"), text: say("The Producer studio has every tool.", "استودیوی حرفه‌ای همه‌ی ابزارها رو داره.") },
  vocalMode: { icon: "mic-vocal", label: say("Vocalist studio", "استودیوی خواننده"), text: say("The Vocalist studio is for singing and rapping.", "استودیوی خواننده برای خوندن و رپ کردنه.") },
  history: { icon: "refresh-cw", label: say("Open the history", "باز کردن تاریخچه"), text: say("The history lists every change; any of them can be taken back.", "تاریخچه همه‌ی تغییرها رو داره و هر کدوم رو می‌شه برگردوند.") },
  autotune: { icon: "music", label: say("Open Harmony", "باز کردن بخش هارمونی"), text: say("There's no note-by-note auto-tune here, but I can move the whole voice into the beat's key: say “fix the key”.", "اتوتیون نت‌به‌نت نداریم، ولی می‌تونم کل صدا رو به گام بیت ببرم: بگو «گام رو درست کن».") },
  library: { icon: "disc-3", label: say("Open the library", "باز کردن کتابخانه"), text: say("Every song you can use is in the library.", "همه‌ی آهنگ‌هایی که می‌تونی استفاده کنی توی کتابخانه‌ست.") },
};
