"use client";

// Notices when something goes wrong for the person using the site, and tells
// the owner (Admin → Feedback & problems), with no action from them:
// script errors, promises nobody caught, rage clicks (the same spot clicked
// again and again: something didn't answer), a link tapped and the page not
// there after 8 s, the server failing a request, a page slow to show.
// Batched and sent by beacon; never more than a few a minute.

import { groupPath, isNoise, isRage, problemKey, repeatsOnPurpose, type ProblemReport } from "@/lib/feedback";
import { isPageNavigation } from "@/lib/client/navigation";
import { visitorId } from "@/lib/client/presence";

const queue: ProblemReport[] = [];
/** The last few, for the Feedback box to attach. */
const recent: ProblemReport[] = [];
/** Each kind of problem once per page load. */
const sent = new Set<string>();
let installed = false;
let timer: ReturnType<typeof setTimeout> | null = null;

/** Paths whose own failures aren't worth reporting (the reports themselves, beacons). */
const QUIET_API = /^\/api\/(problems|analytics|presence|feedback|ads\/view|version|listens)/;

export function recentProblems(): ProblemReport[] {
  return recent.slice();
}

/**
 * The page is being machine-translated (Chrome/Google Translate marks <html> and wraps the text in
 * <font>; Microsoft's translator tags what it changed). Many Persian visitors read the site that way.
 */
function pageTranslated(): boolean {
  try {
    return /\btranslated-(ltr|rtl)\b/.test(document.documentElement.className) || !!document.querySelector('font[style*="vertical-align"], [_msttexthash]');
  } catch {
    return false;
  }
}

/** React finding the page's HTML not as the server sent it, on hydration: it renders that part again itself. */
const HYDRATION = /Minified React error #(418|423|425)\b|Hydration failed|hydrat(ed|ing) .*didn't match/i;

export function reportProblem(p: ProblemReport) {
  if (isNoise(p)) return;
  if (p.kind === "error" && pageTranslated()) {
    // The translator changed the page before React woke up: nothing broke (React redraws it), and it isn't ours to fix.
    if (HYDRATION.test(`${p.message} ${p.detail ?? ""}`)) return;
    p = { ...p, detail: `${p.detail ?? ""}\n(page machine-translated)`.trim() };
  }
  const key = problemKey(p);
  if (sent.has(key) || sent.size > 40) return;
  sent.add(key);
  queue.push(p);
  recent.push(p);
  if (recent.length > 10) recent.shift();
  timer ??= setTimeout(flush, 5_000);
}

function flush() {
  timer = null;
  if (!queue.length) return;
  const body = JSON.stringify({ v: visitorId(), p: queue.splice(0, 10) });
  try {
    if (!navigator.sendBeacon?.("/api/problems", new Blob([body], { type: "application/json" }))) {
      void realFetch?.("/api/problems", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
    }
  } catch {
    // Reporting a problem must never become one.
  }
}

function stackOf(err: unknown): string | undefined {
  const s = err instanceof Error ? err.stack : undefined;
  return s?.split("\n").slice(0, 6).join("\n");
}

function labelOf(el: Element | null): string {
  if (!el) return "the page";
  const target = el.closest("button, a, [role=button], input, select, label, summary") ?? el;
  const text = (target.getAttribute("aria-label") || (target as HTMLElement).innerText || target.getAttribute("title") || "").trim().replace(/\s+/g, " ");
  const tag = target.tagName.toLowerCase();
  return `${tag}${text ? ` “${text.slice(0, 40)}”` : ""}`;
}

/** A click on something that's clicked again and again by design (see repeatsOnPurpose). */
function onPurpose(el: Element | null): boolean {
  if (!el?.closest) return false;
  // Marked by design (zoom, steppers, a timeline ruler), or drawn on a canvas (waveforms, meters):
  // clicking there again and again seeks, edits or draws — it's how they're used.
  if (el.closest("[data-repeat], canvas")) return true;
  const label = el.closest("label");
  const control = (label ? (label.control ?? label.querySelector("input, select, textarea")) : el.closest("input, textarea, select")) as HTMLInputElement | null;
  if (!control) return false;
  return repeatsOnPurpose({ tag: control.tagName, type: control.getAttribute("type") });
}

let realFetch: typeof fetch | null = null;

/** The page is going away (a link followed as a full page load, a reload, the tab closed). */
let leaving = false;

/** The visitor's connection, as the browser guesses it, for a report's detail. */
function connection(): string {
  const c = (navigator as Navigator & { connection?: { effectiveType?: string; rtt?: number; downlink?: number; saveData?: boolean } }).connection;
  if (!c) return "";
  return ` net=${c.effectiveType ?? "?"} rtt=${c.rtt ?? "?"}ms down=${c.downlink ?? "?"}Mb${c.saveData ? " save-data" : ""}`;
}

/** Starts watching (once per page load). */
export function watchProblems() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  addEventListener("beforeunload", () => {
    leaving = true;
    // "Leave this page?" answered with Stay (a split running): still here, so its requests count again.
    setTimeout(() => document.visibilityState === "visible" && (leaving = false), 15_000);
  });
  addEventListener("pagehide", () => (leaving = true));
  // Back from the back/forward cache: the page is here again.
  addEventListener("pageshow", (e) => (e as PageTransitionEvent).persisted && (leaving = false));

  window.addEventListener("error", (e) => {
    // A resource that failed to load (an <img>) comes here too, without a message: not a script error.
    if (!e.message) return;
    reportProblem({ kind: "error", message: e.message, path: location.pathname, detail: stackOf(e.error) ?? `${e.filename}:${e.lineno}:${e.colno}` });
  });
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason;
    const message = r instanceof Error ? `${r.name}: ${r.message}` : typeof r === "string" ? r : "A promise failed";
    reportProblem({ kind: "error", message, path: location.pathname, detail: stackOf(r) });
  });

  // Rage clicks.
  let clicks: { t: number; x: number; y: number }[] = [];
  document.addEventListener(
    "click",
    (e) => {
      const now = performance.now();
      clicks = [...clicks.filter((c) => now - c.t < 1_000), { t: now, x: e.clientX, y: e.clientY }];
      // A triple-click on text selects the paragraph: wanted, not a sign something didn't answer.
      const selecting = !!window.getSelection?.()?.toString().trim();
      if (isRage(clicks) && !selecting && !onPurpose(e.target as Element | null)) {
        clicks = [];
        reportProblem({ kind: "rage", message: labelOf(e.target as Element), path: location.pathname });
      }
      // A link to another page: is it there in 8 s?
      const anchor = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      const going = isPageNavigation(
        { href: anchor.href, target: anchor.target, hasDownload: anchor.hasAttribute("download") },
        { button: e.button, meta: e.metaKey, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey },
        location
      );
      if (!going) return;
      const from = location.pathname;
      const to = new URL(anchor.href).pathname;
      setTimeout(() => {
        // A link whose own handler kept the page (opened a panel, a menu) was never going anywhere.
        if (e.defaultPrevented) return;
        if (location.pathname === from && document.visibilityState === "visible" && navigator.onLine) {
          reportProblem({ kind: "stuck", message: `to ${groupPath(to)}`, path: from, detail: `${labelOf(anchor)}${leaving ? " (full page load, still waiting for the server)" : ""}${connection()}` });
        }
      }, 8_000);
    },
    true
  );

  // The server failing a request (5xx), or not answering while the device is online.
  realFetch = window.fetch.bind(window);
  const original = realFetch;
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    let path = "";
    let method = init?.method ?? "GET";
    try {
      const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url, location.href);
      if (url.origin === location.origin && url.pathname.startsWith("/api/") && !QUIET_API.test(url.pathname)) path = url.pathname;
      if (input instanceof Request) method = init?.method ?? input.method;
    } catch {
      // Not a URL we can read: not ours to report.
    }
    const started = performance.now();
    const page = location.pathname;
    try {
      const res = await original(input, init);
      if (path && res.status >= 500) reportProblem({ kind: "api", message: `${method} ${groupPath(path)} → ${res.status}`, path: page, detail: `after ${Math.round(performance.now() - started)} ms${connection()}` });
      return res;
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === "AbortError";
      if (path && !aborted) {
        const took = Math.round(performance.now() - started);
        // A browser cancels a page's requests as it leaves it, and Safari says "Load failed" for each:
        // that's the visitor going somewhere, not the server failing. Looked at a moment later, once
        // the leaving (or the device going offline, or the tab hiding) has had time to show.
        setTimeout(() => {
          if (leaving || !navigator.onLine || document.visibilityState === "hidden") return;
          reportProblem({ kind: "api", message: `${method} ${groupPath(path)} → no answer`, path: page, detail: `failed after ${took} ms: ${String((err as Error)?.message ?? err).slice(0, 80)}${connection()}` });
        }, 1_500);
      }
      throw err;
    }
  };

  // A page slow to show its main content (largest contentful paint over 5 s, the "poor" line).
  // Only for the page the browser loaded (client-side moves have no LCP), counted the way Chrome's
  // Web Vitals count it: not when the tab was in the background before the page showed (a tab opened
  // behind another paints when it's looked at, minutes later), and from activation for a page the
  // browser prepared ahead of time (prerendered).
  try {
    const landed = location.pathname;
    let hiddenAt = document.visibilityState === "hidden" ? 0 : Infinity;
    // Hidden before this ran (the page loaded in a background tab and was looked at later): Chrome keeps a note.
    for (const e of performance.getEntriesByType?.("visibility-state") ?? []) if (e.name === "hidden") hiddenAt = Math.min(hiddenAt, e.startTime);
    document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && (hiddenAt = Math.min(hiddenAt, performance.now())), true);
    const nav = performance.getEntriesByType("navigation")[0] as (PerformanceNavigationTiming & { activationStart?: number }) | undefined;
    const activation = nav?.activationStart ?? 0;
    let lcp = 0;
    let what = "";
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { element?: Element | null; url?: string })[]) {
        if (entry.startTime >= hiddenAt) continue;
        const t = Math.max(0, entry.startTime - activation);
        if (t < lcp) continue;
        lcp = t;
        what = entry.element ? labelOf(entry.element) : entry.url ? `image ${entry.url.slice(0, 60)}` : "";
      }
    }).observe({ type: "largest-contentful-paint", buffered: true });
    let checked = false;
    const check = () => {
      if (checked) return;
      checked = true;
      if (lcp <= 5_000) return;
      const ttfb = nav ? Math.round(Math.max(0, nav.responseStart - activation)) : -1;
      const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime;
      reportProblem({
        kind: "slow",
        message: `shown after ${Math.round(lcp / 1000)} s`,
        path: landed,
        detail: `lcp=${Math.round(lcp)}ms first-byte=${ttfb}ms first-paint=${fcp ? Math.round(fcp - activation) : "?"}ms ${what}${connection()}`,
      });
    };
    addEventListener("pagehide", check, { once: true });
    document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && check());
  } catch {
    // No LCP in this browser (Safari before 26): nothing to measure.
  }

  addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());
}
