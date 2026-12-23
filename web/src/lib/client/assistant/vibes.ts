import { isBacking } from "@/lib/stemKinds";
import type { IconName } from "@/components/Icon";
import { ALL_ASPECTS } from "../aiControl";
import { leadOf, type HandEdit, type Idea } from "../aiIdeas";
import { DEFAULT_FX, laneName, type LaneFx, type StudioLane } from "../studioStore";

// Sounds people ask for by feeling or by place — "dreamy", "like an old
// radio", "as if it's playing in the next room" — each a recipe: what it
// does to the voice, what it does to the music, and how fast it all goes.
// They're set outright on every line, so one takes the place of another,
// and they're tried like any idea: a switch, Before / After, keep or undo.

export type Recipe = {
  id: string;
  icon: IconName;
  title: string;
  /** What you'll hear, in a few words. */
  short: string;
  fa: { title: string; short: string };
  /** The words that ask for it (see lexicon.ts for how they're matched). */
  words: string;
  /** The effect rack for the voice, over the plain one. Missing: the voice stays as it is. */
  vocal?: Partial<LaneFx>;
  /** The same for everything under it. */
  beat?: Partial<LaneFx>;
  vocalDb?: number;
  beatDb?: number;
  /** The whole song this much faster (above 1) or slower. */
  speed?: number;
  /** The voice moved by this many semitones. */
  shift?: number;
};

/** A voice cleaned up first: rumble out, levelled. Most recipes start from it. */
const CLEAN: Partial<LaneFx> = { highpass: 110, compress: true };

export const RECIPES: Recipe[] = [
  {
    id: "dreamy",
    icon: "cloud-fog",
    title: "Dreamy",
    short: "Soft, wide and floating",
    fa: { title: "رویایی", short: "نرم، پهن و شناور" },
    words: `dream*|ethereal|heavenly|angelic|floaty|floating|shoegaze|hazy|رویایی*|رؤیایی*|خیالی*|خوابآلود*|آسمانی*|ملکوتی*`,
    vocal: { ...CLEAN, reverb: 0.38, reverbSize: 3.6, delay: 0.18, delayDivision: "1/4.", delayFeedback: 0.42, width: 0.45, eqHigh: 1.5 },
    beat: { lowpass: 9000, reverb: 0.12, reverbSize: 2.6 },
    speed: 0.96,
  },
  {
    id: "dark",
    icon: "cloud-rain",
    title: "Dark",
    short: "Heavy lows, dim highs",
    fa: { title: "تاریک", short: "بم سنگین، زیر کم‌نور" },
    words: `dark|darker|moody|sinister|gloomy|noir|تاریک*|دارک*|مودی*|گرفته*`,
    vocal: { ...CLEAN, eqHigh: -2, eqLowMid: 1.5, reverb: 0.22, reverbSize: 2.8 },
    beat: { lowpass: 6500, eqLow: 3, eqHigh: -3, drive: 0.12 },
    speed: 0.97,
  },
  {
    id: "underwater",
    icon: "waves",
    title: "Underwater",
    short: "Muffled, like under the sea",
    fa: { title: "زیر آب", short: "خفه، انگار زیر دریا" },
    words: `underwater|under water|under the sea|submerged|زیر آب*|زیرآب*|زیر دریا*`,
    vocal: { lowpass: 900, reverb: 0.35, reverbSize: 2.8 },
    beat: { lowpass: 500, eqLow: 3 },
  },
  {
    id: "old-radio",
    icon: "radio",
    title: "Old radio",
    short: "Small, crackly speaker sound",
    fa: { title: "رادیوی قدیمی", short: "صدای بلندگوی کوچیک و خش‌دار" },
    words: `(old|vintage|broken|1940s|am) radio|radio (voice|effect|filter|speaker)|like (an old |an |a |the )~radio|through a radio|gramophone|رادیو* قدیمی*|رادیوی قدیم*|مثل رادیو* قدیمی*|مثل رادیو*|گرامافون*|گرام*`,
    vocal: { highpass: 500, lowpass: 3400, drive: 0.3, eqMid: 3, compress: true },
    beat: { highpass: 350, lowpass: 3800, drive: 0.3 },
  },
  {
    id: "telephone",
    icon: "smartphone",
    title: "Phone call",
    short: "The voice down a phone line",
    fa: { title: "تلفنی", short: "صدا از پشت خط تلفن" },
    words: `telephone*|phone call|phone voice|phone effect|on the phone|over the phone|like a (phone|call)|walkie talkie|تلفن*|پشت خط*|پشت تلفن*|بیسیم*`,
    vocal: { highpass: 600, lowpass: 3000, drive: 0.25, eqMid: 4, compress: true },
  },
  {
    id: "megaphone",
    icon: "megaphone",
    title: "Megaphone",
    short: "Shouted through a loudspeaker",
    fa: { title: "بلندگوی دستی", short: "انگار با بلندگو داد می‌زنه" },
    words: `megaphone*|loudspeaker*|bullhorn*|بلندگو*|مگافون*`,
    vocal: { highpass: 800, lowpass: 3500, drive: 0.6, eqMid: 3, compress: true },
  },
  {
    id: "stadium",
    icon: "users",
    title: "Live in a stadium",
    short: "Huge space, big low end",
    fa: { title: "اجرای زنده در استادیوم", short: "فضای خیلی بزرگ و بم قوی" },
    words: `stadium*|arena|live concert|concert*|live (version|show|performance|feel|sound)|live|like (its |it is )~live|استادیوم*|ورزشگاه*|کنسرت*|اجرای زنده*|لایو*`,
    vocal: { ...CLEAN, reverb: 0.4, reverbSize: 4.5, delay: 0.2, delayDivision: "1/4", delayFeedback: 0.3, eqHigh: 1.5 },
    beat: { reverb: 0.22, reverbSize: 3.6, eqLow: 2, width: 0.3 },
  },
  {
    id: "church",
    icon: "door-open",
    title: "Cathedral",
    short: "A long, holy echo",
    fa: { title: "کلیسای بزرگ", short: "طنین بلند و باشکوه" },
    words: `cathedral*|(in|like) a (church|mosque|temple|cave)|church reverb|cave|cavern*|کلیسا*|مسجد*|معبد*|غار*`,
    vocal: { ...CLEAN, reverb: 0.45, reverbSize: 6, eqHigh: 1 },
    beat: { reverb: 0.16, reverbSize: 4.5 },
  },
  {
    id: "intimate",
    icon: "heart",
    title: "Close & intimate",
    short: "Singing right in your ear",
    fa: { title: "صمیمی و نزدیک", short: "انگار دم گوشت می‌خونه" },
    words: `intimate|whisper*|in my ear|right in your ear|close and personal|bedroom|asmr|صمیمی*|دم گوش*|توی گوشم|زمزمه*|نجوا*`,
    vocal: { highpass: 90, compress: true, eqLowMid: 1.5, eqHigh: 2.5, reverb: 0.06, reverbSize: 0.9 },
    beat: { eqHigh: -2, eqMid: -1.5 },
    vocalDb: 1.5,
    beatDb: -2,
  },
  {
    id: "space",
    icon: "orbit",
    title: "In space",
    short: "Long echoes, very wide",
    fa: { title: "فضایی", short: "اکوی طولانی و خیلی پهن" },
    words: `spacey|spacy|cosmic|galaxy|outer space|in space|astronaut|trippy|psychedelic|spatial|3d|eightd|surround sound|فضایی*|کهکشان*|کیهانی*|توهمی*|سایکدلیک*`,
    vocal: { ...CLEAN, delay: 0.35, delayDivision: "1/4.", delayFeedback: 0.55, reverb: 0.35, reverbSize: 4, width: 0.5 },
    beat: { width: 0.4, reverb: 0.08 },
  },
  {
    id: "vintage",
    icon: "disc-3",
    title: "Old record",
    short: "Warm and worn, like vinyl",
    fa: { title: "صفحه‌ی قدیمی", short: "گرم و کهنه، مثل صفحه‌ی گرام" },
    words: `vintage|retro|vinyl*|old school|oldschool|70s|1970s|60s|oldies|old (record|song|tape)|nostalg*|قدیمی*|نوستالژ*|صفحه گرام*|دهه (شصت|هفتاد|60|70)|خاطرهانگیز*|خاطره انگیز*`,
    vocal: { highpass: 140, lowpass: 9000, drive: 0.18, compress: true, reverb: 0.12, reverbSize: 1.4 },
    beat: { highpass: 60, lowpass: 7000, drive: 0.3, eqLowMid: 1.5 },
    speed: 0.98,
  },
  {
    id: "80s",
    icon: "party-popper",
    title: "80s",
    short: "Shiny, wide, big room",
    fa: { title: "دهه‌ی هشتاد", short: "براق، پهن، سالن بزرگ" },
    words: `80s|1980s|eighties|synthwave|synth wave|retrowave|دهه هشتاد*|دهه 80*|سینت ?ویو*`,
    vocal: { ...CLEAN, reverb: 0.3, reverbSize: 2.2, delay: 0.16, delayDivision: "1/8.", delayFeedback: 0.3, eqHigh: 3, width: 0.25 },
    beat: { reverb: 0.14, reverbSize: 1.8, eqHigh: 2, eqLow: 1.5, width: 0.35 },
  },
  {
    id: "sad",
    icon: "cloud-rain",
    title: "Sad",
    short: "Slower, softer, further away",
    fa: { title: "غمگین", short: "کندتر، نرم‌تر، دورتر" },
    words: `sad|sadder|emotional|melanchol*|heartbreak*|heartbroken|depress*|cry*|tearful|غمگین*|غمناک*|حزن*|دلگیر*|گریه*|احساسی*|دپ|دپرس*|شکست عشقی*`,
    vocal: { ...CLEAN, reverb: 0.32, reverbSize: 3.2, delay: 0.1, delayDivision: "1/4", delayFeedback: 0.3 },
    beat: { lowpass: 8500, eqHigh: -1.5 },
    beatDb: -2,
    speed: 0.93,
  },
  {
    id: "happy",
    icon: "thumbs-up",
    title: "Happy",
    short: "Brighter and a little faster",
    fa: { title: "شاد", short: "روشن‌تر و کمی تندتر" },
    words: `happy|happier|joyful|cheerful|sunny|summer*|feel good|uplifting|positive|شاد*|شادتر*|خوشحال*|تابستون*|سرحال*`,
    vocal: { ...CLEAN, eqHigh: 3, reverb: 0.1, reverbSize: 1.2 },
    beat: { eqHigh: 2, eqLow: 1.5 },
    speed: 1.05,
  },
  {
    id: "epic",
    icon: "rocket",
    title: "Epic",
    short: "Cinematic: huge and heavy",
    fa: { title: "حماسی", short: "سینمایی: بزرگ و سنگین" },
    words: `epic*|cinematic|movie*|film|soundtrack|trailer|orchestral|majestic|grand|dramatic|حماسی*|سینمایی*|فیلم*|باشکوه*|دراماتیک*`,
    vocal: { ...CLEAN, reverb: 0.34, reverbSize: 4, width: 0.35, eqHigh: 2, eqMid: 1 },
    beat: { eqLow: 4, reverb: 0.2, reverbSize: 3.2, drive: 0.12, width: 0.25 },
  },
  {
    id: "next-room",
    icon: "door-open",
    title: "Party next door",
    short: "Heard through a wall",
    fa: { title: "از اتاق بغلی", short: "انگار از پشت دیوار" },
    words: `next room|next door|another room|other room|through (a|the) wall|behind (a|the) (wall|door)|from outside|outside the club|(club|party) bathroom|اتاق بغل*|اتاق کناری*|اتاق دیگه*|پشت دیوار*|پشت در*|از بیرون*`,
    vocal: { lowpass: 420, eqLow: 3, reverb: 0.12, reverbSize: 1.2 },
    beat: { lowpass: 420, eqLow: 3, reverb: 0.08, reverbSize: 1.2 },
  },
  {
    id: "workout",
    icon: "heart-pulse",
    title: "Workout",
    short: "Faster, punchy, pumping",
    fa: { title: "باشگاهی", short: "تندتر، کوبنده و پرضربان" },
    words: `workout*|work out|gym|running|run to|jogging|training|fitness|motivat*|cardio|باشگاه*|ورزش*|بدنسازی*|دویدن*|تمرین*|انگیزشی*`,
    vocal: { highpass: 120, compress: true, eqMid: 2, eqHigh: 2, reverb: 0.06 },
    beat: { eqLow: 4, drive: 0.2, eqHigh: 1.5, duck: 0.35 },
    speed: 1.06,
  },
  {
    id: "night",
    icon: "moon",
    title: "Night drive",
    short: "Deep, smooth, after midnight",
    fa: { title: "رانندگی شبانه", short: "عمیق و نرم، بعد از نیمه‌شب" },
    words: `night drive|late night|midnight|night time|nighttime|night|driving|car|car ride|road trip|phonk|شبانه*|نیمه شب*|نصفه شب*|شب|رانندگی*|توی ماشین*|ماشین*|جاده*|فونک*`,
    vocal: { ...CLEAN, reverb: 0.26, reverbSize: 2.8, delay: 0.2, delayDivision: "1/4.", delayFeedback: 0.38, width: 0.25 },
    beat: { eqLow: 3.5, eqHigh: -1.5, lowpass: 11000 },
    speed: 0.97,
  },
  {
    id: "bass-boosted",
    icon: "volume-2",
    title: "Bass boosted",
    short: "The low end pushed right up",
    fa: { title: "بیس تقویت‌شده", short: "بم تا جایی که می‌شه بالا" },
    words: `bass ?boost*|boosted bass|heavy bass|crazy bass|insane bass|huge bass|massive bass|earrape|بیس ?بوست*|باس ?بوست*|بیس تقویت*|باس تقویت*|بیس خفن*|باس خفن*`,
    beat: { eqLow: 7, eqLowMid: -2, drive: 0.12 },
  },
  {
    id: "romantic",
    icon: "heart",
    title: "Romantic",
    short: "Warm, tender, unhurried",
    fa: { title: "عاشقانه", short: "گرم، لطیف و آروم" },
    words: `romantic*|love song|sexy|sensual|sultry|wedding|candle*|عاشقانه*|رمانتیک*|احساسی و عاشقانه*|لطیف*`,
    vocal: { highpass: 90, compress: true, eqLowMid: 1, eqHigh: 1.5, reverb: 0.24, reverbSize: 2.6 },
    beat: { eqHigh: -1.5, eqLowMid: 1, reverb: 0.08 },
    beatDb: -1.5,
    speed: 0.97,
  },
  {
    id: "haunted",
    icon: "moon",
    title: "Haunted",
    short: "Ghostly and slowed right down",
    fa: { title: "ترسناک", short: "شبح‌وار و خیلی کند" },
    words: `haunted|horror|scary|creepy|spooky|ghost*|halloween|eerie|ترسناک*|وحشتناک*|روح|شبح*|هالووین*|هراس*`,
    vocal: { ...CLEAN, reverb: 0.5, reverbSize: 5, delay: 0.3, delayDivision: "1/2", delayFeedback: 0.5, eqHigh: -1 },
    beat: { lowpass: 3500, eqLow: 4, reverb: 0.15 },
    speed: 0.9,
  },
  {
    id: "robot",
    icon: "monitor",
    title: "Robot voice",
    short: "Metallic, like a machine",
    fa: { title: "صدای ربات", short: "فلزی، مثل ماشین" },
    words: `robot voice|robotic voice|(like|into|sound like) a robot|robot effect|cyborg|daft punk|vocoder*|metallic|صدای (ربات|روبات)*|مثل (ربات|روبات)*|رباتیش*|روباتیش*|وکودر*|فلزی*`,
    // A very short echo fed back into itself rings at one pitch: that's the metal.
    vocal: { highpass: 160, compress: true, delay: 0.8, delayDivision: "free", delayTime: 0.01, delayFeedback: 0.7, eqMid: 2 },
  },
  {
    id: "chipmunk",
    icon: "rabbit",
    title: "Chipmunk voice",
    short: "An octave up, tiny and cute",
    fa: { title: "صدای کارتونی", short: "یک اکتاو بالاتر، ریز و بامزه" },
    words: `chipmunk*|baby voice|helium|cartoon*|(like|into) a (kid|child|baby)|سنجاب*|کارتونی*|هلیوم*|صدای بچه*|مثل بچه*|بچگونه*`,
    shift: 12,
  },
  {
    id: "monster",
    icon: "box",
    title: "Monster voice",
    short: "An octave down, huge",
    fa: { title: "صدای هیولا", short: "یک اکتاو پایین‌تر، غول‌آسا" },
    words: `monster*|demon*|devil*|giant|darth vader|villain|anonymous voice|هیولا*|دیو|شیطانی*|غول*`,
    vocal: { highpass: 40, compress: true, drive: 0.15, reverb: 0.12, reverbSize: 1.8 },
    shift: -12,
  },
  {
    id: "raw",
    icon: "circle-dashed",
    title: "Raw — no effects",
    short: "Every effect off, as recorded",
    fa: { title: "خام، بدون افکت", short: "همه‌ی افکت‌ها خاموش، مثل ضبط اصلی" },
    words: `raw|natural sound|unprocessed|no effects|without effects|(remove|clear|reset|turn off) (all )~(the )~(effects|fx)|effects off|all effects off|bone dry|completely dry|خام*|بدون افکت*|افکتها* رو (بردار|حذف|پاک)*|همه افکت*`,
    vocal: {},
    beat: {},
  },
];

export const recipe = (id: string) => RECIPES.find((r) => r.id === id);

export const VIBE_PREFIX = "vibe-";

const rack = (fx: Partial<LaneFx>, keep: LaneFx): Partial<LaneFx> => ({ ...DEFAULT_FX, pan: keep.pan, fadeIn: keep.fadeIn, fadeOut: keep.fadeOut, ...fx });

/**
 * A recipe worked out for `lanes`, as an idea to try. `only`: just the
 * voice, or just the music ("make the vocal dreamy"). Null when it has
 * nothing to change here (a phone voice with no vocal in the mix).
 */
export function vibeIdea(lanes: StudioLane[], id: string, only: "vocal" | "beat" | null = null): Idea | null {
  const r = recipe(id);
  if (!r) return null;
  const edits: HandEdit[] = [];
  const lines: string[] = [];
  for (const lane of lanes) {
    const voice = lane.kind === "vocals";
    if (!voice && !isBacking(lane.kind)) continue;
    if ((only === "vocal" && !voice) || (only === "beat" && voice)) continue;
    // Asked of the music alone, a voice recipe's rack is what it's known by ("old radio" on the beat).
    const fx = voice ? r.vocal : (r.beat ?? (only === "beat" ? r.vocal : undefined));
    const db = voice ? r.vocalDb : r.beatDb;
    // The voice's layers move with their lead (see applyEdits).
    const layer = !!leadOf(lane.laneId);
    const shift = voice && !layer ? r.shift : undefined;
    if (!fx && !db && !shift) continue;
    edits.push({ laneId: lane.laneId, ...(fx ? { fx: rack(fx, lane.fx) } : {}), ...(db && !layer ? { gainDb: db } : {}), ...(shift ? { shift } : {}) });
    if (!layer) lines.push(`${laneName(lane)}: ${[fx ? r.title.toLowerCase() + " sound" : null, db ? `${db > 0 ? "+" : ""}${db} dB` : null, shift ? `${shift > 0 ? "+" : ""}${shift} semitones` : null].filter(Boolean).join(", ")}`);
  }
  if (!edits.length) return null;
  const speed = only ? undefined : r.speed;
  if (speed) {
    edits.push({ speed });
    lines.push(`Whole song ${Math.round(Math.abs(speed - 1) * 100)}% ${speed > 1 ? "faster" : "slower"}, pitch unchanged`);
  }
  const has = { effects: edits.some((e) => "fx" in e), levels: edits.some((e) => "gainDb" in e), key: edits.some((e) => "shift" in e), tempo: !!speed };
  return {
    id: `${VIBE_PREFIX}${r.id}`,
    role: "engineer",
    kind: "idea",
    icon: r.icon,
    title: only === "vocal" ? `${r.title} vocal` : only === "beat" ? `${r.title} beat` : r.title,
    short: r.short,
    why: "A ready-made sound, set on every line at once — another one takes its place.",
    lines,
    patches: {},
    aspects: ALL_ASPECTS.filter((a) => has[a as keyof typeof has]),
    vibes: [],
    stems: Object.fromEntries(lanes.map((l) => [l.laneId, l.stemId])),
    edits,
  };
}

/** Every recipe there's something to do for, for the Style tab. */
export function vibeIdeas(lanes: StudioLane[]): Idea[] {
  return RECIPES.map((r) => vibeIdea(lanes, r.id)).filter((i): i is Idea => !!i);
}
