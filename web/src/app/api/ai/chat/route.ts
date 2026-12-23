import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { getCurrentUser } from "@/lib/auth";
import { DEFAULT_AI_MODEL, isAiModel, isModelFor, isProvider, looksLikeKey, savedAiKey, type AiModel, type AiProvider } from "@/lib/aiKeys";
import { returnSharedTurn, sharedAi, takeSharedTurn } from "@/lib/aiShared";
import { COPRODUCER_SYSTEM, COPRODUCER_TOOLS } from "@/lib/coproducer";
import { OpenRouterError, openRouterTurn } from "@/lib/openrouter";
import { secret } from "@/lib/billing/secrets";
import { aiAllowance, mayUse, spendAiTokens } from "@/lib/billing/store";
import { getSettings } from "@/lib/settings/server";

// One turn of the AI co-producer: the conversation so far goes to the model
// with the Studio's tools, on the person's own key — Claude through
// Anthropic, or any tool-using model through OpenRouter (translated, see
// lib/openrouter.ts) — and the reply comes back in the Messages API's
// shape: text, and the tool calls the Studio then carries out in the
// browser (see components/studio/CoProducer.tsx), which sends the results
// back here for the next turn.
//
// The key is the one saved on their account for that provider, or — for
// someone who keeps it in their browser only — sent with this request
// (x-ai-key) and used for this call alone. It's never logged or stored here.
// Someone signed in with no key of their own can use the site's shared key,
// when the site offers one (lib/aiShared.ts), up to a number of questions a day.

export const maxDuration = 300;

/** Bigger than any real conversation; stops someone using this as a free relay for huge payloads. */
const MAX_BODY = 3_000_000;

/** A provider that turns the request away (403) usually does so for where the server is, not for the key. */
const blocked = (who: string) => `${who} doesn't answer from where this site is hosted, or your key isn't allowed to use this model. The built-in assistant still works: disconnect the key to use it.`;

export async function POST(req: NextRequest) {
  const text = await req.text().catch(() => "");
  if (!text || text.length > MAX_BODY) return NextResponse.json({ error: "The conversation is too long — start a new one" }, { status: 413 });
  let body: { messages?: unknown; model?: unknown; provider?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const messages = body.messages;
  if (
    !Array.isArray(messages) ||
    messages.length === 0 ||
    messages.length > 600 ||
    !messages.every((m) => m && (m.role === "user" || m.role === "assistant") && (typeof m.content === "string" || Array.isArray(m.content)))
  ) {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const provider: AiProvider = isProvider(body.provider) ? body.provider : "anthropic";

  const fromBrowser = (req.headers.get("x-ai-key") ?? req.headers.get("x-anthropic-key"))?.trim();
  const user = fromBrowser ? null : await getCurrentUser();
  const saved = user ? await savedAiKey(user.id, provider) : null;
  const own = fromBrowser && looksLikeKey(provider, fromBrowser) ? fromBrowser : saved?.apiKey;
  const who = provider === "anthropic" ? "Anthropic" : "OpenRouter";

  // No key of their own, signed in, and the site has its OpenRouter key: the
  // site's AI, on the model the owner picked, counted in tokens a day by plan.
  const siteKey = !own && user ? await secret("OPENROUTER_API_KEY") : null;
  if (siteKey && user) {
    const gate = await mayUse(user, "ai");
    if (!gate.ok) return NextResponse.json({ ...gate, needsKey: true }, { status: 402 });
    const before = await aiAllowance(user.id);
    if (before.left <= 0) {
      return NextResponse.json(
        {
          error: before.limit
            ? `That's today's ${before.limit.toLocaleString("en-US")} AI tokens — they come back tomorrow. Plus gives more, or add your own key.`
            : "The site's AI is part of Remixt Plus — or add your own key",
          quota: true,
          tokens: before,
        },
        { status: 429 }
      );
    }
    const { ai } = await getSettings();
    try {
      const reply = await openRouterTurn(siteKey, ai.model, COPRODUCER_SYSTEM, COPRODUCER_TOOLS, messages as Anthropic.Beta.BetaMessageParam[]);
      const usage = reply.usage as { total_tokens?: number; prompt_tokens?: number; completion_tokens?: number } | null;
      const spent = usage?.total_tokens ?? (usage?.prompt_tokens ?? 0) + (usage?.completion_tokens ?? 0);
      await spendAiTokens(user.id, spent);
      return NextResponse.json({ ...reply, tokens: { used: before.used + spent, limit: before.limit, left: Math.max(0, before.left - spent) } });
    } catch (error) {
      console.error("site AI failed", error);
      const status = error instanceof OpenRouterError ? error.status : 502;
      if (status === 402) return NextResponse.json({ error: "The site's AI is out of credit right now — add your own key to keep going" }, { status: 503 });
      if (status === 429) return NextResponse.json({ error: "The AI is busy — wait a moment and try again" }, { status: 429 });
      return NextResponse.json({ error: "The AI had a problem — try again" }, { status: 502 });
    }
  }
  // No key of their own: the site's shared one, for someone signed in, while today's questions last.
  const shared = !own && provider === "anthropic" && user ? sharedAi() : null;
  // A new question, rather than the next round of one (tool results going back).
  const last = messages[messages.length - 1] as { role: string; content: unknown };
  const question = last.role === "user" && (typeof last.content === "string" || (Array.isArray(last.content) && last.content.some((b) => b?.type === "text")));
  if (shared && !(await takeSharedTurn(user!.id, shared, question))) {
    return NextResponse.json(
      { error: `That's today's ${shared.dailyQuestions} free questions — they come back tomorrow. Add your own key to keep going now.`, quota: true },
      { status: 429 }
    );
  }
  const apiKey = own ?? shared?.apiKey;
  if (!apiKey) {
    return NextResponse.json({ error: `Add your ${who} key to talk to the co-producer`, needsKey: true }, { status: 400 });
  }

  if (provider === "openrouter") {
    const model = isModelFor("openrouter", body.model) ? body.model : saved?.model;
    if (!model) return NextResponse.json({ error: "Pick an OpenRouter model" }, { status: 400 });
    try {
      return NextResponse.json(await openRouterTurn(apiKey, model, COPRODUCER_SYSTEM, COPRODUCER_TOOLS, messages as Anthropic.Beta.BetaMessageParam[]));
    } catch (error) {
      const status = error instanceof OpenRouterError ? error.status : 502;
      const detail = error instanceof Error ? error.message : "";
      if (status === 403) return NextResponse.json({ error: blocked("OpenRouter") }, { status: 503 });
      if (status === 401) return NextResponse.json({ error: "OpenRouter rejected your key — check it, or add a new one", needsKey: true }, { status: 401 });
      if (status === 402) return NextResponse.json({ error: "Your OpenRouter account is out of credits — add some at openrouter.ai/credits" }, { status: 402 });
      if (status === 429) return NextResponse.json({ error: "OpenRouter is rate-limiting this model — wait a moment, or pick another" }, { status: 429 });
      if (status === 400 || status === 404) return NextResponse.json({ error: `OpenRouter couldn't use that request${detail ? `: ${detail}` : ""} — try another model` }, { status: 400 });
      return NextResponse.json({ error: `OpenRouter had a problem${detail ? ` (${detail})` : ""} — try again` }, { status: 502 });
    }
  }

  // On the shared key, the site picks the model.
  const model: AiModel = shared ? shared.model : isAiModel(body.model) ? body.model : saved && isAiModel(saved.model) ? saved.model : DEFAULT_AI_MODEL;
  const fallback = model === "claude-haiku-5-5" ? {} : { betas: ["server-side-fallback-2026-07-01" as const], fallbacks: "default" as const };

  try {
    const client = new Anthropic({ apiKey, maxRetries: 2 });
    const response = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      system: COPRODUCER_SYSTEM,
      tools: COPRODUCER_TOOLS as unknown as Anthropic.Beta.BetaTool[],
      messages: messages as Anthropic.Beta.BetaMessageParam[],
      output_config: { effort: "medium" },
      // The system prompt, tools and history repeat every turn: cached.
      cache_control: { type: "ephemeral" },
      ...fallback,
    });
    return NextResponse.json({
      content: response.content,
      stop_reason: response.stop_reason,
      stop_details: response.stop_details ?? null,
      model: response.model,
      usage: response.usage,
    });
  } catch (error) {
    // A failure on Anthropic's side (or reaching it) doesn't cost the person a question.
    if (shared && !(error instanceof Anthropic.BadRequestError)) await returnSharedTurn(user!.id, question).catch(() => {});
    if (shared && (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError)) {
      return NextResponse.json({ error: "The site's free AI isn't working right now — add your own key to keep going" }, { status: 503 });
    }
    if (error instanceof Anthropic.PermissionDeniedError) return NextResponse.json({ error: blocked("Anthropic") }, { status: 503 });
    if (error instanceof Anthropic.AuthenticationError) {
      return NextResponse.json({ error: "Anthropic rejected your API key — check it, or add a new one", needsKey: true }, { status: 401 });
    }
    if (error instanceof Anthropic.RateLimitError) {
      return NextResponse.json({ error: "Your Anthropic account is being rate-limited — wait a moment and try again" }, { status: 429 });
    }
    if (error instanceof Anthropic.BadRequestError) {
      return NextResponse.json({ error: `Anthropic couldn't use that request: ${error.message}` }, { status: 400 });
    }
    if (error instanceof Anthropic.APIError) {
      return NextResponse.json({ error: `Anthropic had a problem (${error.status ?? "no response"}) — try again` }, { status: 502 });
    }
    return NextResponse.json({ error: "Couldn't reach Anthropic — try again" }, { status: 502 });
  }
}
