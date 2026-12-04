import { NextRequest, NextResponse } from "next/server";
import { blockedMessage, blockedSongs, blockedSongsInRemix } from "@/lib/monetize/adStore";
import { randomUUID } from "crypto";
import { replaceSchema } from "@/lib/remixPayload";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { needsVerifiedEmail } from "@/lib/needsVerified";
import sql from "@/lib/db";
import { notifyRemixCreated } from "@/lib/notifications";
import { ensureSchema } from "@/lib/schema";
import { normaliseTags } from "@/lib/tags";
import { askToPublish, stillWaiting, wasAsked } from "@/lib/publishConsent";
import { waitingMessage } from "@/lib/songPrivacy";
import { trackServer } from "@/lib/analyticsStore";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const user = await getCurrentUser();
  // A private remix is only its owner's to open (or anyone's, once published) —
  // and the owner of a private song in it who was asked to agree to publishing it (to listen first).
  // An admin may open any remix (moderation, and playing it to check it).
  const asked = isAdmin(user) || (await wasAsked(id, user?.id ?? null).catch(() => false));
  const remixRows = await sql`
    SELECT remixes.*, users.artist_name, users.id as artist_id
    FROM remixes JOIN users ON users.id = remixes.owner_id
    WHERE remixes.id = ${id} AND (remixes.published OR remixes.owner_id = ${user?.id ?? ""} OR ${asked})
  `;
  const remix = remixRows[0];
  if (!remix) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const lanes = await sql`
    SELECT remix_lanes.*, stems.kind, stems.file_url, stems.peaks_json,
           tracks.title as track_title, tracks.duration as track_duration,
           tracks.bpm as track_bpm, users.artist_name as stem_artist_name
    FROM remix_lanes
    JOIN stems ON stems.id = remix_lanes.stem_id
    JOIN tracks ON tracks.id = stems.track_id
    JOIN users ON users.id = tracks.owner_id
    WHERE remix_lanes.remix_id = ${id}
    ORDER BY remix_lanes.lane_order ASC
  `;

  return NextResponse.json({ remix, lanes });
}

const patchSchema = z.object({
  title: z.string().min(1).max(100).optional(),
  published: z.boolean().optional(),
  /** Ask an owner who said no once more. */
  askAgain: z.boolean().optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

  await ensureSchema();
  const rows = await sql<{ owner_id: string; published: boolean }[]>`
    SELECT owner_id, published FROM remixes WHERE id = ${id}
  `;
  const remix = rows[0];
  if (!remix) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (remix.owner_id !== user.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }

  const { title, published, askAgain } = parsed.data;
  if (published && !remix.published) {
    const unconfirmed = await needsVerifiedEmail(user.id);
    if (unconfirmed) return unconfirmed;
    const blocked = await blockedSongsInRemix(id);
    if (blocked.length) return NextResponse.json({ error: blockedMessage(blocked), blocked }, { status: 409 });
    // Someone else's private song in it: its owner agrees first (lib/publishConsent.ts).
    const waiting = await stillWaiting(id, user.id);
    if (waiting.length) {
      if (waiting.some((w) => w.status === "declined") && !askAgain) {
        return NextResponse.json({ error: waitingMessage(waiting), waitingFor: waiting }, { status: 409 });
      }
      await askToPublish(id, user.id, waiting, { again: !!askAgain });
      if (title || parsed.data.tags) {
        await sql`UPDATE remixes SET title = COALESCE(${title ?? null}, title), tags = COALESCE(${parsed.data.tags ? normaliseTags(parsed.data.tags) : null}, tags) WHERE id = ${id}`;
      }
      return NextResponse.json({ ok: true, published: false, waitingFor: waiting, message: waitingMessage(waiting.map((w) => ({ ...w, status: "asked" as const }))) });
    }
  }
  const tags = parsed.data.tags ? normaliseTags(parsed.data.tags) : null;
  await sql`
    UPDATE remixes SET
      title = COALESCE(${title ?? null}, title),
      published = COALESCE(${published ?? null}, published),
      tags = COALESCE(${tags}, tags),
      updated_at = now()
    WHERE id = ${id}
  `;
  if (published && !remix.published) {
    await sql`UPDATE remixes SET publish_requested = false WHERE id = ${id}`.catch(() => {});
    trackServer("publish", user.id, { what: "remix" });
    await notifyRemixCreated(id, user.id).catch(() => {});
  }

  return NextResponse.json({ ok: true, published: published ?? remix.published });
}

/**
 * Saving over a remix from the Studio — its owner only: its title, tags,
 * whether it's public, its lanes and its mix settings, all replaced at once.
 * Its page, link, likes, plays and comments stay. Publishing it goes through
 * the same checks as a new remix: songs whose artist blocks public remixes,
 * private songs whose owners haven't agreed, an email not confirmed yet.
 */
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

  await ensureSchema();
  const [remix] = await sql<{ owner_id: string; published: boolean }[]>`
    SELECT owner_id, published FROM remixes WHERE id = ${id}
  `;
  if (!remix) return NextResponse.json({ error: "This remix is gone — save it as a new one" }, { status: 404 });
  if (remix.owner_id !== user.id) return NextResponse.json({ error: "Only its maker can change this remix — save it as a new one" }, { status: 403 });

  const parsed = replaceSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }
  const { title, published, lanes, project } = parsed.data;
  const tags = normaliseTags(parsed.data.tags);

  const stemIds = lanes.map((l) => l.stemId);
  const found = await sql<{ id: string }[]>`SELECT id FROM stems WHERE id IN ${sql(stemIds)}`;
  if (found.length !== new Set(stemIds).size) {
    return NextResponse.json({ error: "One or more stems no longer exist" }, { status: 400 });
  }

  const heard = lanes.filter((l) => !l.muted).map((l) => l.stemId);
  if (published) {
    const blocked = await blockedSongs(heard);
    if (blocked.length) return NextResponse.json({ error: blockedMessage(blocked), blocked }, { status: 409 });
  }
  // Someone else's private song newly in it: kept private, and its owner asked (lib/publishConsent.ts).
  const waiting = published ? await stillWaiting(id, user.id, heard) : [];
  const unconfirmed = published && !remix.published ? await needsVerifiedEmail(user.id) : null;
  const publishNow = published && waiting.length === 0 && !unconfirmed;

  await sql.begin(async (tx) => {
    await tx`
      UPDATE remixes SET title = ${title}, published = ${publishNow}, project_json = ${JSON.stringify(project)},
             tags = ${tags}, updated_at = now()
      WHERE id = ${id}
    `;
    await tx`DELETE FROM remix_lanes WHERE remix_id = ${id}`;
    for (const [index, lane] of lanes.entries()) {
      await tx`
        INSERT INTO remix_lanes
          (id, remix_id, stem_id, lane_order, volume, muted, offset_seconds,
           pitch_semitones, tempo_ratio, settings_json)
        VALUES
          (${randomUUID()}, ${id}, ${lane.stemId}, ${index}, ${lane.volume},
           ${lane.muted}, ${lane.offsetSeconds}, ${lane.pitchSemitones}, ${lane.tempoRatio},
           ${JSON.stringify(lane.settings ?? {})})
      `;
    }
  });

  if (waiting.length) {
    const declined = waiting.some((w) => w.status === "declined");
    if (!declined) await askToPublish(id, user.id, waiting);
    return NextResponse.json({ id, published: false, waitingFor: waiting, message: waitingMessage(declined ? waiting : waiting.map((w) => ({ ...w, status: "asked" as const }))) });
  }
  if (publishNow && !remix.published) {
    await sql`UPDATE remixes SET publish_requested = false WHERE id = ${id}`.catch(() => {});
    trackServer("publish", user.id, { what: "remix" });
    await notifyRemixCreated(id, user.id).catch(() => {});
  }
  if (unconfirmed) {
    return NextResponse.json({ id, published: false, verifyEmail: true, message: "Saved as a draft — confirm your email (we sent you a link), then publish it from its page" });
  }
  return NextResponse.json({ id, published: publishNow });
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

  const rows = await sql<{ owner_id: string }[]>`
    SELECT owner_id FROM remixes WHERE id = ${id}
  `;
  const remix = rows[0];
  if (!remix) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (remix.owner_id !== user.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  await sql`DELETE FROM remixes WHERE id = ${id}`;
  return NextResponse.json({ ok: true });
}
