import { bestKeyShift, keyFit, type MusicalKey } from "../musicKey";
import { parseStoredKey } from "../libraryAudio";
import { tempoFit } from "../matchFinder";
import type { LoadableStem } from "../studioStore";
import { percentOf, say, semitonesOf, type Say } from "./words";

export type SongPick = { stem: LoadableStem; why: Say };

/** The library's stems that suit a line best: the least stretching, and a key that shares its notes. */
export function suiting(stems: (LoadableStem & { track_key?: string | null })[], bpm: number | null, key: MusicalKey | null, skip: Set<string>, limit = 5): SongPick[] {
  return stems
    .filter((s) => !skip.has(s.id))
    .map((stem) => {
      const fit = bpm ? tempoFit(bpm, stem.track_bpm ?? 0) : null;
      const own = parseStoredKey(stem.track_key);
      const bend = fit ? Math.abs(Math.log(fit.stretch)) : bpm ? 0.2 : 0;
      const shift = key && own ? Math.abs(bestKeyShift(key, own).semitones) : null;
      const rub = shift === null ? 0.06 : shift * 0.03;
      const speed = !fit ? say("speed not known", "سرعت نامشخص") : bend < 0.015 ? say("same speed", "هم‌سرعت") : say(`${percentOf(bend).en} speed change`, `${percentOf(bend).fa} تغییر سرعت`);
      const keys = shift === null ? null : shift === 0 ? (keyFit(key!, own!) === "same" ? say("same key", "هم‌گام") : say("keys match", "گام هماهنگ")) : say(`${semitonesOf(shift).en} apart`, `${semitonesOf(shift).fa} فاصله`);
      return { stem, cost: bend + rub, bend, why: keys ? say(`${speed.en}, ${keys.en}`, `${speed.fa}، ${keys.fa}`) : speed };
    })
    .filter((s) => s.bend <= Math.log(1.25))
    .sort((a, b) => a.cost - b.cost)
    .slice(0, limit)
    .map(({ stem, why }) => ({ stem, why }));
}

/** What to call a remix: from its songs, and what was done to it. */
export function names(vocalTitle: string | null, beatTitle: string | null, styles: string[], seed = 0): string[] {
  const clean = (t: string) => t.replace(/\s*[([].*?[)\]]\s*/g, " ").replace(/\s+/g, " ").trim();
  const v = clean(vocalTitle ?? beatTitle ?? "My song") || "My song";
  const b = beatTitle && clean(beatTitle) !== v ? clean(beatTitle) : null;
  const style = styles.find((s) => STYLE_NAME[s]);
  const words = ["After Midnight", "Second Sun", "Neon Hearts", "Slow Fire", "Echo City", "Blue Hour", "Gravity", "Paper Moon", "Afterglow", "Velvet Noise"];
  const word = (n: number) => words[(seed * 3 + n) % words.length];
  return [...new Set([style ? `${v} (${STYLE_NAME[style]})` : `${v} (Remix)`, b ? `${v} × ${b}` : `${v} (${word(3)} Edit)`, `${v} — ${word(0)}`, word(1), `${v} (${word(2)} Mix)`])].map((n) => n.slice(0, 80));
}

const STYLE_NAME: Record<string, string> = {
  "full-club": "Club Remix", "full-festival": "Festival Mix", "full-hard": "Hard Bootleg", "full-lofi": "Lo-fi Version", "full-chill": "Chill Mix", "full-radio": "Radio Edit", "full-short": "Short Edit", "full-slowed": "Slowed + Reverb", "full-sped-up": "Sped Up", "vibe-dreamy": "Dream Version", "vibe-night": "Night Drive Mix", "vibe-80s": "80s Mix", "vibe-stadium": "Live Mix", "vibe-epic": "Epic Version", "vibe-sad": "Sad Version",
};
