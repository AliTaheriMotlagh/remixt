// How many people the running app holds: simulated listeners that behave
// like the real pages, in steps, with the answer time and errors at each.
//
//   node scripts/load-test.mjs live   [steps]   Live: one host + N listeners polling the feed every 1.5 s
//                                               (a heartbeat every 4th poll), some chatting
//   node scripts/load-test.mjs radio  [steps]   the radio: N listeners on screen, polling every 5 s — slower in a
//                                               big crowd, as the page does (heartbeat every 20 s)
//   node scripts/load-test.mjs pages  [steps]   N visitors opening pages back to back
//
// steps: comma-separated counts, e.g. 50,100,200,400. Each step runs STEP_S seconds (default 30).
// BASE_URL picks the server (default http://localhost:3300). Live needs HOST_COOKIE="remix_session=…"
// (a signed-in host); STREAM= reuses a session instead of starting one. RADIO= the station's slug.
//
// Run it against a copy of the app on your own machine (see PLAN.md), never against remixt.app:
// it is built to find the point where the server stops keeping up.

import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { pollEvery } from "../src/lib/radioPace.ts";

const base = process.env.BASE_URL ?? "http://localhost:3300";
const what = process.argv[2] ?? "live";
const steps = (process.argv[3] ?? "25,50,100,200,400").split(",").map(Number);
const stepMs = Number(process.env.STEP_S ?? 30) * 1000;
const TIMEOUT_MS = 10_000;

/** One request, timed: [ms, ok]. */
async function hit(path, init = {}) {
  const t = performance.now();
  try {
    const res = await fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = await res.text();
    return { ms: performance.now() - t, ok: res.ok, status: res.status, body };
  } catch (e) {
    return { ms: performance.now() - t, ok: false, status: e?.name === "TimeoutError" ? "timeout" : "error", body: "" };
  }
}

function pct(sorted, p) {
  return sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]) : 0;
}

/** Runs `users` loops of `one(i, stop)` for the step's length; prints what it saw. */
async function step(label, users, one) {
  const times = [];
  const failures = new Map();
  let stop = false;
  const record = (r) => {
    times.push(r.ms);
    if (!r.ok) failures.set(r.status, (failures.get(r.status) ?? 0) + 1);
  };
  const started = performance.now();
  const loops = Array.from({ length: users }, async (_, i) => {
    // Not all at once: people arrive over the first few seconds.
    await sleep(Math.random() * 3000);
    while (!stop) await one(i, record, () => stop);
  });
  await sleep(stepMs);
  stop = true;
  await Promise.all(loops);
  const secs = (performance.now() - started) / 1000;
  const sorted = times.sort((a, b) => a - b);
  const failed = [...failures.values()].reduce((a, b) => a + b, 0);
  const line = {
    step: label,
    users,
    reqPerSec: Math.round((times.length / secs) * 10) / 10,
    p50: pct(sorted, 50),
    p95: pct(sorted, 95),
    p99: pct(sorted, 99),
    failedPct: times.length ? Math.round((failed / times.length) * 1000) / 10 : 0,
    failures: Object.fromEntries(failures),
  };
  console.log(JSON.stringify(line));
  return line;
}

/** Waits `ms` unless the step ends first. */
async function wait(ms, stopped) {
  const until = Date.now() + ms;
  while (!stopped() && Date.now() < until) await sleep(Math.min(250, until - Date.now()));
}

async function live() {
  const cookie = process.env.HOST_COOKIE;
  if (!cookie) throw new Error("Set HOST_COOKIE=remix_session=… (a signed-in host)");
  let id = process.env.STREAM;
  if (!id) {
    const made = await hit("/api/live", { method: "POST", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify({ mode: "studio", title: "Load test", chatMode: "open" }) });
    id = JSON.parse(made.body || "{}").id;
    if (!id) throw new Error(`Couldn't start a session: ${made.status} ${made.body}`);
  }
  console.log(JSON.stringify({ stream: id }));
  // The host: its own feed (1.2 s) and the stage state every 3 s, all through every step.
  let hostStop = false;
  const host = (async () => {
    let n = 0;
    while (!hostStop) {
      await hit(`/api/live/${id}/feed?sid=${"h".repeat(16)}&after=0&mv=-1&hb=0`, { headers: { cookie } });
      if (n++ % 3 === 0) {
        await hit(`/api/live/${id}/state`, {
          method: "PUT",
          headers: { "Content-Type": "application/json", cookie },
          body: JSON.stringify({ playing: true, position: n * 1.2, lanes: [{ muted: false, solo: false, volume: 1 }], selected: [] }),
        });
      }
      await sleep(1200);
    }
  })();
  for (const users of steps) {
    await step("live", users, async (i, record, stopped) => {
      const sid = randomUUID().replace(/-/g, "").slice(0, 24);
      let after = 0;
      let mv = -1;
      let polls = 0;
      let pollMs = 1500;
      while (!stopped()) {
        const hb = polls++ % 4 === 0 ? "1" : "0";
        const r = await hit(`/api/live/${id}/feed?sid=${sid}&after=${after}&mv=${mv}&hb=${hb}`);
        record(r);
        if (r.ok) {
          try {
            const feed = JSON.parse(r.body);
            for (const e of feed.events ?? []) after = Math.max(after, e.id);
            mv = feed.stream?.modVersion ?? mv;
            if (feed.pollMs > 0) pollMs = Math.max(1500, feed.pollMs);
          } catch {}
        }
        // One listener in 50 says something now and then.
        if (i % 50 === 0 && polls % 10 === 0) {
          record(await hit(`/api/live/${id}/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: `hi ${polls}`, name: `guest${i}`, sid }) }));
        }
        // As the page does: the server's pace (slower in a big crowd), and backing off when it fails.
        await wait(r.ok ? pollMs : 3000, stopped);
      }
    });
  }
  hostStop = true;
  await host;
}

async function radio() {
  const slug = process.env.RADIO ?? "remixt-radio";
  for (const users of steps) {
    await step("radio", users, async (_i, record, stopped) => {
      const sid = randomUUID().replace(/-/g, "").slice(0, 24);
      let last = 0;
      while (!stopped()) {
        const hb = Date.now() - last >= 20_000;
        if (hb) last = Date.now();
        const r = await hit(`/api/radio/${slug}?sid=${sid}${hb ? "&hb=1" : ""}`);
        record(r);
        let listeners = 0;
        try {
          listeners = JSON.parse(r.body).listeners ?? 0;
        } catch {}
        await wait(r.ok ? pollEvery({ hidden: false, playing: true, listeners }) : 5000, stopped);
      }
    });
  }
}

async function pages() {
  const paths = (process.env.PAGES ?? "/,/remixes,/live,/radio,/library,/top").split(",");
  for (const users of steps) {
    await step("pages", users, async (i, record, stopped) => {
      let n = i;
      while (!stopped()) record(await hit(paths[n++ % paths.length]));
    });
  }
}

const runs = { live, radio, pages };
if (!runs[what]) throw new Error(`Unknown test "${what}" — live, radio or pages`);
await runs[what]();
