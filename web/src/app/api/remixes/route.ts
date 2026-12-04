import { needsVerifiedEmail } from "@/lib/needsVerified";
import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { blockedMessage, blockedSongs } from "@/lib/monetize/adStore";
import { createSchema } from "@/lib/remixPayload";
import { getCurrentUser } from "@/lib/auth";
import sql from "@/lib/db";
import { notifyRemixCreated } from "@/lib/notifications";
import { ensureSchema } from "@/lib/schema";
import { normaliseTags } from "@/lib/tags";
import { askToPublish, songsOfStems } from "@/lib/publishConsent";
import { waitingFor, waitingMessage } from "@/lib/songPrivacy";
import { trackServer } from "@/lib/analyticsStore";

export async function GET(req: NextRequest) {
  const owner = req.nextUrl.searchParams.get("owner");

  if (owner === "me") {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
    const remixes = await sql`
      SELECT remixes.*, COUNT(remix_lanes.id)::int as lane_count
      FROM remixes
      LEFT JOIN remix_lanes ON remix_lanes.remix_id = remixes.id
      WHERE remixes.owner_id = ${user.id}
      GROUP BY remixes.id
      ORDER BY remixes.updated_at DESC
    `;
    return NextResponse.json({ remixes });
  }

  await ensureSchema();
  const tag = req.nextUrl.searchParams.get("tag");
  const remixes = await sql`
    SELECT remixes.*, users.artist_name, users.id as artist_id,
           COUNT(remix_lanes.id)::int as lane_count
    FROM remixes
    JOIN users ON users.id = remixes.owner_id
    LEFT JOIN remix_lanes ON remix_lanes.remix_id = remixes.id
    WHERE remixes.published = true ${tag ? sql`AND ${tag} = ANY(remixes.tags)` : sql``}
    GROUP BY remixes.id, users.artist_name, users.id
    ORDER BY remixes.created_at DESC
  `;
  return NextResponse.json({ remixes });
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 }
    );
  }
  const { title, published, lanes, project } = parsed.data;
  await ensureSchema();
  const tags = normaliseTags(parsed.data.tags);

  // Credits only point at a remix this person could actually see.
  const [parent] = parsed.data.parentId
    ? await sql<{ id: string }[]>`
        SELECT id FROM remixes WHERE id = ${parsed.data.parentId} AND (published OR owner_id = ${user.id})
      `
    : [];
  const [challenge] = parsed.data.challengeId
    ? await sql<{ id: string }[]>`
        SELECT id FROM challenges WHERE id = ${parsed.data.challengeId} AND starts_at <= now() AND ends_at > now()
      `
    : [];

  const stemIds = lanes.map((l) => l.stemId);
  const found = await sql<{ id: string }[]>`
    SELECT id FROM stems WHERE id IN ${sql(stemIds)}
  `;
  if (found.length !== new Set(stemIds).size) {
    return NextResponse.json({ error: "One or more stems no longer exist" }, { status: 400 });
  }

  // A song whose artist chose Block can't be in a public remix (lib/monetize/adStore.ts).
  const heard = lanes.filter((l) => !l.muted).map((l) => l.stemId);
  if (published) {
    const blocked = await blockedSongs(heard);
    if (blocked.length) return NextResponse.json({ error: blockedMessage(blocked), blocked }, { status: 409 });
  }
  // Someone else's private song in it: saved private, and its owner is asked (lib/publishConsent.ts).
  const waiting = published ? waitingFor(await songsOfStems(heard), user.id, new Map()) : [];
  // Not confirmed their email yet: kept as a draft, published once they have (from the remix's page).
  const unconfirmed = published ? await needsVerifiedEmail(user.id) : null;
  const publishNow = published && waiting.length === 0 && !unconfirmed;

  const remixId = randomUUID();
  await sql.begin(async (tx) => {
    await tx`
      INSERT INTO remixes (id, owner_id, title, published, project_json, tags, parent_id, challenge_id)
      VALUES (${remixId}, ${user.id}, ${title}, ${publishNow}, ${JSON.stringify(project)},
              ${tags}, ${parent?.id ?? null}, ${challenge?.id ?? null})
    `;

    for (const [index, lane] of lanes.entries()) {
      await tx`
        INSERT INTO remix_lanes
          (id, remix_id, stem_id, lane_order, volume, muted, offset_seconds,
           pitch_semitones, tempo_ratio, settings_json)
        VALUES
          (${randomUUID()}, ${remixId}, ${lane.stemId}, ${index}, ${lane.volume},
           ${lane.muted}, ${lane.offsetSeconds}, ${lane.pitchSemitones}, ${lane.tempoRatio},
           ${JSON.stringify(lane.settings ?? {})})
      `;
    }
  });

  if (waiting.length) {
    await askToPublish(remixId, user.id, waiting);
    return NextResponse.json({ id: remixId, published: false, waitingFor: waiting, message: waitingMessage(waiting.map((w) => ({ ...w, status: "asked" as const }))) });
  }
  if (publishNow) {
    trackServer("publish", user.id, { what: "remix" });
    await notifyRemixCreated(remixId, user.id).catch(() => {});
  }
  if (unconfirmed) {
    return NextResponse.json({ id: remixId, published: false, verifyEmail: true, message: "Saved as a draft — confirm your email (we sent you a link), then publish it from its page" });
  }
  return NextResponse.json({ id: remixId, published: publishNow });
}
