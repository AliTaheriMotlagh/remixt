// Writes src/lib/iranRanges.ts: the IPv4 addresses registered in Iran, from
// RIPE NCC's public register, packed small. The app uses it to tell visitors
// in Iran from the rest when nothing in front of it (Cloudflare, Vercel) says
// (lib/country.ts). The register changes slowly: run it again once or twice a year.
//
//   node scripts/iran-ranges.mjs [a file already downloaded]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = "https://ftp.ripe.net/pub/stats/ripencc/delegated-ripencc-latest";
const text = process.argv[2] ? fs.readFileSync(process.argv[2], "utf8") : await (await fetch(SOURCE, { signal: AbortSignal.timeout(180_000) })).text();

const ranges = text
  .split("\n")
  .map((line) => line.split("|"))
  .filter((f) => f[1] === "IR" && f[2] === "ipv4" && (f[6] === "allocated" || f[6] === "assigned"))
  .map((f) => ({ start: f[3].split(".").reduce((n, part) => n * 256 + Number(part), 0), size: Number(f[4]) }))
  .sort((a, b) => a.start - b.start);
if (ranges.length < 500) throw new Error(`Only ${ranges.length} ranges found: that isn't the whole register`);
const odd = ranges.filter((r) => r.start % 256 || r.size % 256);
if (odd.length) throw new Error(`${odd.length} ranges aren't whole /24s: the packing below needs changing`);

/** Neighbouring ranges joined, in blocks of 256 addresses. */
const joined = [];
for (const r of ranges) {
  const start = r.start / 256;
  const end = start + r.size / 256;
  const last = joined[joined.length - 1];
  if (last && start <= last.end) last.end = Math.max(last.end, end);
  else joined.push({ start, end });
}
let at = 0;
const packed = joined
  .map(({ start, end }) => {
    const part = `${(start - at).toString(36)}.${(end - start).toString(36)}`;
    at = end;
    return part;
  })
  .join(" ");
const date = text.split("\n", 1)[0].split("|")[5];
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "lib", "iranRanges.ts");
fs.writeFileSync(
  out,
  `// Made by scripts/iran-ranges.mjs from RIPE NCC's register (${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}). Don't edit by hand.
// ${joined.length} ranges, each "gap.length" in blocks of 256 addresses, base 36: the gap
// since the last range ended, then how long this one is.
export const IRAN_IPV4 =
  "${packed}";
`
);
console.log(`${ranges.length} entries → ${joined.length} ranges, ${packed.length} characters`);
