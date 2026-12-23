// Which country a visitor is in, as far as it can be told: what the host's
// edge says (Vercel, or Cloudflare in front), else — on a server with nothing
// in front of it — whether the address is one registered in Iran. Only the
// country is ever used; the address isn't kept.

import { IRAN_IPV4 } from "./iranRanges";

/** Range starts and ends (in blocks of 256 addresses), in order. Unpacked on first use. */
let ranges: { starts: Uint32Array; ends: Uint32Array } | null = null;

function unpack() {
  const parts = IRAN_IPV4.split(" ");
  const starts = new Uint32Array(parts.length);
  const ends = new Uint32Array(parts.length);
  let at = 0;
  parts.forEach((part, i) => {
    const [gap, length] = part.split(".");
    starts[i] = at + parseInt(gap, 36);
    ends[i] = at = starts[i] + parseInt(length, 36);
  });
  return { starts, ends };
}

/** Whether `ip` (IPv4, or IPv4 written as IPv6) is registered in Iran. */
export function isIranian(ip: string | null | undefined): boolean {
  const match = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/i.exec(ip?.trim() ?? "");
  if (!match) return false;
  const [a, b, c, d] = match.slice(1).map(Number);
  if (a > 255 || b > 255 || c > 255 || d > 255) return false;
  const block = a * 65536 + b * 256 + c;
  ranges ??= unpack();
  // The last range starting at or before the address.
  let low = 0;
  let high = ranges.starts.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (ranges.starts[mid] <= block) low = mid + 1;
    else high = mid - 1;
  }
  return high >= 0 && block < ranges.ends[high];
}

/** The visitor's country as two capital letters ("IR"), or "" when it isn't known. */
export function countryOf(headers: Pick<Headers, "get">): string {
  const told = (headers.get("x-vercel-ip-country") ?? headers.get("cf-ipcountry") ?? "").slice(0, 2).toUpperCase();
  if (/^[A-Z]{2}$/.test(told)) return told;
  const ip = headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0];
  return isIranian(ip) ? "IR" : "";
}
