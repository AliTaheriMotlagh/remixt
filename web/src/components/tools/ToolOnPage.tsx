"use client";

import dynamic from "next/dynamic";
import type { ToolLocale } from "@/lib/tools";

// The working tool at the top of a tool page, one of three. All three were in
// every tool page's code (one route), so the vocal remover's visitors also
// downloaded the key changer's time-stretcher and MP3 encoder. Each is now
// its own piece, fetched only by the page that shows it. Still rendered on the
// server, so the page looks the same before its code arrives.
const ToolWorkbench = dynamic(() => import("./ToolWorkbench"));
const KeyBpmFinder = dynamic(() => import("./KeyBpmFinder"));
const KeyTempoChanger = dynamic(() => import("./KeyTempoChanger"));

export default function ToolOnPage({ kind, slug, locale }: { kind: "key-bpm" | "key-tempo" | "workbench"; slug: string; locale: ToolLocale }) {
  if (kind === "key-bpm") return <KeyBpmFinder locale={locale} />;
  if (kind === "key-tempo") return <KeyTempoChanger locale={locale} />;
  return <ToolWorkbench slug={slug} locale={locale} />;
}
