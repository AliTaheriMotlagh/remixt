import type { MusicalKey } from "../musicKey";
import { keyLabel } from "../musicKey";
import type { Lang } from "./language";

// How the assistant says things, in the language it was asked in: every
// sentence is written in both, side by side, and numbers, times and keys
// are put the way each language writes them.

/** One thing said in both languages. */
export type Say = { en: string; fa: string };

export const say = (en: string, fa: string): Say => ({ en, fa });
export const inLang = (s: Say, lang: Lang) => s[lang];

/** "12.5" with Persian digits and decimal mark. */
export function persianDigits(text: string) {
  return text.replace(/\d/g, (d) => String.fromCharCode(0x06f0 + Number(d))).replace(/(?<=[۰-۹])\.(?=[۰-۹])/g, "٫");
}

/** A number, at most `digits` places, no trailing zeros. */
export function num(x: number, digits = 0): Say {
  const en = String(Math.round(x * 10 ** digits) / 10 ** digits);
  return say(en, persianDigits(en));
}

/** "1:05" */
export function clockOf(seconds: number): Say {
  const s = Math.max(0, Math.round(seconds));
  const en = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  return say(en, persianDigits(en));
}

/** "1 beat", "2.5 beats" — Persian has no plural after a number. */
export function count(n: number, one: string, many: string, fa: string, digits = 0): Say {
  const { en, fa: number } = num(n, digits);
  return say(`${en} ${en === "1" ? one : many}`, `${number} ${fa}`);
}

/** "a, b and c" */
export function listOf(items: Say[]): Say {
  const join = (all: string[], comma: string, and: string) => (all.length < 2 ? (all[0] ?? "") : `${all.slice(0, -1).join(comma)}${and}${all.at(-1)}`);
  return say(join(items.map((i) => i.en), ", ", " and "), join(items.map((i) => i.fa), "، ", " و "));
}

const NOTES_FA = ["دو", "دو دیز", "ر", "می بمل", "می", "فا", "فا دیز", "سل", "لا بمل", "لا", "سی بمل", "سی"];

/** "A minor", «لا مینور» */
export function keyOf(key: MusicalKey): Say {
  return say(keyLabel(key), `${NOTES_FA[key.tonic]} ${key.mode === "major" ? "ماژور" : "مینور"}`);
}

const NTH_FA = ["اول", "دوم", "سوم", "چهارم", "پنجم", "ششم", "هفتم", "هشتم"];

/** "the 2nd chorus", «کورس دوم»; -1 is the last. */
export function nthOf(name: Say, nth: number): Say {
  if (nth < 0) return say(`the last ${name.en}`, `${name.fa} آخر`);
  const en = nth === 1 ? "first" : nth === 2 ? "second" : nth === 3 ? "third" : `${nth}th`;
  return say(`the ${en} ${name.en}`, `${name.fa} ${NTH_FA[nth - 1] ?? persianDigits(String(nth))}`);
}

/** "3 dB", «۳ دسی‌بل» */
export const dbOf = (db: number): Say => {
  const { en, fa } = num(Math.abs(db), 1);
  return say(`${en} dB`, `${fa} دسی‌بل`);
};

/** "34%", «۳۴٪» — `share` is 0..1. */
export const percentOf = (share: number): Say => {
  const { en, fa } = num(share * 100);
  return say(`${en}%`, `${fa}٪`);
};

export const semitonesOf = (n: number): Say => count(Math.abs(n), "semitone", "semitones", "نیم‌پرده");

export const bpmOf = (bpm: number): Say => {
  const { en, fa } = num(bpm);
  return say(`${en} BPM`, `${fa} BPM`);
};
