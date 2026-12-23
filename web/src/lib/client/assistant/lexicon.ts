import { readText } from "./language";
import { RECIPES } from "./vibes";

// Every word the assistant knows, in English and Persian, by what it means.
// A phrase is matched as whole words; `*` stands for any ending ("harmon*"),
// `~` for an optional space. Meanings are tried in the order they're listed,
// and the words one takes are gone for the ones after it — so the longer,
// more particular ones come first ("radio voice" before "radio").

export type Field =
  | "level" | "speed" | "pitch" | "reverb" | "echo" | "bass" | "mids" | "treble" | "drive" | "width" | "pan" | "punch" | "duck" | "timing" | "fadeIn" | "fadeOut";

/** A word that names a field and which way to turn it: "louder" is level up. */
type Pole = [field: Field, dir: 1 | -1, words: string];

/** Said as a wish ("louder", "make it quiet") — "too loud" asks for the opposite. */
const WISHES: Pole[] = [
  ["level", 1, `louder|loud|loudest|louden|volume up|more volume|turn up the volume|turn the volume up|stand* out|in front|forward|more present|up front|upfront|
    بلندتر*|بلند کن|بلندش*|بلند بشه|بلند باشه|بلند|صدا* رو زیاد*|صداش زیاد کن*|رسا*|جلوتر*|بیار جلو|واضح شنیده*`],
  ["level", -1, `quieter|quiet|quietly|softer|soft|softly|less loud|volume down|lower the volume|turn down the volume|turn the volume down|in the background|push* back|further back|
    آرومتر*|آروم کن|آرومش*|آروم|یواشتر*|یواش کن|یواشش*|یواش|صدا* رو کم*|صداش کم کن*|ساکتتر*|ملایمتر*|عقبتر*|ببر عقب`],
  ["speed", 1, `faster|fast|speed up|speed it up|speed this up|speed the song up|speed everything up|quicker|quick|more upbeat|upbeat|uptempo|up tempo|pick up the pace|
    تندتر*|تند کن|تندش*|تند|سریعتر*|سریع کن|سریعش*|سریع|سرعت* رو زیاد*|سرعت* رو ببر بالا|ریتم تندتر`],
  ["speed", -1, `slower|slow down|slow it down|slow this down|slow the song down|slow everything down|slow|downtempo|down tempo|
    کندتر*|کند کن|کندش*|کند|آهستهتر*|آهسته کن|آهسته|سرعت* رو کم*|سرعت* رو بیار پایین|ریتم آرومتر`],
  ["pitch", 1, `higher pitch*|pitch* higher|pitch* up|pitch it up|higher voice|high pitched|higher key|key up|raise the key|higher|high|
    زیرتر*|زیر کن|زیرش کن|صدا* رو زیر*|صدای زیر*|گام بالاتر|یک گام بالا`],
  ["pitch", -1, `lower pitch*|pitch* lower|pitch* down|pitch it down|deeper voice|deep voice|deeper|deep|lower voice|manly|lower key|key down|lower the key|lower|low|
    بمتر*|بم کن|بمش*|صدا* رو بم*|صدای بم*|کلفتتر*|کلفت کن*|گام پایینتر|یک گام پایین`],
  ["reverb", 1, `wetter|wet|roomier|roomy|spacious|farther away|further away|farther|more distant|distant|in a room|فضادارتر*|فضادار*|پرفضا*|دورتر*|دور کن`],
  ["reverb", -1, `drier|dryer|dry|closer|close up|خشکتر*|خشک کن*|خشک|نزدیکتر*|نزدیک کن`],
  ["treble", 1, `brighter|bright|crisper|crisp|clearer|clear|clarity|sharper|airier|airy|sparkle|sparkl*|shiny|shinier|shine|شفافتر*|شفاف*|واضحتر*|واضح*|روشنتر*|روشن کن|تیزتر*|درخشان*`],
  ["treble", -1, `smoother|smooth|mellower|mellow|نرمتر*|نرم کن|نرمش*|تیرهتر*`],
  ["bass", 1, `bassier|bassy|boomier|fatter|fat|thicker|thick|fuller|heavier|beefier|beefy|chunkier|پرتر*|چاقتر*|حجیمتر*|حجیم*|سنگینتر*|ضخیم*`],
  ["bass", -1, `thinner`],
  ["mids", 1, `warmer|warm|warmth|rounder|گرمتر*|گرم کن|گرمش*|گرما*|گرم`],
  ["width", 1, `wider|wide|widen|bigger space|stereo|surround|عریضتر*|عریض*|پهنتر*|پهن*|استریو*|بازتر*`],
  ["width", -1, `narrower|narrow|mono|centered|باریکتر*|باریک*|مونو*`],
  ["drive", 1, `grittier|gritty|grit|dirtier|dirty|crunchier|crunchy|rougher|rough|distort*|overdrive*|saturat*|fuzz*|کثیفتر*|کثیف*|خشدار*|دیستورشن*|دیسترشن*|زبر*`],
  ["drive", -1, `less dirty|less gritty|undistorted|بدون خش`],
  ["punch", 1, `punchier|punchy|punch|snappier|snappy|snap|crack|smack|tighter|tight|more impact|impact|hit* harder|hits hard*|slap*|knock*|bang|پانچ*|کوبندهتر*|کوبنده*|ضربهدار*|محکمتر*|محکم*`],
  ["duck", 1, `make room for the (vocal|voice)|make room|get out of the way|space for the vocal|جا باز کن*|جا بده*|راه بده*`],
  ["timing", 1, `later|delay the|push it back|دیرتر*`],
  ["timing", -1, `earlier|sooner|زودتر*`],
];

/** Said as what's wrong ("buried", "muddy", «آرومه») — the way it turns is already the cure, however strongly it's put. */
const COMPLAINTS: Pole[] = [
  ["level", 1, `inaudible|buried|drowned out|drowned|lost in the mix|gets lost|lost|hidden|too low in the mix|too quiet|too soft|
    شنیده نمیشه|شنیده نمیشود|نمیشنوم|معلوم نیست|گمه|گم شده|گم میشه|آرومه|یواشه|صداش کمه|صداش پایینه|ضعیفه|کم صداست`],
  ["level", -1, `annoying|irritating|distracting|overpower*|drowning|drowns|covers|covering|too loud|بلنده|صداش زیاده|صداش بلنده|غالبه|میپوشونه`],
  ["speed", 1, `too slow|sluggish|کنده|خیلی کنده|آهستهست`],
  ["speed", -1, `too fast|too quick|تنده|خیلی تنده|سریعه`],
  ["pitch", 1, `too deep|بمه|کلفته`],
  ["pitch", -1, `squeaky|زیره|جیغه|جیغ جیغو*`],
  ["reverb", 1, `too dry|خشکه`],
  ["reverb", -1, `too wet|washed out|washy|far away|too far|sounds distant|too distant|دوره|خیلی دوره|دور به نظر*`],
  ["treble", 1, `muffled|dull|muddled|blurry|unclear|too dark|خفه*|کدر*|گنگ*|نامفهوم*|تاره`],
  ["treble", -1, `harsh*|piercing|shrill|sibilan*|hiss*|ess|esses|tinny|too sharp|too bright|sharp|too crispy|hurts my ears|hurts|گوشخراش*|گوش خراش*|سوت میکشه|تیزه|تیز|زننده*`],
  ["bass", 1, `too thin|thin|weak|hollow|empty|no body|نازکه|نازک*|توخالی*|بیجون*|خالیه`],
  ["bass", -1, `boomy|muddy|mud|rumbl*|too heavy|too bassy|بوم بوم*|گل آلود*`],
  ["mids", -1, `boxy|nasal|honky|تودماغی*|تو دماغی*|جعبهای*`],
  ["width", 1, `too narrow`],
  ["width", -1, `too wide`],
  ["drive", -1, `too dirty|too distorted|clipping|خش خش*`],
  ["timing", 1, `too early|early|rushing|rushed|rushes|ahead of the beat|ahead|زود میاد|زوده|جلوتر از بیت|جلو میزنه`],
  ["timing", -1, `too late|late|behind the beat|behind|lagging|lags|dragging|drags|دیر میاد|دیره|عقب از بیت|عقب میمونه|عقبه|جا میمونه`],
];

/** The things there are to turn, named without a direction ("reverb", "the volume"). */
const NOUNS: [Field, string][] = [
  ["fadeIn", `fade it in|fades in|fade in|fadein|fade-in|فید این*|فیدین*|شروع آروم|آروم شروع*|کم کم شروع*|یواش یواش شروع*|کم کم بیاد`],
  ["fadeOut", `fade it out|fades out|fade out|fadeout|fade-out|fade away|fade|fading|end* softly|end* smoothly|ends abruptly|ends suddenly|stops suddenly|cuts off|فید اوت*|فیداوت*|فید*|آروم تموم*|کم کم تموم*|یواش یواش تموم*|یهو تموم*|یکدفعه تموم*|ناگهانی تموم*|یهویی تموم*`],
  ["reverb", `reverb*|hall|room sound|ambience|ambiance|space|room|cathedral|church|ریورب*|رورب*|فضا*|اتاق*|سالن*|طنین*`],
  ["echo", `echo*|delay*|slapback|throw|اکو*|پژواک*|دیلی*|دلی*`],
  ["bass", `bass*|sub|subs|low end|lowend|lows|low frequencies|eight~o~eight|808|808s|باس*|بیس*|صدای بم|فرکانس پایین`],
  ["treble", `treble|highs|high end|high frequencies|top end|presence|air|تریبل*|فرکانس بالا|زیر و بم`],
  ["mids", `mids|midrange|mid range|middle frequencies|میدرنج*|فرکانس میانی`],
  ["drive", `drive|درایو*`],
  ["width", `width|پهنا*`],
  ["pan", `pan|panned|panning|پن کن|پنش*`],
  ["duck", `duck*|داک*`],
  ["punch", `compress*|glue|کمپرس*|فشرده*`],
  ["speed", `speed|tempo|pace|bpm|سرعت*|تمپو*|بی پی ام`],
  ["pitch", `pitch*|semitone*|tone|octave (up|down)|نیم ?پرده|پیچ*|زیر و بمی|تن صدا`],
  ["level", `volume|level|gain|fader|ولوم*|صداش|بلندی*|حجم صدا`],
];

/** Who or what in the mix. */
export type Part = "vocal" | "beat" | "drums" | "bassline" | "melody" | "layers" | "all";

const PARTS: [Part, string][] = [
  ["layers", `harmony layer*|the harmony|the harmonies|the choir|the double|the doubles|backing vocals|background vocals|layers|هارمونیش|لایهها*|لایه*`],
  ["vocal", `vocal*|voice*|singer*|singing|sings|sang|rapper*|rapping|raps|rap vocal|lead vocal|acapella track|her|him|she|he|words|mic|
    خواننده*|وکال*|آواز*|صدای خواننده|رپر*|خوندن*|میخونه|می خونه|کلمات|کلمهها|حرفاش|شعر*`],
  ["drums", `drum*|kick*|snare*|hi hat*|hihat*|hats|percussion|clap*|cymbal*|درام*|کیک*|اسنیر*|اسنر*|هتها|هت*|پرکاشن*|ضرب زنی|طبل*`],
  ["bassline", `bassline|bass line|bass guitar|bass track|خط باس|گیتار باس|لاین باس`],
  ["melody", `melod*|synth*|piano*|guitar*|string*|violin*|keys part|chord*|lead synth|instruments|ملودی*|پیانو*|گیتار*|سینت*|ویولن*|ویولون*|آکورد*|ساز*`],
  ["beat", `beat*|music|instrumental*|backing track|backing|karaoke track|the track under*|بیت*|موزیک*|موسیقی*|آهنگ زیر*|پسزمینه*|پس زمینه*|ریتم*`],
  ["all", `whole song|whole thing|entire song|whole mix|the song|this song|my song|the mix|my mix|this mix|the track|my track|this track|the remix|everything|every thing|all of it|it all|overall|both|song|mix|track|master|all lanes|every line|
    کل آهنگ|کل میکس|کل کار|همه چیز*|همه چی*|همهش|همش|همه رو|همه|آهنگ*|میکس*|ترک*|هر دو*|جفتش*|مستر*|کلش`],
];

/** A stretch of the song, by name. */
export type Place = "chorus" | "verse" | "intro" | "ending" | "drop" | "entry" | "bridge" | "here" | "loop";

const PLACES: [Place, string][] = [
  ["chorus", `chorus*|hook*|refrain*|کورس*|همخوانی*|ترجیع*|هوک*`],
  ["verse", `verse*|ورس*|بند*`],
  ["bridge", `bridge*|middle eight|middle part|the middle|بریج*|وسط*|میانه*`],
  ["intro", `intro*|beginning|opening|the start|at the start|start of*|first part|اینترو*|شروعش|شروع آهنگ|اول آهنگ|اولش|ابتدا*|مقدمه*|سرآغاز*`],
  ["ending", `outro*|ending|the end|at the end|end of*|last part|finale|اوترو*|آخرش|آخر آهنگ|پایان*|انتها*|تهش|ته آهنگ`],
  ["entry", `when the (vocal|voice|singer|singing) (comes in|starts|enters)|where the (vocal|voice|singer|singing) (comes in|starts|enters)|vocal entry|first line|first word|جایی که میخونه|وقتی میخونه|شروع خوندن|شروع وکال|ورود خواننده|ورود وکال`],
  ["loop", `the loop|loop region|in the loop|the selection|selected|selected part|what i selected|قسمت انتخاب*|انتخاب شده|بخش انتخابی|توی لوپ`],
  ["here", `right here|from here|here|this part|this section|this bit|this moment|this spot|at this point|current position|playhead|right now where|همینجا*|اینجا*|این قسمت*|این تیکه*|این بخش*|این جاش|از اینجا|این لحظه`],
];

/** Everything else it understands, by meaning. */
export type Word =
  // Whole requests
  | "keep" | "undoAll" | "undo" | "redo" | "before" | "after" | "play" | "stop" | "best" | "another" | "finish" | "good" | "sync" | "key" | "balance" | "natural"
  // Moments, layers, styles
  | "dropMoment" | "bigDrop" | "build" | "breakdown" | "acapella" | "stutter" | "reverse" | "filter" | "pump" | "gate" | "switch" | "energy" | "calmer" | "swell"
  | "harmony" | "double" | "octave" | "choir" | "layer"
  | "club" | "festival" | "lofi" | "chill" | "hard" | "radio" | "short" | "slowed" | "spedup" | "surprise" | "echoOut" | "proMix" | "master"
  | "instrumental" | "mashup" | "duet" | "blend" | "swap" | "longIntro" | "rightAway" | "noGaps" | "chorusFirst" | "extended" | "clash" | "newsong"
  // Doing things
  | "up" | "down" | "off" | "on" | "set" | "only" | "except" | "mute" | "unmute" | "cut" | "repeat" | "loopOn" | "loopOff" | "left" | "right" | "center"
  | "too" | "lacking" | "enough" | "not" | "dont" | "keepSame" | "also" | "it" | "than" | "to" | "half" | "twice"
  | "little" | "lot" | "max"
  // Asking
  | "why" | "changed" | "check" | "how" | "howto" | "what" | "where" | "when" | "which" | "is" | "polite" | "meaning" | "able" | "next" | "names"
  | "find" | "library"
  // Small talk
  | "hello" | "thanks" | "praise" | "yes" | "no" | "who" | "bad"
  // Places in the app
  | "save" | "export" | "publish" | "record" | "lyrics" | "split" | "removeSinger" | "video" | "share" | "upload" | "shortcuts" | "mixer" | "easyMode" | "proMode" | "vocalMode" | "history" | "clear" | "autotune";

const WORDS: [Word, string][] = [
  // --- Particular phrases first ---------------------------------------------------------------
  ["slowed", `slowedreverb|slowed|slowed down version|اسلوِد*|اسلود*|اسلو ریورب|اسلو`],
  ["spedup", `spedup|speed up version|nightcore*|sped|اسپید آپ*|اسپیدآپ*|نایتکور*|نایت کور*`],
  ["undoAll", `undo everything|undo all|undo it all|undo all of it|start over|start again from scratch|from scratch|reset everything|reset all|reset it|reset|take everything off|remove everything|remove all changes|remove all the changes|remove all|back to the original|back to original|original version|original mix|clear all changes|
    همه رو برگردون*|همه چی رو برگردون*|همه تغییرات رو*|همه رو بردار|همه رو حذف*|از اول شروع*|از نو*|ریست*|نسخه اصلی|مثل روز اول|مثل اولش|برگرد به اول|برگردون به اول`],
  ["redo", `redo|put it back on|do it again after undo|دوباره انجامش بده|ردو`],
  ["changed", `what did you do|what did you change|what did you just do|what have you done|what changed|what has changed|whats changed|what is changed|what happened|whats different|explain what you did|
    چیکار کردی|چی کار کردی|چکار کردی|چی عوض شد*|چی تغییر*|چه تغییر*|چی رو عوض کردی|چی شد|چیا عوض شد`],
  ["undo", `undo that|undo this|undo it|undo|take it back|take that back|take that off|take it off|revert that|revert it|revert|go back one|go back|put it back|how it was|the way it was|like it was|not that|not like that|never mind|nevermind|cancel that|cancel it|cancel|
    برگردون*|برش گردون|برگرد عقب|برگرد|لغوش*|لغو*|بیخیالش*|بیخیال*|کنسلش*|کنسل*|پشیمون*|مثل قبلش*|مثل قبل|به قبل|قبلی رو بیار|نه این نه`],
  ["keep", `keep it|keep that|keep this|keep them|keep these|keep those|keep the change*|keep all|keep both|save the change*|ill take it|i will take it|thats the one|thats it|this is the one|use this|use that|go with this|go with that|lets go with|apply it|lock it in|confirm|
    نگهش دار*|نگه دار*|نگهدار*|نگهشون دار*|همین خوبه|همینو میخوام|همین رو میخوام|همین باشه|همین عالیه|قبوله|تاییده|تایید*|ثبتش کن|ثبت کن|همینو نگه*`],
  ["finish", `finish it|finish this|finish my (song|track|mix|remix)|finish the (song|track|mix|remix)|finish|finished|complete it|complete my (song|track|mix|remix)|complete song|complete|make me a (full |whole |complete )~(song|remix|track)|make a (full |whole |complete )~(song|remix)|make me a remix|make a remix|remix it|remix this|turn it into a (song|remix|hit)|turn this into a (song|remix|hit)|make it a hit|a hit|hit song|banger|produce it|produce this|produce my (song|track)|full remix|do it all|do everything|all of it for me|do it for me|autopilot|auto pilot|do your thing|do your magic|work your magic|
    تمومش کن|تموم کن|کاملش کن|کامل کن|کاملش*|یه ریمیکس*|یک ریمیکس*|ریمیکسش*|ریمیکس کن|آهنگ کامل*|هیت*|همه کارا*|همه کار*|خودت درستش*|خودت بساز*|بترکون*|بترکونش*|جادو کن|خودکار*|اتوماتیک*`],
  ["proMix", `pro mix*|mix and master*|mix it|mix this|mix my (song|track|vocal|remix)|mixing|sound engineer|engineer it|engineer*|میکس و مستر*|میکسش کن*|میکس کن*|پرو میکس*|مهندس صدا*`],
  ["master", `master it|master this|master my*|master the (song|track|mix)|mastered|mastering|remaster*|ready for (spotify|streaming|youtube|apple music)|for (spotify|streaming|apple music|soundcloud)|streaming loudness|loudness|lufs|loud as (other|commercial|real) (songs|tracks|records)|مسترش کن*|مستر کن*|مسترینگ*|برای اسپاتیفای*|لادنس*`],
  ["best", `best version*|best one|the best|best|try everything|try all|try them all|all the options|options|other versions|(few|some|3|2|4|5) (versions|options|ideas|takes)|versions|variations|give me ideas|give me some ideas|any ideas|ideas|audition*|compare versions|you choose|you decide|you pick|pick for me|choose for me|let ai choose|surprise me with the best|whatever you think|whatever sounds best|up to you|suggest*|recommend*|
    بهترینش*|بهترین*|چندتا نسخه|چند تا نسخه|چند نسخه|نسخهها*|نسخه*|پیشنهاد*|ایده*|خودت انتخاب*|خودت بگو*|هرچی خودت*|هر چی خودت*|سلیقه خودت*|گزینه*|چند مدل*|مدلهای مختلف`],
  ["find", `(another|new|different|better|other) (beat|vocal|vocals|song|songs|instrumental|singer)|need a (new )~(beat|vocal|song|instrumental)|want a (new |different |another )~(beat|vocal|song|instrumental)|(change|replace) the (beat|vocal|song|instrumental)|(what|which) (beat|beats|song|songs|vocal|vocals) (would |will |could )~(go*|fit*|match*|work*)|
    یه بیت دیگه*|یک بیت دیگه*|بیت دیگه*|بیت جدید*|بیت بهتر*|بیت مناسب*|آهنگ دیگه*|وکال دیگه*|وکال جدید*|وکال مناسب*|بیت رو عوض*|وکال رو عوض*`],
  ["another", `another one|another version|another|something else|something different|something new|a different one|different one|different version|different|next one|the other one|other one|try again|not this one|one more version|new one|
    یکی دیگه*|یه چیز دیگه*|چیز دیگه*|چیز دیگری|یه مدل دیگه*|مدل دیگه*|بعدیش*|بعدی*|متفاوت*|جور دیگه*`],
  // --- Asking ----------------------------------------------------------------------------------
  ["next", `what should i do next|what should i do|what do i do now|what now|whats next|what next|next step*|now what|what else can i|what else should i|what else|whats left|what is left|what would you do|how can i improve|what can i improve|
    حالا چیکار*|حالا چی|بعدش چیکار*|بعدش چی|قدم بعدی*|دیگه چیکار*|چیکار کنم|چی کار کنم|چکار کنم|چی مونده|چه کنم`],
  ["able", `what can you do|what do you do|what are you able|how do you work|how does this work|how do i use you|help me|help|what can i ask|what can i say|commands|examples|
    چیکار میتونی*|چی کار میتونی*|چه کارایی*|چه کارهایی*|چیا بلدی|چی بلدی|راهنمایی*|راهنما*|کمکم*|کمک*|چی بگم|چی بپرسم|چطور کار میکنی`],
  ["names", `name (it|this|my song|my remix|the song|the remix|my track)|what should i call*|what should i name*|what do i call*|title*|song name|remix name|a name|names for|name ideas|name|
    اسم*|عنوان*|چی بذارم اسمش*|نامش|نام آهنگ`],
  ["why", `why|how come|whats wrong|what is wrong|whats the problem|what is the problem|whats off|problem*|issue*|wrong|
    چرا*|مشکل*|ایراد*|عیب*|اشکال*|چشه|چیشه`],
  ["check", `mix check|check it|check my mix|check the mix|check|analyse*|analyze*|review*|rate*|score*|judge|feedback|opinion|how does it sound|how is it|hows it|how good|what do you think|what you think|does it sound (good|ok|okay|right|fine)|does this sound (good|ok|okay|right|fine)|is it (good|ok|okay|ready|done)|is this (good|ok|okay|ready|done)|is my (mix|song|remix) (good|ok|okay|ready|done)|critique|
    چک*|بررسی*|نظرت*|چطوره|چطور شده|چطور شد|خوبه ؟|خوب شده ؟|خوب شد ؟|امتیاز*|نمره*|آنالیز*|تحلیل*|ارزیابی*`],
  // --- Sound good, together --------------------------------------------------------------------
  ["natural", `natural|robotic|robot|unnatural|artificial|processed|over processed|طبیعی*|رباتی*|روباتی*|مصنوعی*|غیرطبیعی*`],
  ["sync", `in sync|out of sync|sync*|in time|on time|on the beat|to the beat|with the beat|off beat|offbeat|off the beat|out of time|line* up|lined up|align*|match them|match it|match the (tempo|bpm|speed|beat)|match tempos|match bpm|match*|same (tempo|speed|bpm)|in the pocket|lock* (it|them|to|in)|make them fit|fit together|fit them|fits|fit the beat|fit|work together|go together|groove*|timing|drift*|
    سینک*|سنک*|هماهنگ*|همزمان*|هم زمان*|روی بیت|رو بیت|با بیت|منطبق*|جفت و جور*|جفت کن*|جفتشون*|میزون*|جور کن*|جورش*|جور*|با هم بخون*|به هم بخور*|به هم میخور*|باهم*|گروو*`],
  ["key", `in tune|out of tune|off key|offkey|off tune|in key|same key|match the key*|key match*|pitch match*|harmonic*|clash* key*|dissonan*|sour|notes|key|tuned|tune|tuning|
    کلید*|گام*|کوک*|فالش*|خارج میخونه|خارج می خونه|خارج از گام|خارجه|نت ها|نتها*|ناکوک*`],
  ["clash", `both singers at once|two vocals at once|singing over each other|vocals clash*|vocals overlap*|voices overlap*|talking over|sing over each other|روی هم میخونن|همزمان میخونن|صداها قاطی*|قاطی شده`],
  ["balance", `balance*|even out|even it out|even them out|level* the (vocal|beat|mix)|blend in|sit* in the mix|sits|sit better|بالانس*|تعادل*|متعادل*|بنشون*|بشینه توی`],
  // --- Moments ------------------------------------------------------------------------------------
  ["chorusFirst", `chorus first|start with the chorus|start from the chorus|open with the chorus|hook first|start with the hook|اول کورس*|با کورس شروع*|کورس اول باشه`],
  ["longIntro", `longer intro|long intro|extend the intro|dj intro|dj friendly|8 bar intro|اینترو* طولانی*|اینترو* بلندتر|شروع طولانی*`],
  ["rightAway", `start right away|straight in|right away|no intro|skip the intro|cut the intro|remove the intro|without the intro|without intro|shorter intro|intro is too long|vocal* (starts|start|comes in|come in) (sooner|earlier|right away|immediately|too late)|get to the (vocal|singing) (faster|sooner)|
    بدون اینترو|اینترو* رو حذف*|اینترو* رو بردار*|اینترو* کوتاه*|از اول بخونه|زودتر بخونه|زودتر شروع کنه|سریع شروع*|یهو شروع*|اینترو خیلی طولانی*`],
  ["noGaps", `no gaps|close the gap*|remove the gap*|close gaps|remove the silence*|cut the silence*|remove silence*|cut silence*|silent part*|dead air|silence*|gaps|gap|فاصلهها*|فاصله* رو*|سکوت*|جاهای خالی|جای خالی|قسمتهای خالی|خالی بین`],
  ["extended", `extended|longer version|make it longer|longer|extend*|طولانیتر*|طولانی کن*|بلندتر بشه زمانش`],
  ["short", `tiktok*|tik tok*|reels|reel|shorts|short version|shorter version|shorter|shorten|make it short|too long|30 second*|15 second*|60 second*|
    تیکتاک*|تیک تاک*|ریلز*|شورتز*|شورت*|کوتاهتر*|کوتاه*|خلاصه*|خیلی طولانیه|طولانیه`],
  ["bigDrop", `big drop|bigger drop|huge drop|massive drop|drop bigger|drop harder|drop hit* harder|drop hit* hard|drop hit* (a lot |much |way )~harder|make the drop (hit|land) (harder|hard)|drop stronger|hard drop|make the drop (big*|huge|slam|hard*|strong*|massive)|drop slam*|
    دراپ* رو قوی*|دراپ* قوی*|دراپ* رو بزرگ*|دراپ* بزرگ*|دراپ* رو محکم*|دراپ* محکم*|دراپ* سنگین*|دراپ* خفن*`],
  ["switch", `beat switch|switch the beat|switch up|switch-up|beat change|change the beat halfway|تعویض بیت|بیت سوییچ|بیت سوئیچ|بیت عوض بشه`],
  ["breakdown", `breakdown|break down|(beat|music|drums|everything|instruments) (drop*|cut*|go|goes) (out|away|silent|quiet)|drums (drop*|go|cut) out|drop the drums|beat drops out|drop the beat out|drums out|no drums for a (moment|bit)|strip it (down|back)|strip down|strip back|بریکداون*|بریک دان*|بریک*|درام* قطع*|درام* رو قطع*`],
  ["dropMoment", `on the drop|at the drop|to the drop|with the drop|the drop|a drop|drops|drop|hook on the*|climax|big moment|peak moment|دراپ*|نقطه اوج|اوج آهنگ|اوج*`],
  ["build", `buildup*|build it up|build* tension|build|builds|riser*|rise into|tension|بیلداپ*|بیلد آپ*|بیلد*|اوجگیری*|تنش*|هیجان قبل*`],
  ["acapella", `acapella moment|acapella part|acapella|voice alone|vocal alone|just the voice for a (moment|bar|bit|second)|voice on its own|آکاپلا*|اکاپلا*|صدا* تنها*|بدون موزیک برای*`],
  ["stutter", `stutter*|chop*|glitch*|repeat the first word|word repeat|استاتر*|لکنت*|تکه تکه*|تیکه تیکه*|بریده بریده*`],
  ["echoOut", `echo out|echo (on |at )~the (last (word|line)|end)|(last word|ending|end) echo*|(last word|vocal) trail* (off|away)|echo ending|اکوی آخر*|اکو* آخر*|کلمه آخر اکو*`],
  ["swell", `swell*|reverse swell|whoosh|سوئل*|سوول*`],
  ["reverse", `reverse*|backwards|backward|play it backwards|برعکس*|معکوس*|ریورس*`],
  ["filter", `filter sweep|filter*|sweep*|open up slowly|muffled intro|فیلتر*`],
  ["pump", `pumping|pump*|sidechain*|pulsing|breathing|bouncy|bounce|bounc*|پامپ*|ساید ?چین*|تپش*|ضربان*`],
  ["gate", `trance gate|gated|gate|گیت*`],
  ["energy", `more energy|energy|energetic|energi*|hype*|exciting|excite*|more life|alive|lively|boring|bland|lifeless|flat|dynamic*|more fun|danceable|انرژی*|پرانرژی*|هیجان*|جون دار*|جاندار*|زندهتر*|خسته کننده*|خستهکننده*|بیروح*|بی روح*|یکنواخت*|حوصله سر بر*|حوصلهسربر*`],
  ["calmer", `calmer|calm down|less busy|too busy|less crowded|crowded|messy|chaotic|too much going on|simpler|simplify|خلوتتر*|خلوت*|شلوغه*|شلوغ*|ساده تر*|سادهتر*|درهم*`],
  // --- Layers ---------------------------------------------------------------------------------------
  ["choir", `choir*|gospel*|crowd singing|many voices|گروه کر|کر گروهی|کرال*|همسرا*`],
  ["octave", `octave*|اکتاو*`],
  ["double", `double the vocal*|double* vocal*|vocal double*|doubled|doubling|doubler|stack* vocal*|stack* the vocal*|دابل*|دو لایه*|دولایه*`],
  ["harmony", `harmon*|second voice|third above|fifth above|sing along|backup singer*|backing singer*|هارمونی*|صدای دوم*|بک ?وکال*|هم خوان*|همخوان*`],
  ["layer", `layer*|لایه*`],
  // --- Songs together --------------------------------------------------------------------------------
  ["newsong", `new song from (everything|all)|one new song|combine (everything|all|all of them)|یه آهنگ جدید از*|از همه یه آهنگ*`],
  ["mashup", `mash* up|mashup*|mash them|mash|combine (them|the two|both|these|the songs)|mix (them|the two|both|these) together|put them together|مشاپ*|مش آپ*|ترکیبشون*|ترکیب*|قاطیشون*`],
  ["duet", `duet*|take turns|taking turns|back and forth|call and response|trade (lines|verses)|دوئت*|دونفره*|دو نفره*|نوبتی*|یکی در میون*`],
  ["blend", `dj blend|dj mix|dj transition|transition* into|from one (song )~into the (other|next)|segue|دی جی میکس*|دیجی*|ترنزیشن*`],
  ["swap", `swap the vocal*|swap vocal*|swap the beat*|swap them|swap*|جابجا*|جا به جا*|عوض کردن جای*`],
  // --- Styles ------------------------------------------------------------------------------------------
  ["club", `club*|dance*|edm|house|deep house|tech house|techno|party*|disco*|kolab*|کلاب*|رقص*|رقصی*|پارتی*|دنس*|دیسکو*|تکنو*|هاوس*|عروسی*`],
  ["festival", `festival*|main stage|mainstage|big room|anthem*|فستیوال*|جشنواره*`],
  ["lofi", `lofi*|study beats|study music|study|tape sound|لوفای*|درس خوندن*`],
  ["chill", `chill*|relax*|laid-back|calm|calming|gentle|easy listening|acoustic|lounge|چیل*|ریلکس*|ملایم*|آرامش*|آرامبخش*|لایت*`],
  ["hard", `hard*|trap|drill|bootleg|aggressive|aggression|angry|rage|heavy|hardstyle|dubstep|dnb|metal|brutal|هارد*|ترپ*|دریل*|سنگین*|خشن*|عصبانی*|تهاجمی*|وحشی*`],
  ["radio", `radio edit|radio version|radio hit|radio ready|radio friendly|radio mix|radio|pop song|pop version|poppy|pop|mainstream|commercial|رادیویی*|رادیو*|پاپ*|تجاری*`],
  ["surprise", `surprise*|random*|anything|something crazy|go crazy|go wild|be creative|creative|crazy|wild|unexpected|سورپرایز*|سوپرایز*|غافلگیر*|تصادفی*|شانسی*|هرچی*|هر چی*|دیوونه وار*|خلاق*|خلاقانه*|خفن*`],
  // --- Finding songs -------------------------------------------------------------------------------------
  ["find", `find*|look for|search for|search|get me|do you have|any other|bring me|looking for|پیدا*|بگرد*|جستجو*|سرچ*|داری که`],
  // --- Around the app ----------------------------------------------------------------------------------------
  ["removeSinger", `remove (the |a |one )~(other |second |male |female |man |woman |guy |girl )~(singer|person|man|woman|guy|girl)|take out (the |a |one )~(other |second |male |female )~(singer|person)|one of the singers|separate the singers|only one singer|خواننده دوم رو*|یکی از خواننده*|خواننده مرد*|خواننده زن*|صدای مرد*|صدای زن*`],
  ["split", `split (it|this|them|the (beat|song|track|music|instrumental)) into|split into (stems|parts)|separate the (drums|bass|beat|instruments|music)|separate the*|isolate the*|extract the*|stems|stem|جدا کردن درام*|درام* رو جدا*|باس* رو جدا*|تفکیک*|جدا کن*|جداسازی*|استم*`],
  ["autotune", `auto ?tune*|t-pain|pitch correct*|fix my singing|اتوتیون*|آتوتیون*|اوتوتیون*`],
  ["export", `export*|download*|mp3|wav|save (it |this )~(as|to) (a )~(file|mp3|wav|my computer|my phone)|دانلود*|خروجی*|اکسپورت*|فایلش*|ذخیره روی*`],
  ["publish", `publish*|post it|release*|put it online|make it public|منتشر*|پابلیش*|عمومی*`],
  ["video", `video*|clip for|instagram*|story|stories|social clip|ویدیو*|ویدئو*|اینستا*|استوری*|کلیپ برای*`],
  ["share", `share*|invite*|collab*|work with (a )~friend*|together with|send (it )~to|اشتراک*|دعوت*|همکاری*|بفرستم|بفرست*|شیر کن*`],
  ["save", `save it|save this|save my*|save the*|save|ذخیرهش*|ذخیره*|سیو*`],
  ["record", `record*|sing over*|my own voice|my voice|microphone*|ضبط*|خودم بخونم|صدای خودم*|میکروفن*|میکروفون*|رکورد*`],
  ["lyrics", `lyric*|the words of|subtitle*|متن آهنگ*|متن ترانه*|متن*|لیریک*|ترانه*|زیرنویس*|کارائوکه*`],
  ["upload", `upload*|import*|add (a |my |my own |another |more )~(song|songs|file|mp3|track|music)|from youtube|youtube*|from spotify|spotify*|آپلود*|یوتیوب*|اسپاتیفای*|آهنگ خودم*|آهنگ اضافه*|فایل خودم*`],
  ["instrumental", `instrumental version|(make|get|give me|want) (it |this |an |the )~instrumental|karaoke version|no singing|karaoke|بیکلام*|بی کلام*|بدون (خواننده|وکال|صدا)|نسخه کارائوکه*`],
  ["shortcuts", `shortcut*|hotkey*|keyboard*|میانبر*|شورتکات*|کلید میانبر*`],
  ["mixer", `mixer|mixing (desk|console)|console|faders|میکسر*`],
  ["easyMode", `easy mode|beginner mode|simple mode|حالت ساده|حالت آسون|حالت مبتدی`],
  ["proMode", `pro mode|producer mode|advanced mode|expert mode|حالت حرفهای|حالت پیشرفته|حالت پرو`],
  ["vocalMode", `vocal mode|vocalist mode|vocal studio|singer mode|حالت خواننده|حالت وکال`],
  ["history", `history|تاریخچه*|هیستوری*`],
  ["clear", `new conversation|clear (the )~chat|clear this chat|پاک کردن چت|چت رو پاک*`],
  // --- Playing ------------------------------------------------------------------------------------------------
  ["loopOff", `stop looping|loop off|turn off the loop|unloop|لوپ رو خاموش*|لوپ رو بردار*|لوپ نکن`],
  ["loopOn", `loop it|loop this|loop the|loop|on repeat|لوپش*|لوپ*`],
  ["before", `before and after|before|how (was it|it was) before|what was it like|hear the original|the original|compare|ab test|قبل و بعد*|قبلش*|مقایسه*`],
  ["after", `after|with the changes|بعدش رو*|با تغییر*`],
  ["repeat", `repeat*|twice in a row|again and again|تکرار*`],
  ["play", `press play|play*|let me hear|let me listen|i want to hear|hear it|hear that|hear this|listen to it|listen*|hear*|
    پخشش*|پخش*|پلی*|بشنوم*|بشنویم*|گوش بدم*|گوش بدیم*|گوش کنم*|بذار بشنوم*|بزن بریم`],
  ["stop", `stop playing|stop the music|stop|pause*|be quiet|shut up|silence please|استپ*|پاز*|متوقف*|وایسا*|بس کن|نگهش دار پخش|قطعش کن پخش`],
  // --- Sound good, plainly (after everything with "good" or "fix" in a longer phrase) ----------------------------
  ["good", `sound* (really |so |much )~(good|better|great|amazing|nice|professional|pro|perfect|awesome|best|sick|clean|right|dope|fire)|make it (really |so |much |a lot |a bit |a little )~(good|better|great|amazing|nice|nicer|professional|pro|perfect|awesome|sick|dope|fire|cool|cooler|pop|beautiful|clean|cleaner)|make this (really |much )~(good|better|great|amazing|nice|professional|pro|perfect|awesome|sick|dope|fire|cool|beautiful)|be (good|better|great|perfect|nice)|good enough|fix it all|fix everything|fix all|fix it|fix this|fix my*|fix the mix|fix|repair|improve*|enhance*|upgrade|clean it up|clean this up|clean up|clean mix|polish*|auto ?mix|auto ?fix|auto ?master*|professional*|better|studio quality|
    بهترش*|بهتر*|درستش*|درست کن*|درست بشه*|درست شه*|خوبش کن*|خوب کن*|خوب بشه*|خوب شه*|قشنگش*|قشنگتر*|قشنگ کن*|قشنگ*|زیباتر*|زیبا*|حرفهایش*|حرفهایتر*|حرفهای*|حرفه ای*|عالیش*|عالی کن*|مرتبش*|مرتب*|ردیفش*|ردیف کن*|اوکیش*|اوکی کن*|تمیزش*|تمیز*|خوشگلش*|خوشگل*|تعمیر*|اصلاح*`],
  // --- Small talk ---------------------------------------------------------------------------------------------------
  ["thanks", `thank you*|thanks*|thank u|thx|ty|cheers|appreciate it|ممنون*|مرسی*|متشکر*|تشکر*|دمت گرم*|دستت درد نکنه*|دستت طلا|سپاس*`],
  ["hello", `hello*|hi|hey*|yo|good (morning|evening|afternoon)|sup|whats up|سلام*|درود*|هی|خوبی|خسته نباشی*`],
  ["who", `who are you|what are you|are you (a )~(robot|bot|ai|human|real|claude|chatgpt|gpt)|your name|کی هستی|چی هستی|تو کی*|اسمت*|رباتی|هوش مصنوعی*`],
  ["praise", `love it|i love (it|this|that)|i like (it|this|that)|i really like (it|this)|perfect|amazing|awesome|excellent|beautiful|brilliant|incredible|insane|wow|omg|great|nice|cool|sick|dope|fire|lit|good job|well done|good|thats good|so good|lovely|
    عالیه*|عالی*|عاشقشم*|خیلی خوبه*|خوبه*|خوب شد*|چه خوب*|محشره*|محشر*|فوقالعاده*|فوق العاده*|بینظیر*|بی نظیر*|باحاله*|باحال*|ایول*|آفرین*|دوستش دارم*|دوست دارم*|خوشم اومد*|حال کردم*|دمت*|وای`],
  ["bad", `i hate (it|this|that)|hate it|i dont like (it|this|that)|dont like (it|this|that)|doesnt sound good|does not sound good|sounds (bad|awful|terrible|horrible|weird|off|wrong|worse|strange)|terrible|awful|horrible|worse|ugly|sucks|trash|weird|bad|
    خیلی بده|چقدر بده|صداش بده|میکسش بده|بد شد*|بدتر*|خرابه*|خرابش کردی*|خراب*|افتضاح*|مزخرف*|زشت*|خوشم نیومد*|دوست ندارم*|دوستش ندارم*|بد صدا*|بد به نظر*|عجیبه*|چرته*`],
  ["yes", `yes*|yeah*|yep|yup|sure|ok|okay|go ahead|go for it|do it|lets do it|please do|of course|absolutely|definitely|why not|sounds good|آره*|بله*|اره*|باشه*|اوکی*|حتما*|انجامش بده*|انجام بده*|بزن بریم|برو بریم|موافقم*|البته*`],
  ["no", `no thanks|no thank you|nope|nah|not now|dont bother|نه مرسی|نه ممنون|نه|نخیر|نمیخوام*|نمی خوام*|لازم نیست*`],
  // --- The little words -------------------------------------------------------------------------------------------------
  ["howto", `how do i|how can i|how to|how do you|how would i|how should i|where do i|where can i|where is the button|can i|is there a way|is it possible|possible to|
    چطور میتونم*|چطوری میتونم*|چجوری*|چه جوری*|چطوری*|چگونه*|از کجا میتونم*|از کجا*|میشه من|میتونم*|راهی هست*`],
  ["polite", `can you|could you|would you|will you|can we|could we|please|pls|plz|i want to|i want you to|i want it to|i want|i would like|id like|i need|i wish|lets|how about|what about|what if|try to|try|maybe|just|
    میشه|میتونی*|میشود|لطفا*|لطف کن*|میخوام*|میخواهم*|دلم میخواد*|دوست دارم که*|بیا|نظرت چیه که*|چطوره که*|اگه بشه|اگر میشه|یه لطفی*`],
  ["meaning", `what is an|what is a|whats a|whats an|what are|what does|what do you mean by|whats the meaning of|meaning of|mean|means|meaning|define|definition|explain|tell me about|
    یعنی چی*|یعنی چه*|یعنی*|معنی*|معنیش*|توضیح*|منظور*|چیست`],
  ["dont", `dont|do not|dont you|never|without changing|without touching|no changing|leave|except for changing|دست نزن*|تغییر نده*|عوض نکن*|عوضش نکن*|نکن|نباشه تغییر*|بدون تغییر*|کاری نداشته باش*|ولش کن*`],
  ["keepSame", `keep the|keep its|keep my|keep|preserve*|stays the same|stay the same|the same|as is|as it is|untouched|alone|حفظ*|همون بمونه*|همونطور بمونه*|ثابت*|دستنخورده*|دست نخورده*|نگه داره`],
  ["what", `what is the|whats the|what is|whats|what|چیه*|چی|چیست*|چه|چنده*|چند`],
  ["where", `where is|wheres|where are|where|at what time|کجاست*|کجای*|کجا*`],
  ["when", `when|کی میاد|چه موقع*|چه وقت*`],
  ["which", `which|کدوم*|کدام*`],
  ["is", `is it|is the|is this|is my|is there|are they|are the|are there|does it|does the|do they|is|are|does|was|were|آیا|هست|هستش|ایا`],
  ["how", `how long|how fast|how many|how much|how loud|how|چقدر*|چندتا*|چند تا*|چطور*`],
  ["unmute", `unmute*|turn on|switch on|bring back|come back|آنمیوت*|روشن*|برگردون صداش|دوباره بیار*|از سکوت دربیار*`],
  ["mute", `mute*|silence*|silent|turn off|switch off|shut off|میوت*|بیصدا*|بی صدا*|ساکت*|خاموش*|قطع*`],
  ["only", `only|just the|solo*|nothing but|by itself|on its own|alone|فقط*|تنها*|سولو*`],
  ["except", `except*|apart from|but not|other than|besides|all but|everything but|به جز*|بجز*|غیر از*|مگر*|جز*`],
  ["half", `in half|half the|half|halve|halfway|نصف*|نیم`],
  ["twice", `twice as|twice|double*|2x|two times|دو برابر*|دوبرابر*`],
  ["too", `way too|much too|a bit too|a little too|too much|too many|too|excessive*|over the top|overdone|بیش از حد*|بیش از اندازه*|زیاده*|زیادیه*|زیاد شده*|زیاد شد|خیلی زیاد*|زیادی*`],
  ["lacking", `needs more|need more|could use (some |more |a bit more )~|lacks|lacking|missing|not much|short on|کمه|کم داره|کم داریم|نداره|ضعیف*`],
  ["max", `as much as (possible|you can)|as (loud|high|low|fast|slow|big|wide) as (possible|you can)|to the max|maximum|maxed|max|all the way|completely|full|fully|100%|extreme*|insanely|تا آخر*|تا ته*|حداکثر*|نهایت*|کاملا*|ماکسیمم*`],
  ["lot", `a whole lot|a lot more|a lot|lots|way more|way less|way|much more|much|really|very|super|massive*|massively|huge*|seriously|significantly|considerably|far|heavily|tons of|so much|plenty|even|خیلی*|حسابی*|کلی*|بسیار*|شدیدا*|به شدت*|زیادی|فراوان*|بدجور*`],
  ["little", `a little bit more|a little bit|a little|a tiny bit|tiny bit|a bit more|a bit|a touch|a tad|a hair|slightly|slight|somewhat|kind of|kinda|sort of|just a|subtl*|gently|barely|small|tiny|bit|little|
    یه کم*|یک کم*|یکم*|یکمی*|یه ذره*|یه خورده*|یه خرده*|یه مقدار*|یک مقدار*|یه نمه*|یه کوچولو*|کمی*|اندکی*|ذرهای*|یه ریزه*|مقداری*`],
  ["enough", `isnt enough|not enough|arent enough|enough|کافی نیست*|به اندازه کافی*|کافی*`],
  ["not", `isnt|is not|arent|not as|not so|not that|not|doesnt|does not|aint|wasnt|نیستش*|نیست*|نباشه*|نمیشه*`],
  ["off", `get rid of|take out|take off|take away|remove*|delete*|without any|without|with no|kill*|drop out|disable*|eliminate*|lose the|no more|no|none|zero|off|
    حذفش*|حذف*|بردارش*|بردار*|برداشته*|بدون*|پاک*|از بین ببر*|نباشه*|خاموش*|صفر*|درش بیار*|دربیار*`],
  ["up", `turn* up|turned up|turn it up|crank* it up|crank* up|crank*|bring* up|push* up|bump* up|bump*|raise*|boost*|increase*|amplif*|strengthen*|add some|add a|add|adding|put some|put a|put|give (it|the|me|us)|more of|more|extra|another bit of|bigger|stronger|higher|up|with|
    زیادترش*|زیادتر*|زیادش*|زیاد کن*|زیاد بشه*|زیاد*|بیشترش*|بیشتر*|اضافهش*|اضافه*|ببر بالا*|ببرش بالا*|بالاترش*|بالاتر*|بالا ببر*|بالا*|تقویت*|قویترش*|قویتر*|قوی*|بده بهش*|بهش بده*|بذار*|بزن*|بیار*`],
  ["down", `turn* down|turned down|turn it down|bring* down|dial* (it )~(back|down)|tone* (it )~down|cut back|pull* back|ease (up|off)|back off|reduce*|decrease*|lessen*|lower*|drop the (volume|level|pitch|key|tempo|speed|bpm|reverb|echo|bass|treble)|weaker|less of|less|fewer|down|
    کمترش*|کمتر*|کمش*|کم کن*|کم بشه*|کم*|بیار پایین*|بیارش پایین*|پایینترش*|پایینتر*|پایین بیار*|پایین*|کاهش*|ضعیفتر*`],
  ["cut", `cut out|cut off|cut|trim*|chop off|shave off|برش*|ببر|ببرش|قیچی*|بریدن*`],
  ["left", `to the left|on the left|left side|left|چپ*|سمت چپ`],
  ["right", `to the right|on the right|right side|pan right|panned right|hard right|راست*|سمت راست`],
  ["center", `to the middle|to the center|to the centre|in the center|centre|center|وسط باشه*`],
  ["set", `set (it |the .{1,12} )~to|set at|set|بذارش روی*|بذار روی*|تنظیم*`],
  ["on", `on|روشن`],
  ["also", `as well|also|too as well|likewise|same for|همچنین*|هم`],
  ["than", `louder than|quieter than|than the|than|over the|above the|compared to|نسبت به*`],
  ["to", `to|تا|به`],
  ["it", `it|that|this|them|these|those|one|اون*|این*|همین*|همون*|ش`],
  ["library", `library|from the library|کتابخانه*|کتابخونه*`],
];

/** Words that carry no meaning here: skipped, and never "not understood". */
const FILLER = `they|theyre|line|lines|two|show|open|سه|دو|بلدی|خودت|قبل|songs|touch|touching|move|moving|bring|back|leave|remix*|version|vibe|vibes|effect|effects|audio|style|mode|idea|music|turn|turning|db|decibel*|percent|bars|bar|beats|seconds|second|sec|secs|minute|minutes|semitones|semitone|step|steps|bpm|first|last|third|fourth|once|every|quite|right|little|bit|good|between|until|till|before|after|during|over|under|through|around|near|next|whole|entire|also|too|please|hit|hits|lands|land|comes|go|a|an|the|of|for|my|your|our|its|me|you|i|im|we|us|be|been|being|is|are|was|do|does|did|so|as|at|by|in|into|onto|from|out|very|then|now|there|here|make|makes|making|made|get|gets|got|gotta|getting|have|has|had|let|like|would|should|could|will|can|might|must|want|wants|need|needs|needed|think|feel|feels|feeling|sound|sounds|sounding|sounded|kind|sort|thing|things|stuff|some|any|again|bro|dude|man|mate|buddy|friend|please|really|actually|basically|literally|maybe|perhaps|well|oh|um|uh|hmm|ah|also|and|or|but|if|when|while|because|cause|since|though|just|only|still|even|yet|already|going|go|goes|come|comes|coming|put|give|gives|giving|take|takes|taking|use|using|change|changes|changed|apply|do|doing|done|start|starts|end|ends|bit|time|times|part|parts|section|way|same|other|others|all|every|each|both|more|less|most|least|him|her|who|which|what|where|how|why|that|this|those|these|with|without|on|off|up|down|to|not|no|yes|one|ones|
  ریمیکس*|درصد|دسیبل|میزان|ثانیه|دقیقه|ضرب|میده|میدم|میدی|میاد|میشه|میزنه|میکنه|میکنی|میکنم|بکنی|بکنم|بکنه|شو|رو|را|و|ی|که|از|به|با|در|تو|توی|توش|روی|برای|واسه|برام|بهم|من|تو|ما|شما|او|اون|این|آن|یه|یک|هم|هست|است|باشه|باشد|بشه|بشود|شه|شد|شده|شدن|کن|کنه|کنی|کنم|کنید|کنیم|کردن|کرد|کردم|کردی|کرده|بکن|بده|بدم|بدی|بذار|بزن|داره|دارم|داری|دار|میخوام|میخواد|میخوای|خیلی|اگه|اگر|پس|دیگه|حالا|الان|بعد|بعدش|اول|آخر|ولی|اما|یا|چون|تا|همین|همون|چی|چه|کی|لطفا|یعنی|میشه|نمیشه|باید|شاید|انگار|مثل|مثلا|واقعا|داداش|رفیق|جان|عزیزم|خب|خوب|آقا|بابا|هر|چیز|چیزی|جوری|طوری|حس|حالت|صدا|صدای|صداش`;

// --- Compiled ------------------------------------------------------------------------------------------------------

const LETTER = "a-z0-9\\u0600-\\u06FF";

/** A phrase list as one pattern (longest first), its spelling put through the same reader as a request. */
function compile(list: string): RegExp {
  const phrases = topLevel(list)
    .map((p) => p.replace(/\s+/g, " ").trim())
    // "auto ?tune": the space may be left out.
    .map((p) => p.replace(/ \?(?=[a-z\u0600-\u06FF])/g, "~"))
    .filter(Boolean)
    // Choices in brackets, spelled out: "make (it|this) pop".
    .flatMap(spellOut)
    .map((p) =>
      p
        .split(" ")
        .map((word) => {
          const open = word.endsWith("*");
          const plain = PERSIAN.test(word) ? readText(open ? word.slice(0, -1) : word).text : open ? word.slice(0, -1) : word;
          return plain.replace(/[.+^${}()|[\]\\/]/g, "\\$&").replace(/\?/g, "\\?").replace(/~/g, " ?") + (open ? `[${LETTER}]*` : "");
        })
        .join(" ")
    )
    .sort((a, b) => b.length - a.length);
  return new RegExp(`(?<![${LETTER}])(?:${[...new Set(phrases)].join("|")})(?![${LETTER}])`, "g");
}

const PERSIAN = /[\u0600-\u06FF]/;

/** The phrases of a list: cut at every "|" that isn't inside brackets. */
function topLevel(list: string): string[] {
  const phrases = [""];
  let depth = 0;
  for (const c of list) {
    if (c === "|" && !depth) phrases.push("");
    else {
      depth += c === "(" ? 1 : c === ")" ? -1 : 0;
      phrases[phrases.length - 1] += c;
    }
  }
  return phrases;
}

/** "(few|some) versions" → "few versions", "some versions"; "(the )~x" → "the x", "x". */
function spellOut(phrase: string): string[] {
  const at = phrase.match(/\(([^()]*)\)(~?)/);
  if (!at) return [phrase.replace(/\s+/g, " ").trim()];
  const choices = [...at[1].split("|"), ...(at[2] ? [""] : [])];
  return choices.flatMap((c) => spellOut(phrase.slice(0, at.index) + c + phrase.slice(at.index! + at[0].length)));
}

export type Hit =
  | { type: "pole"; field: Field; dir: 1 | -1; complaint: boolean; text: string; at: number }
  | { type: "field"; field: Field; text: string; at: number }
  | { type: "part"; part: Part; text: string; at: number }
  | { type: "place"; place: Place; text: string; at: number }
  | { type: "vibe"; vibe: string; text: string; at: number }
  | { type: "word"; word: Word; text: string; at: number };

type Entry = { pattern: RegExp; hit: (text: string, at: number) => Hit };

/**
 * The order meanings are looked for: sounds asked for by name ("old
 * radio", before "radio"), whole phrases, then the places and parts of a
 * song, then adjectives and effects, and the little words last.
 */
const LITTLE = WORDS.findIndex(([w]) => w === "howto");
const TALK = WORDS.findIndex(([w]) => w === "good");
const ENTRIES: Entry[] = [
  ...RECIPES.map((r): Entry => ({ pattern: compile(r.words), hit: (text, at) => ({ type: "vibe", vibe: r.id, text, at }) })),
  ...WORDS.slice(0, TALK).map(([word, list]): Entry => ({ pattern: compile(list), hit: (text, at) => ({ type: "word", word, text, at }) })),
  ...NOUNS.slice(0, 2).map(([field, list]): Entry => ({ pattern: compile(list), hit: (text, at) => ({ type: "field", field, text, at }) })),
  ...COMPLAINTS.map(([field, dir, list]): Entry => ({ pattern: compile(list), hit: (text, at) => ({ type: "pole", field, dir, complaint: true, text, at }) })),
  ...WISHES.map(([field, dir, list]): Entry => ({ pattern: compile(list), hit: (text, at) => ({ type: "pole", field, dir, complaint: false, text, at }) })),
  ...PLACES.map(([place, list]): Entry => ({ pattern: compile(list), hit: (text, at) => ({ type: "place", place, text, at }) })),
  ...PARTS.slice(0, 4).map(([part, list]): Entry => ({ pattern: compile(list), hit: (text, at) => ({ type: "part", part, text, at }) })),
  ...NOUNS.slice(2).map(([field, list]): Entry => ({ pattern: compile(list), hit: (text, at) => ({ type: "field", field, text, at }) })),
  ...WORDS.slice(TALK, LITTLE).map(([word, list]): Entry => ({ pattern: compile(list), hit: (text, at) => ({ type: "word", word, text, at }) })),
  ...PARTS.slice(4).map(([part, list]): Entry => ({ pattern: compile(list), hit: (text, at) => ({ type: "part", part, text, at }) })),
  ...WORDS.slice(LITTLE).map(([word, list]): Entry => ({ pattern: compile(list), hit: (text, at) => ({ type: "word", word, text, at }) })),
];

const FILLERS = compile(FILLER);

/** What's said in a stretch of (read) text, in the order it's said — and the words nothing is known about. */
export function look(text: string): { hits: Hit[]; unknown: string[] } {
  const hits: Hit[] = [];
  let left = text;
  for (const { pattern, hit } of ENTRIES) {
    pattern.lastIndex = 0;
    left = left.replace(pattern, (found, ...rest) => {
      const at = rest.find((r) => typeof r === "number") as number;
      hits.push(hit(found, at));
      return " ".repeat(found.length);
    });
  }
  const unknown = left
    .replace(FILLERS, " ")
    .replace(/[^a-z\u0600-\u06FF ]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1);
  return { hits: hits.sort((a, b) => a.at - b.at), unknown };
}

/** Every plain word in the lists, for putting typos right. */
export const KNOWN_WORDS: ReadonlySet<string> = new Set(
  [...RECIPES.map((r) => r.words), ...WORDS.map(([, l]) => l), ...COMPLAINTS.map(([, , l]) => l), ...WISHES.map(([, , l]) => l), ...NOUNS.map(([, l]) => l), ...PARTS.map(([, l]) => l), ...PLACES.map(([, l]) => l), FILLER]
    .join("|")
    .split(/[|()~]+/)
    .flatMap((phrase) => phrase.trim().split(/\s+/))
    .filter((w) => w && !w.includes("?"))
    .map((w) => w.replace(/\*$/, ""))
    .map((w) => (PERSIAN.test(w) ? readText(w).text : w))
);
