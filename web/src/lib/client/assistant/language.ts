// The assistant's reading glasses: whatever way a request is typed — in
// English, in Persian, in Persian written with Latin letters ("seda ro
// bolandtar kon"), with typos, stretched letters, Arabic letter forms or
// Persian digits — it comes out one plain way, so the words only have to be
// known once (see lexicon.ts). Pure text in, text out.

export type Lang = "en" | "fa";

const PERSIAN = /[\u0600-\u06FF]/;

/** Persian words people write in Latin letters. The marked ones (!) can't be English: one of them is enough to tell. */
const LATIN_PERSIAN: Record<string, string> = Object.fromEntries(
  `!behtar=بهتر !behtaresh=بهترش !khoob=خوب !khub=خوب !khoobe=خوبه !khoobesh=خوبش !ghashang=قشنگ !qashang=قشنگ !ghashangesh=قشنگش
  !kon=کن kun=کن !konid=کن !bokon=کن !nakon=نکن !konam=کنم !koni=کنی !beshe=بشه ro=رو ra=رو !seda=صدا !sedaye=صدای !sedash=صداش !sedasho=صداش
  !khanande=خواننده !khoonande=خواننده !khanandeh=خواننده !khaanande=خواننده !bishtar=بیشتر !bishtaresh=بیشترش !kamtar=کمتر !kamtaresh=کمترش kamesh=کمش
  !ziad=زیاد !ziyad=زیاد !ziadesh=زیادش kam=کم kami=کمی !yekam=یکم !yekami=یکمی !yezare=یه_ذره ye=یه yek=یک !kheili=خیلی !kheyli=خیلی !kheyliii=خیلی
  !boland=بلند !bolandtar=بلندتر !bolandesh=بلندش !aroom=آروم !arum=آروم !aroomtar=آرومتر !arumtar=آرومتر !yavash=یواش !yavashtar=یواشتر
  tond=تند !tondtar=تندتر !tondesh=تندش kond=کند !kondtar=کندتر !kondesh=کندش tar=تر !chera=چرا bad=بد !bade=بده !kharabe=خرابه chi=چی !chie=چیه !chiye=چیه !chist=چیست
  !chand=چند !chande=چنده !koja=کجا !kojast=کجاست !kojas=کجاست !chetor=چطور !chetori=چطوری !chejoori=چجوری !chejuri=چجوری
  !ahang=آهنگ !ahango=آهنگ_رو !ahange=آهنگ !shad=شاد !shadesh=شادش !ghamgin=غمگین !ghamginesh=غمگینش !ghavi=قوی !ghavitar=قویتر !ezafe=اضافه !ezafeh=اضافه !hazf=حذف !hazfesh=حذفش
  !bardar=بردار !bargard=برگرد !bargardoon=برگردون !bargardun=برگردون !bargardan=برگردون !negah=نگه !negahdar=نگهدار !negahesh=نگهش dar=دار !pakhsh=پخش !pakhshesh=پخشش
  !bezan=بزن !bezar=بذار !bezaresh=بذارش !bede=بده !baraye=برای !baram=برام !mikham=میخوام !mikhaham=میخوام man=من in=این va=و az=از ta=تا !too=تو tu=تو tooye=توی
  !avval=اول aval=اول !avalesh=اولش !avvalesh=اولش !akhar=آخر !akharesh=آخرش !dige=دیگه !digeh=دیگه !yeki=یکی !dorost=درست !dorostesh=درستش !kharab=خراب !kharabe=خرابه !moshkel=مشکل !moshkelesh=مشکلش
  !kelid=کلید gam=گام !sorat=سرعت !sorato=سرعت_رو !soratesh=سرعتش !koors=کورس !kores=کورس !vers=ورس bit=بیت !bite=بیت !bito=بیت_رو !harmoni=هارمونی !baham=باهم !hamahang=هماهنگ
  roo=روی !rooye=روی !ruye=روی bala=بالا !balatar=بالاتر !paeen=پایین !payin=پایین !paeentar=پایینتر pain=پایین !chikar=چیکار !karaye=کارای !balad=بلد !baladi=بلدی !begoo=بگو !begu=بگو !salam=سلام !mamnoon=ممنون !merci=مرسی !mersi=مرسی
  !peyda=پیدا !bekhoon=بخون !bekhun=بخون !hame=همه !hamash=همش !hamechi=همه_چی !faghat=فقط !faqat=فقط !bedoone=بدون !bedune=بدون !ham=هم !narm=نرم !narmtar=نرمتر !sangin=سنگین !mesle=مثل !mese=مثل !tarik=تاریک !arameshbakhsh=آرامش_بخش !hayajan=هیجان !hayajani=هیجانی`
    .split(/\s+/)
    .filter(Boolean)
    .map((pair) => pair.split("="))
    .map(([latin, persian]) => [latin, persian.replace(/_/g, " ")])
);

const sure = new Set(Object.keys(LATIN_PERSIAN).filter((w) => w.startsWith("!")).map((w) => w.slice(1)));
const latinPersian = new Map(Object.entries(LATIN_PERSIAN).map(([w, p]) => [w.replace(/^!/, ""), p]));
// Real English words that would otherwise give an English sentence away as Persian.
for (const word of ["shad", "too", "ham", "chand", "merci"]) sure.delete(word);

/** Persian written with Latin letters, turned into Persian; anything else as it is. */
function fromLatinPersian(text: string): { text: string; was: boolean } {
  if (PERSIAN.test(text)) return { text, was: false };
  const words = text.match(/[a-z]+/g) ?? [];
  const certain = words.filter((w) => sure.has(w)).length;
  const known = words.filter((w) => latinPersian.has(w)).length;
  // One sure word in a short request, or a good share of a longer one.
  if (!certain || (words.length > 4 && known / words.length < 0.4)) return { text, was: false };
  return { text: text.replace(/[a-z]+/g, (w) => latinPersian.get(w) ?? w), was: true };
}

/** One spelling for everything that can be written several ways: letters, digits, joiners, quotes, contractions. */
function oneSpelling(text: string): string {
  return (
    text
      .normalize("NFKC")
      .toLowerCase()
      // Arabic letter forms as Persian ones; آ, أ and إ as a plain alef, since many type them that way.
      .replace(/[يىئ]/g, "ی")
      .replace(/ك/g, "ک")
      .replace(/[ةۀ]/g, "ه")
      .replace(/[آأإٱ]/g, "ا")
      .replace(/ؤ/g, "و")
      .replace(/ء/g, "")
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/٪/g, "%")
      .replace(/٫/g, ".")
      // Short vowels, the stretching mark, joiners and direction marks.
      .replace(/[\u064B-\u065F\u0670\u0640\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
      .replace(/['’‘`´]/g, "")
      .replace(/[“”«»"()[\]{}<>_*]/g, " ")
      .replace(/[–—−]/g, "-")
  );
}

/** "می خواهم", "بلند تر", "کورس ها" as one word each — the space is a habit, not a meaning. */
function joinPersian(text: string): string {
  return text
    .replace(/(^|[\s,.!?])(ن?می) (?=[\u0600-\u06FF])/g, "$1$2")
    .replace(/([\u0600-\u06FF]) (تر|ترین|ترش|ها|های|هاش|هاشو|اش)(?=[\s,.!?]|$)/g, "$1$2");
}

/** Things written several ways that would be cut apart otherwise ("slowed + reverb", "r&b", "a 1/2 step"). */
function idioms(text: string): string {
  return text
    .replace(/\bslow(?:ed)?(?: down)? *(?:\+|&|and|n|plus|with|و)? *(?:some |a bit of |more )?reverb(?:ed)?\b/g, "slowedreverb")
    .replace(/اسلود?(?: *(?:\+|و|با) *| +)ریورب/g, "slowedreverb")
    .replace(/\br *(?:&|n|and) *b\b/g, "rnb")
    .replace(/\bdrum *(?:&|n|and) *bass\b/g, "dnb")
    .replace(/\blo[ -]?fi\b/g, "lofi")
    .replace(/لو ?فای/g, "لوفای")
    .replace(/\bbuild[ -]?up\b/g, "buildup")
    .replace(/\ba[ -]?cap+el+a\b/g, "acapella")
    .replace(/\bside[ -]?chain/g, "sidechain")
    .replace(/\bup[ -]?front\b/g, "upfront")
    .replace(/\bin[ -]between\b/g, "between")
    .replace(/\b8[ -]?d\b/g, "eightd")
    .replace(/\b(\d+)[ -]?bit\b/g, "$1bit")
    .replace(/\b(?:a|b)\/(?:b|a)\b/g, "compare")
    .replace(/\bspeed ?up\b/g, "speed up")
    .replace(/\bsped ?up\b/g, "spedup")
    .replace(/\bintro[ -]?duction\b/g, "intro")
    .replace(/\b(?:cant|cannot|can not|couldnt|can barely|can hardly|barely|hardly|dont|not) (?:even |really )?hear\b/g, "inaudible")
    .replace(/\bhard to hear\b/g, "inaudible")
    .replace(/\bbring ((?:the |my )?[a-z]+) back\b/g, "bring back $1")
    .replace(/\bturn ((?:the |my )?[a-z]+) (up|down|off|on)\b/g, "turn $2 $1");
}

/** A request as the lexicon reads it, and the language to answer in. */
export function readText(raw: string): { text: string; lang: Lang } {
  const first = fromLatinPersian(oneSpelling(raw));
  const plain = first.was ? oneSpelling(first.text) : first.text;
  const text = joinPersian(idioms(joinPersian(plain)))
    // Letters held down ("louuuder", "بلندددد") — two at most, sorted out with the typos.
    .replace(/([a-z\u0600-\u06FF])\1{2,}/g, "$1$1")
    .replace(/([\u0600-\u06FF])\1+(?=\s|$)/g, "$1")
    // A full stop ends a sentence; in 1.5 it's part of the number.
    .replace(/\.(?!\d)/g, " . ")
    .replace(/[؟?]/g, " ? ")
    .replace(/[!¡]/g, " ! ")
    .replace(/[،,]/g, " , ")
    .replace(/[؛;\n\r]/g, " ; ")
    .replace(/[ \t]+/g, " ")
    .trim();
  return { text, lang: first.was || PERSIAN.test(raw) ? "fa" : "en" };
}

// --- Typos --------------------------------------------------------------------------------------

/** How many slips of the finger lie between two words, a swap of neighbours counting as one — or more than `max`. */
export function slips(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, before[j - 2] + 1);
      row.push(cost);
      least = Math.min(least, cost);
    }
    if (least > max) return max + 1;
    before = last;
    last = row;
  }
  return last[b.length];
}

/** Everyday words a typo is never read into ("rest" isn't a misspelt "best"). */
const EVERYDAY = new Set(
  `about after again along also always another anyone anything around away back base based been before begin being below best better between both bring brings came cant come comes could
  does doing done dont down each easy else enough even ever every everyone face fact feel feels felt find fine first five four from full game gets give gives goes going gone good great
  half hand hands happy hard hate have having head hear heard hello help here hers high hold home hope hour house idea into just keep kept kind knew know known last late later least leave left less lets like liked
  line lines list little live lives long look looks lose lots love made main make makes making many maybe mean means mind mine more most move much must myself name near need needs never nice night none note notes nothing
  okay once only open other others over part parts past path pick place play please point pull push puts quite rather read ready real really rest right room same save says seem seems send sent
  shall should show side since size some someone something soon sorry sort still stop such sure take takes talk tell than thank thanks that thats their them then there these they thing things think this those though
  three through time times today together told tonight took turn turns under until upon used user very wait walk want wanted wants week well went were what whats when where which while whole whose will wish with within
  without wont word words work works would year yeah years your yours beast coast text test tests next nest most post host cost song songs sing sings sang long along`
    .split(/\s+/)
    .filter(Boolean)
);

/**
 * Misspelt words put right, against the words the lexicon knows: one slip
 * for a word of four letters or more, two for one of eight or more, and
 * only when a single known word is that close.
 */
export function fixTypos(text: string, known: ReadonlySet<string>): string {
  return text.replace(/[a-z]{4,}|[\u0600-\u06FF]{5,}/g, (word) => {
    if (known.has(word) || EVERYDAY.has(word)) return word;
    const single = word.replace(/(.)\1+/g, "$1");
    const max = word.length >= 8 ? 2 : 1;
    let best: string | null = null;
    let least = max + 1;
    let tie = false;
    for (const candidate of known) {
      if (candidate.length < 4 || Math.abs(candidate.length - word.length) > max) continue;
      // The first letter is rarely the slip — and it keeps "rest" away from "best".
      if (candidate[0] !== word[0] && candidate[1] !== word[0]) continue;
      const n = candidate === single ? 0 : slips(word, candidate, max);
      if (n < least) [best, least, tie] = [candidate, n, false];
      else if (n === least && candidate !== best) tie = true;
    }
    // Several known words equally close: the one as long that starts and ends the same way
    // ("lowder" is louder, not lower), else the only one that does; else it's left alone.
    if (best && tie) {
      const alike = [...known].filter((k) => k.length >= 4 && slips(word, k, max) === least && k[0] === word[0] && k.at(-1) === word.at(-1));
      const as = alike.filter((k) => k.length === word.length);
      return as.length === 1 ? as[0] : alike.length === 1 ? alike[0] : word;
    }
    return best ?? word;
  });
}

/** Numbers written as words, as digits — where a unit or a count follows, so "one more" and "نه" stay words. */
const COUNTS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, sixteen: 16, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100,
  یک: 1, یه: 1, دو: 2, سه: 3, چهار: 4, چار: 4, پنج: 5, شش: 6, شیش: 6, هفت: 7, هشت: 8, نه: 9, ده: 10, دوازده: 12, شانزده: 16, شونزده: 16, بیست: 20, سی: 30, چهل: 40, پنجاه: 50, شصت: 60, صد: 100,
};
const UNIT =
  "(?:db|decibels?|%|percent|semitones?|semis?|half ?steps?|steps?|tones?|octaves?|bpm|beats?|bars?|measures?|seconds?|secs?|s|ms|milliseconds?|minutes?|mins?|times|lines?|versions?|دسیبل|دسی ?بل|درصد|نیم ?پرده|پرده|اکتاو|ضرب|میزان|ثانیه|دقیقه|برابر|تا|خط|نسخه|بار)";
const COUNT_WORD = new RegExp(`(?<![a-z\u0600-\u06FF])(${Object.keys(COUNTS).join("|")}) (?=(?:more |other |دیگه )?${UNIT}(?![a-z\u0600-\u06FF]))`, "g");

export function countsToDigits(text: string): string {
  return text
    .replace(/(?<![a-z])a couple(?: of)? /g, "2 ")
    .replace(/(?<![a-z])a few /g, "3 ")
    .replace(COUNT_WORD, (_, word: string) => `${COUNTS[word]} `);
}
