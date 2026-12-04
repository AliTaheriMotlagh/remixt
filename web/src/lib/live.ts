import { randomUUID } from "crypto";
import { pollMsFor } from "./livePace";
import sql from "./db";
import { ensureSchema } from "./schema";
import { ensureSocialSchema } from "./social";
import { ensureRemixStats } from "./models";
import { normaliseTags } from "./tags";
import { stateChanged, type Replay, type ReplayChat } from "./liveReplay";
import { cleanDjStage, type DjLiveStage } from "./liveDj";

// Live sessions: an artist goes live with one of their published remixes,
// performs it (play, pause, mute and solo stems, move the faders) and
// everyone watching hears the same performance in step while chatting and
// sending reactions. Guests can watch, react and chat too.
//
// There's no media server: the artist's *performance* is what's broadcast —
// the remix being played, the playhead and the state of each stem — and each
// listener's browser plays the same stems in sync (see
// lib/client/liveSync.ts). Chat, reactions and that state travel as small
// polled requests (the feed), so it runs on the same Postgres as the rest
// of the app, on any host, however many server instances there are.

export { CHAT_MAX, DESCRIPTION_MAX, LIVE_REACTIONS, TITLE_MAX, type LiveReaction } from "./liveShared";
import { CHAT_MAX, LIVE_REACTIONS } from "./liveShared";
/** The host's tab reports in at least this often; silent for twice as long and they've "stepped away". */
export const HOST_AWAY_SECONDS = 45;
/** A viewer's tab reports in at least this often. */
export const VIEWER_SECONDS = 10;
const VIEWER_ONLINE_SECONDS = 30;
/** A live session whose host has been gone this long is ended for them. */
const ABANDONED_MINUTES = 15;

export type LiveStatus = "scheduled" | "live" | "ended";
export type ChatMode = "open" | "followers" | "off";
/** "perform": playing a published remix. "studio": making one live in the Studio. "dj": DJing on the decks. */
export type LiveMode = "perform" | "studio" | "dj";

/** A studio session's mix is capped at this many bytes of JSON. */
export const MIX_MAX_BYTES = 768 * 1024;

/** What the host is doing on stage, as the listeners need it. Lanes are in the remix's lane order. */
export type LiveStageState = {
  playing: boolean;
  /** Seconds into the remix when the state was sent. */
  position: number;
  lanes: { muted: boolean; solo: boolean; volume: number }[];
  /** A line the host puts up ("Drop incoming…"). */
  note?: string;
  /** Studio sessions: the lanes the host has selected (shown highlighted to listeners). */
  selected?: string[];
  /** DJ sessions: both decks and the mixer (see lib/liveDj.ts). */
  dj?: DjLiveStage;
};

export const IDLE_STATE: LiveStageState = { playing: false, position: 0, lanes: [] };

export type LiveStream = {
  id: string;
  mode: LiveMode;
  host_id: string;
  host_name: string;
  host_color: string;
  title: string;
  description: string;
  tags: string[];
  status: LiveStatus;
  remix_id: string | null;
  remix_title: string | null;
  remix_cover_key: string | null;
  chat_mode: ChatMode;
  slow_mode: number;
  scheduled_at: string | null;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
  peak_viewers: number;
  viewers: number;
};

let schema: Promise<void> | null = null;

/** Creates the tables on first use, so a database that missed the migration still works. */
export function ensureLiveSchema(): Promise<void> {
  schema ??= (async () => {
    await ensureSchema();
    await ensureSocialSchema();
    await ensureRemixStats();
    await sql`
      CREATE TABLE IF NOT EXISTS live_streams (
        id TEXT PRIMARY KEY,
        host_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        tags TEXT[] NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'live',
        remix_id TEXT REFERENCES remixes(id) ON DELETE SET NULL,
        chat_mode TEXT NOT NULL DEFAULT 'open',
        slow_mode INTEGER NOT NULL DEFAULT 0,
        state_json TEXT NOT NULL DEFAULT '{}',
        state_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        state_version INTEGER NOT NULL DEFAULT 0,
        mod_version INTEGER NOT NULL DEFAULT 0,
        pinned_event_id BIGINT,
        peak_viewers INTEGER NOT NULL DEFAULT 0,
        host_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        scheduled_at TIMESTAMPTZ,
        started_at TIMESTAMPTZ,
        ended_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_live_streams_status ON live_streams(status, started_at DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_live_streams_host ON live_streams(host_id, created_at DESC)`;
    await sql`
      CREATE TABLE IF NOT EXISTS live_events (
        id BIGSERIAL PRIMARY KEY,
        stream_id TEXT NOT NULL REFERENCES live_streams(id) ON DELETE CASCADE,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        session_id TEXT NOT NULL,
        guest_name TEXT,
        kind TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        count INTEGER NOT NULL DEFAULT 1,
        hidden BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_live_events_stream ON live_events(stream_id, id)`;
    await sql`
      CREATE TABLE IF NOT EXISTS live_viewers (
        stream_id TEXT NOT NULL REFERENCES live_streams(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL,
        user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (stream_id, session_id)
      )
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS live_reactions (
        stream_id TEXT NOT NULL REFERENCES live_streams(id) ON DELETE CASCADE,
        emoji TEXT NOT NULL,
        total INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (stream_id, emoji)
      )
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS live_bans (
        stream_id TEXT NOT NULL REFERENCES live_streams(id) ON DELETE CASCADE,
        who TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (stream_id, who)
      )
    `;
    await sql`ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'perform'`;
    await sql`ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS mix_json TEXT NOT NULL DEFAULT ''`;
    await sql`ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS mix_version INTEGER NOT NULL DEFAULT 0`;
    await sql`ALTER TABLE notifications ADD COLUMN IF NOT EXISTS live_id TEXT REFERENCES live_streams(id) ON DELETE CASCADE`;
    // The performance as it happened, for the replay (see lib/liveReplay.ts).
    await sql`
      CREATE TABLE IF NOT EXISTS live_timeline (
        id BIGSERIAL PRIMARY KEY,
        stream_id TEXT NOT NULL REFERENCES live_streams(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        body TEXT NOT NULL,
        remix_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_live_timeline_stream ON live_timeline(stream_id, kind, id)`;
  })();
  schema.catch(() => (schema = null));
  return schema;
}

// --- Reading streams ---------------------------------------------------------------

const viewersNow = () => sql`
  (SELECT COUNT(DISTINCT COALESCE(v.user_id, v.session_id))::int FROM live_viewers v
   WHERE v.stream_id = s.id AND v.last_seen > now() - make_interval(secs => ${VIEWER_ONLINE_SECONDS}))
`;

function streamSelect() {
  return sql`
    SELECT s.id, s.mode, s.host_id, u.artist_name AS host_name, u.avatar_color AS host_color, s.title, s.description, s.tags,
           s.status, s.remix_id, r.title AS remix_title, r.cover_key AS remix_cover_key, s.chat_mode, s.slow_mode,
           s.scheduled_at, s.started_at, s.ended_at, s.created_at, s.peak_viewers, ${viewersNow()} AS viewers
    FROM live_streams s
    JOIN users u ON u.id = s.host_id
    LEFT JOIN remixes r ON r.id = s.remix_id
  `;
}

/** Ends live sessions whose host disappeared without pressing "End". */
async function endAbandoned() {
  const ended = await sql<{ id: string }[]>`
    UPDATE live_streams SET status = 'ended', ended_at = now()
    WHERE status = 'live' AND host_seen_at < now() - make_interval(mins => ${ABANDONED_MINUTES})
    RETURNING id
  `;
  for (const { id } of ended) feedChanged(id);
}

export async function getStream(id: string): Promise<LiveStream | null> {
  await ensureLiveSchema();
  const [row] = await sql<LiveStream[]>`${streamSelect()} WHERE s.id = ${id}`;
  return row ?? null;
}

export type LiveDirectory = { live: LiveStream[]; upcoming: LiveStream[]; recent: LiveStream[] };

export async function liveDirectory(): Promise<LiveDirectory> {
  await ensureLiveSchema();
  await endAbandoned();
  const [live, upcoming, recent] = await Promise.all([
    sql<LiveStream[]>`${streamSelect()} WHERE s.status = 'live' ORDER BY ${viewersNow()} DESC, s.started_at DESC LIMIT 60`,
    sql<LiveStream[]>`
      ${streamSelect()}
      WHERE s.status = 'scheduled' AND s.scheduled_at IS NOT NULL AND s.scheduled_at > now() - interval '2 hours'
      ORDER BY s.scheduled_at LIMIT 30
    `,
    sql<LiveStream[]>`
      ${streamSelect()}
      WHERE s.status = 'ended' AND s.started_at IS NOT NULL AND s.ended_at > now() - interval '60 days'
        AND s.ended_at - s.started_at > interval '1 minute'
        AND EXISTS (SELECT 1 FROM live_timeline t WHERE t.stream_id = s.id)
      ORDER BY s.ended_at DESC LIMIT 24
    `,
  ]);
  return { live, upcoming, recent };
}

/** How many sessions are live right now (for the nav and the home page). */
export async function liveNowCount(): Promise<number> {
  await ensureLiveSchema();
  const [row] = await sql<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM live_streams WHERE status = 'live'`;
  return row.n;
}

export async function currentStreamOf(hostId: string): Promise<LiveStream | null> {
  await ensureLiveSchema();
  const [row] = await sql<LiveStream[]>`
    ${streamSelect()} WHERE s.host_id = ${hostId} AND s.status = 'live' ORDER BY s.started_at DESC LIMIT 1
  `;
  return row ?? null;
}

export async function hostStreams(hostId: string, limit = 10): Promise<LiveStream[]> {
  await ensureLiveSchema();
  return sql<LiveStream[]>`
    ${streamSelect()} WHERE s.host_id = ${hostId} ORDER BY s.created_at DESC LIMIT ${limit}
  `;
}

// --- Creating and running a session ---------------------------------------------------

export type NewStream = {
  mode: LiveMode;
  title: string;
  description: string;
  tags: string[];
  remixId: string | null;
  chatMode: ChatMode;
  slowMode: number;
  scheduledAt: Date | null;
};

/** Whether `userId` owns this remix and it's published (so listeners can open it). */
export async function ownsPublishedRemix(userId: string, remixId: string) {
  const [row] = await sql`SELECT 1 FROM remixes WHERE id = ${remixId} AND owner_id = ${userId} AND published`;
  return !!row;
}

export async function createStream(hostId: string, input: NewStream): Promise<string> {
  await ensureLiveSchema();
  const id = randomUUID();
  const goLiveNow = !input.scheduledAt;
  await sql`
    INSERT INTO live_streams (id, mode, host_id, title, description, tags, status, remix_id, chat_mode, slow_mode,
                              scheduled_at, started_at)
    VALUES (${id}, ${input.mode}, ${hostId}, ${input.title}, ${input.description}, ${normaliseTags(input.tags)},
            ${goLiveNow ? "live" : "scheduled"}, ${input.remixId}, ${input.chatMode}, ${input.slowMode},
            ${input.scheduledAt}, ${goLiveNow ? sql`now()` : null})
  `;
  if (goLiveNow) await announceLive(id, hostId);
  return id;
}

/** Tells the host's followers they're live. */
async function announceLive(streamId: string, hostId: string) {
  const [stream] = await sql<{ title: string }[]>`SELECT title FROM live_streams WHERE id = ${streamId}`;
  if (!stream) return;
  const followers = await sql<{ follower_id: string }[]>`
    SELECT follower_id FROM follows WHERE followee_id = ${hostId} ORDER BY created_at DESC LIMIT 500
  `;
  await Promise.all(
    followers.map((f) =>
      sql`
        INSERT INTO notifications (id, user_id, actor_id, type, live_id, body)
        VALUES (${randomUUID()}, ${f.follower_id}, ${hostId}, 'live', ${streamId}, ${stream.title})
      `.catch(() => {})
    )
  );
}

export async function startStream(id: string) {
  await ensureLiveSchema();
  const [row] = await sql<{ host_id: string }[]>`
    UPDATE live_streams SET status = 'live', started_at = now(), host_seen_at = now(), state_at = now()
    WHERE id = ${id} AND status = 'scheduled' RETURNING host_id
  `;
  feedChanged(id);
  if (row) await announceLive(id, row.host_id);
  return !!row;
}

export async function endStream(id: string) {
  await ensureLiveSchema();
  await sql`
    UPDATE live_streams SET status = 'ended', ended_at = now(),
      state_json = ${JSON.stringify({ ...IDLE_STATE })}, state_version = state_version + 1
    WHERE id = ${id} AND status IN ('live', 'scheduled')
  `;
  feedChanged(id);
}

export type StreamPatch = Partial<{
  title: string;
  description: string;
  tags: string[];
  chatMode: ChatMode;
  slowMode: number;
  remixId: string | null;
  scheduledAt: Date;
}>;

export async function updateStream(id: string, patch: StreamPatch) {
  await ensureLiveSchema();
  try {
    await applyPatch(id, patch);
  } finally {
    feedChanged(id);
  }
}

async function applyPatch(id: string, patch: StreamPatch) {
  if (patch.title !== undefined) await sql`UPDATE live_streams SET title = ${patch.title} WHERE id = ${id}`;
  if (patch.description !== undefined) await sql`UPDATE live_streams SET description = ${patch.description} WHERE id = ${id}`;
  if (patch.tags !== undefined) await sql`UPDATE live_streams SET tags = ${normaliseTags(patch.tags)} WHERE id = ${id}`;
  if (patch.chatMode !== undefined) await sql`UPDATE live_streams SET chat_mode = ${patch.chatMode}, mod_version = mod_version + 1 WHERE id = ${id}`;
  if (patch.slowMode !== undefined) await sql`UPDATE live_streams SET slow_mode = ${patch.slowMode}, mod_version = mod_version + 1 WHERE id = ${id}`;
  if (patch.scheduledAt !== undefined) await sql`UPDATE live_streams SET scheduled_at = ${patch.scheduledAt} WHERE id = ${id} AND status = 'scheduled'`;
  if (patch.remixId !== undefined) {
    // A different remix: listeners reload the stage, starting from the top.
    const [row] = await sql<{ status: LiveStatus }[]>`
      UPDATE live_streams SET remix_id = ${patch.remixId}, state_json = ${JSON.stringify(IDLE_STATE)},
        state_at = now(), state_version = state_version + 1
      WHERE id = ${id} RETURNING status
    `;
    if (row?.status === "live") {
      await sql`
        INSERT INTO live_timeline (stream_id, kind, body, remix_id)
        VALUES (${id}, 'state', ${JSON.stringify(IDLE_STATE)}, ${patch.remixId})
      `;
    }
  }
}

/** Edits this close together are kept as one mix in the replay. */
const REPLAY_MIX_GAP_SECONDS = 4;
/** A replay keeps at most this many mixes; past it, the latest one is updated in place. */
const REPLAY_MIX_MAX = 1500;

/** A studio session's whole mix (lanes, clips, effects, tempo), as the host's Studio has it. */
export async function publishMix(id: string, mixJson: string) {
  const [row] = await sql<{ version: number }[]>`
    UPDATE live_streams SET mix_json = ${mixJson}, mix_version = mix_version + 1, host_seen_at = now()
    WHERE id = ${id} AND status = 'live' AND mode = 'studio'
    RETURNING mix_version AS version
  `;
  feedChanged(id);
  if (row) await keepMix(id, mixJson);
  return row?.version ?? null;
}

/** Keeps the mix for the replay: a burst of edits becomes one entry, from when the burst began. */
async function keepMix(id: string, mixJson: string) {
  const [last] = await sql<{ id: number; age: number; n: number }[]>`
    SELECT id::float8 AS id, (extract(epoch FROM now() - created_at))::float8 AS age,
           (SELECT COUNT(*)::int FROM live_timeline WHERE stream_id = ${id} AND kind = 'mix') AS n
    FROM live_timeline WHERE stream_id = ${id} AND kind = 'mix' ORDER BY id DESC LIMIT 1
  `;
  if (last && (last.age < REPLAY_MIX_GAP_SECONDS || last.n >= REPLAY_MIX_MAX)) {
    await sql`UPDATE live_timeline SET body = ${mixJson} WHERE id = ${last.id}`;
  } else {
    await sql`INSERT INTO live_timeline (stream_id, kind, body) VALUES (${id}, 'mix', ${mixJson})`;
  }
}

export async function publishState(id: string, state: LiveStageState) {
  const [before] = await sql<{ state_json: string; ago: number; remix_id: string | null }[]>`
    SELECT state_json, (extract(epoch FROM now() - state_at))::float8 AS ago, remix_id
    FROM live_streams WHERE id = ${id} AND status = 'live'
  `;
  if (!before) return;
  await sql`
    UPDATE live_streams SET state_json = ${JSON.stringify(state)}, state_at = now(),
      state_version = state_version + 1, host_seen_at = now()
    WHERE id = ${id} AND status = 'live'
  `;
  feedChanged(id);
  // Keyframes that only confirm what was already known stay out of the replay.
  if (stateChanged(parseState(before.state_json), state, before.ago)) {
    await sql`
      INSERT INTO live_timeline (stream_id, kind, body, remix_id)
      VALUES (${id}, 'state', ${JSON.stringify(state)}, ${before.remix_id})
    `;
  }
}

// --- The feed ----------------------------------------------------------------------------

export type LiveEvent = {
  id: number;
  kind: "chat" | "reaction" | "system";
  user_id: string | null;
  name: string;
  color: string;
  /** The host's own messages carry a badge. */
  is_host: boolean;
  /** Sent from this browser (so its own reactions aren't played twice). */
  mine: boolean;
  body: string;
  count: number;
  at: string;
};

export type FeedStream = {
  status: LiveStatus;
  mode: LiveMode;
  /** Studio sessions: bumped whenever the host's mix changes. */
  mixVersion: number;
  title: string;
  remixId: string | null;
  state: LiveStageState;
  /** The DB clock when the state was sent, in ms since the epoch. */
  stateAt: number;
  stateVersion: number;
  modVersion: number;
  chatMode: ChatMode;
  slowMode: number;
  pinned: LiveEvent | null;
  viewers: number;
  peak: number;
  hostAway: boolean;
  reactions: Record<string, number>;
};

export type Audience = { signedIn: { id: string; name: string; color: string }[]; guests: number };

export type Feed = {
  /** The DB clock now, in ms since the epoch. */
  now: number;
  stream: FeedStream;
  events: LiveEvent[];
  /** Messages the host has hidden lately, so listeners drop them. */
  hidden: number[];
  /** Who's watching: always for the host, with heartbeats for listeners (the party's crowd). */
  audience?: Audience;
  /** Studio sessions: the host's mix, when it changed since the tab's `mixVersion` (null: nothing yet). */
  mix?: unknown;
  you: { banned: boolean };
  /** How long a listener's tab waits before asking again (longer in a big crowd, so one server keeps up). */
  pollMs: number;
};

type StreamRow = {
  id: string;
  mode: LiveMode;
  mix_version: number;
  host_id: string;
  status: LiveStatus;
  title: string;
  remix_id: string | null;
  state_json: string;
  state_at: number;
  state_version: number;
  mod_version: number;
  chat_mode: ChatMode;
  slow_mode: number;
  pinned_event_id: number | null;
  peak_viewers: number;
  away: boolean;
  now: number;
};

function parseState(raw: string): LiveStageState {
  try {
    const value = JSON.parse(raw) as Partial<LiveStageState>;
    return {
      playing: !!value.playing,
      position: typeof value.position === "number" && value.position >= 0 ? value.position : 0,
      lanes: Array.isArray(value.lanes) ? value.lanes : [],
      ...(typeof value.note === "string" && value.note ? { note: value.note } : {}),
      ...(Array.isArray(value.selected) ? { selected: value.selected.filter((v) => typeof v === "string").slice(0, 32) } : {}),
      ...(value.dj ? { dj: cleanDjStage(value.dj) ?? undefined } : {}),
    };
  } catch {
    return { ...IDLE_STATE };
  }
}

const eventColumns = (sessionId = "") => sql`
  e.id::float8 AS id, e.kind, e.user_id, e.body, e.count, e.created_at AS at, (e.session_id = ${sessionId}) AS mine,
  COALESCE(u.artist_name, e.guest_name, 'Guest') AS name,
  COALESCE(u.avatar_color, '#52525b') AS color,
  (e.user_id IS NOT NULL AND e.user_id = s.host_id) AS is_host
`;

// --- The feed, shared ---------------------------------------------------------------------------
//
// Every tab in a session polls the feed every second or two, and nearly all
// of it is the same for everyone: the stage, the counts, the chat. So it's
// read from the database once for all of them (at most every FEED_FRESH_MS,
// one read at a time, and at once after any change made here: a message,
// the host's stage, moderation) and each tab gets its own slice of it: the
// events it hasn't had, which of them are its own, whether it's banned.
// Tabs reporting in as viewers are written together every couple of
// seconds rather than one by one. Measured on the production container
// size (half a CPU), this took one session from ~400 listeners to thousands.

/** How old the shared read may be before the next poll reads again. */
const FEED_FRESH_MS = 700;
/** Older than fresh but younger than this (and nothing changed here since), the last read is answered with at once while a new one is made. */
const FEED_STALE_MS = 3000;
/** Events kept in the shared read: enough for every tab following along. */
const FEED_WINDOW = 200;
/** How often the viewers who reported in are written, together. */
const VIEWERS_FLUSH_MS = 2000;
/** The host's "still here" is written at most this often. */
const HOST_SEEN_EVERY_MS = 5000;

type SharedEvent = LiveEvent & { session_id: string };

type SharedFeed = {
  /** When it was read (this server's clock, ms). */
  at: number;
  /** First reports already written when this was read (see FeedEntry). */
  counted: { arrivals: number; guests: number };
  /** The database's clock minus this server's: "now" for a tab is this server's clock plus it. */
  clockOffset: number;
  row: StreamRow;
  /** The newest events (reactions too), oldest first. */
  events: SharedEvent[];
  /** Every event after this id is in `events` (0: the session has no older ones). */
  complete: number;
  /** The newest chat, for a tab just opened. */
  recentChat: SharedEvent[];
  hidden: number[];
  reactions: Record<string, number>;
  viewers: number;
  pinned: SharedEvent | null;
  bans: Set<string>;
  audience: Audience;
  /** A studio session's mix, at `mixVersion`. */
  mix: unknown;
  mixVersion: number | null;
};

/**
 * `changes`: bumped by every change made here, so a read that began before one isn't kept as fresh.
 * `arrivals` / `guestArrivals`: tabs that reported in for the first time (counted at once, written with the
 * next batch); `written`: how many of them were written when the last shared read began, so the count
 * shown is the read's plus the ones it can't have seen yet.
 */
type FeedEntry = {
  value: SharedFeed | null;
  reading: Promise<SharedFeed | null> | null;
  usedAt: number;
  changes: number;
  arrivals: number;
  guestArrivals: number;
  written: { arrivals: number; guests: number };
};
const feeds = new Map<string, FeedEntry>();

/** The next poll of this session reads afresh (something here just changed it). */
export function feedChanged(streamId: string) {
  const entry = feeds.get(streamId);
  if (!entry) return;
  entry.changes++;
  if (entry.value) entry.value.at = 0;
}

function sharedRead(streamId: string, previous: SharedFeed | null, counted: SharedFeed["counted"]): Promise<SharedFeed | null> {
  return (async () => {
    const asked = Date.now();
    const [row] = await sql<StreamRow[]>`
      SELECT s.id, s.mode, s.mix_version, s.host_id, s.status, s.title, s.remix_id, s.state_json,
             (extract(epoch FROM s.state_at) * 1000)::float8 AS state_at, s.state_version, s.mod_version,
             s.chat_mode, s.slow_mode, s.pinned_event_id::float8 AS pinned_event_id, s.peak_viewers,
             (s.status = 'live' AND s.host_seen_at < now() - make_interval(secs => ${HOST_AWAY_SECONDS})) AS away,
             (extract(epoch FROM now()) * 1000)::float8 AS now
      FROM live_streams s WHERE s.id = ${streamId}
    `;
    const answered = Date.now();
    if (!row) return null;
    const columns = sql`${eventColumns()}, e.session_id`;
    const [events, recentChat, hiddenRows, reactionRows, viewerRow, bans, members, guests, pinnedRows, mixRows] = await Promise.all([
      sql<SharedEvent[]>`
        SELECT * FROM (
          SELECT ${columns} FROM live_events e
          JOIN live_streams s ON s.id = e.stream_id LEFT JOIN users u ON u.id = e.user_id
          WHERE e.stream_id = ${streamId} AND NOT e.hidden
          ORDER BY e.id DESC LIMIT ${FEED_WINDOW}
        ) recent ORDER BY id
      `,
      sql<SharedEvent[]>`
        SELECT * FROM (
          SELECT ${columns} FROM live_events e
          JOIN live_streams s ON s.id = e.stream_id LEFT JOIN users u ON u.id = e.user_id
          WHERE e.stream_id = ${streamId} AND e.kind <> 'reaction' AND NOT e.hidden
          ORDER BY e.id DESC LIMIT 60
        ) recent ORDER BY id
      `,
      sql<{ id: number }[]>`
        SELECT id::float8 AS id FROM live_events
        WHERE stream_id = ${streamId} AND hidden AND kind = 'chat' ORDER BY id DESC LIMIT 300
      `,
      sql<{ emoji: string; total: number }[]>`SELECT emoji, total FROM live_reactions WHERE stream_id = ${streamId}`,
      sql<{ viewers: number }[]>`
        SELECT COUNT(DISTINCT COALESCE(user_id, session_id))::int AS viewers FROM live_viewers
        WHERE stream_id = ${streamId} AND last_seen > now() - make_interval(secs => ${VIEWER_ONLINE_SECONDS})
      `,
      sql<{ who: string }[]>`SELECT who FROM live_bans WHERE stream_id = ${streamId}`,
      sql<{ id: string; name: string; color: string }[]>`
        SELECT DISTINCT ON (u.id) u.id, u.artist_name AS name, u.avatar_color AS color
        FROM live_viewers v JOIN users u ON u.id = v.user_id
        WHERE v.stream_id = ${streamId} AND v.last_seen > now() - make_interval(secs => ${VIEWER_ONLINE_SECONDS})
        ORDER BY u.id LIMIT 60
      `,
      sql<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM live_viewers
        WHERE stream_id = ${streamId} AND user_id IS NULL
          AND last_seen > now() - make_interval(secs => ${VIEWER_ONLINE_SECONDS})
      `,
      row.pinned_event_id
        ? sql<SharedEvent[]>`
            SELECT ${columns} FROM live_events e
            JOIN live_streams s ON s.id = e.stream_id LEFT JOIN users u ON u.id = e.user_id
            WHERE e.id = ${row.pinned_event_id} AND NOT e.hidden
          `
        : Promise.resolve([] as SharedEvent[]),
      // A studio session's mix is read only when it has changed.
      row.mode === "studio" && previous?.mixVersion !== row.mix_version
        ? sql<{ mix_json: string | null }[]>`SELECT mix_json FROM live_streams WHERE id = ${streamId}`
        : Promise.resolve(null),
    ]);

    const viewers = viewerRow[0]?.viewers ?? 0;
    if (row.status === "live" && viewers > row.peak_viewers) {
      await sql`UPDATE live_streams SET peak_viewers = GREATEST(peak_viewers, ${viewers}) WHERE id = ${streamId}`;
      row.peak_viewers = viewers;
    }
    let mix: unknown = previous?.mix ?? null;
    let mixVersion = previous?.mixVersion ?? null;
    if (mixRows) {
      try {
        mix = mixRows[0]?.mix_json ? JSON.parse(mixRows[0].mix_json) : null;
      } catch {
        mix = null;
      }
      mixVersion = row.mix_version;
    }
    return {
      at: Date.now(),
      counted,
      // The database's clock at the middle of the round trip.
      clockOffset: row.now - (asked + answered) / 2,
      row,
      events,
      complete: events.length < FEED_WINDOW ? 0 : events[0].id - 1,
      recentChat,
      hidden: hiddenRows.map((h) => h.id),
      reactions: Object.fromEntries(reactionRows.map((r) => [r.emoji, r.total])),
      viewers,
      pinned: pinnedRows[0] ?? null,
      bans: new Set(bans.map((b) => b.who)),
      audience: { signedIn: members, guests: guests[0]?.n ?? 0 },
      mix,
      mixVersion,
    };
  })();
}

/** The session as everyone sees it: the last shared read, or a new one if that's too old (one at a time). */
async function sharedFeed(streamId: string): Promise<SharedFeed | null> {
  const now = Date.now();
  let entry = feeds.get(streamId);
  if (!entry) {
    // Sessions nobody has polled for a minute are let go.
    for (const [id, e] of feeds) {
      if (now - e.usedAt > 60_000 && !e.reading) {
        feeds.delete(id);
        knownViewers.delete(id);
        hostSeen.delete(id);
      }
    }
    entry = { value: null, reading: null, usedAt: now, changes: 0, arrivals: 0, guestArrivals: 0, written: { arrivals: 0, guests: 0 } };
    feeds.set(streamId, entry);
  }
  entry.usedAt = now;
  const age = entry.value ? now - entry.value.at : Infinity;
  if (entry.value && age < FEED_FRESH_MS) return entry.value;
  if (!entry.reading) {
    const reading = sharedRead(streamId, entry.value, { ...entry.written });
    const changes = entry.changes;
    entry.reading = reading;
    reading
      .then((value) => {
        // Changed while it was being read: good for the tabs waiting on it, but the next poll reads again.
        if (value && entry.changes !== changes) value.at = 0;
        entry.value = value;
      })
      .catch(() => {})
      .finally(() => {
        if (entry.reading === reading) entry.reading = null;
      });
  }
  // Only getting old (not changed here): answered now; the new read lands for the next poll.
  if (entry.value && entry.value.at > 0 && age < FEED_STALE_MS) return entry.value;
  // Out of date, or a read already under way: the answer is just as fresh for this tab.
  return entry.reading;
}

/** Viewers who reported in since the last write, by session. */
const pendingViewers = new Map<string, Map<string, string | null>>();
let viewersTimer: ReturnType<typeof setTimeout> | null = null;
const hostSeen = new Map<string, number>();

/** Tabs this server has seen report in, per session (a first report is counted at once). */
const knownViewers = new Map<string, Set<string>>();

/** A tab reporting in: written with the next batch; a first report counts it at once (see FeedEntry). */
function reportViewer(streamId: string, sessionId: string, userId: string | null) {
  let known = knownViewers.get(streamId);
  if (!known) knownViewers.set(streamId, (known = new Set()));
  if (!known.has(sessionId)) {
    known.add(sessionId);
    const entry = feeds.get(streamId);
    if (entry) {
      entry.arrivals++;
      if (!userId) entry.guestArrivals++;
    }
  }
  let tabs = pendingViewers.get(streamId);
  if (!tabs) pendingViewers.set(streamId, (tabs = new Map()));
  if (!tabs.has(sessionId) || userId) tabs.set(sessionId, userId);
  viewersTimer ??= setTimeout(() => void flushViewers(), VIEWERS_FLUSH_MS);
}

/** Every viewer who reported in, written in one statement. */
export async function flushViewers() {
  viewersTimer = null;
  const rows = [...pendingViewers].flatMap(([stream_id, tabs]) => [...tabs].map(([session_id, user_id]) => ({ stream_id, session_id, user_id })));
  // The first reports in this batch: once written, the next shared read counts them itself.
  const writing = new Map([...pendingViewers.keys()].map((id) => {
    const e = feeds.get(id);
    return [id, e ? { arrivals: e.arrivals, guests: e.guestArrivals } : null] as const;
  }));
  pendingViewers.clear();
  for (let i = 0; i < rows.length; i += 1000) {
    const batch = rows.slice(i, i + 1000);
    await sql`
      INSERT INTO live_viewers ${sql(batch, "stream_id", "session_id", "user_id")}
      ON CONFLICT (stream_id, session_id) DO UPDATE SET last_seen = now(), user_id = COALESCE(EXCLUDED.user_id, live_viewers.user_id)
    `.catch(() => {});
  }
  for (const [id, count] of writing) {
    const e = feeds.get(id);
    if (e && count) e.written = count;
  }
}

/** A tab's own copy of an event: whether it sent it, and nobody's session id. */
function forTab({ session_id, ...event }: SharedEvent, sessionId: string): LiveEvent {
  return { ...event, mine: session_id === sessionId };
}

/**
 * Everything a tab needs to stay in step: the stage state, the counts, and
 * the chat and reactions since `after` (the id of the last event it has).
 * Reporting in as a viewer, or as the host, happens here too.
 */
export async function readFeed(
  streamId: string,
  opts: {
    after: number;
    sessionId: string;
    userId: string | null;
    modVersion: number;
    heartbeat: boolean;
    /** The mix version the tab has; a different one gets the mix with the feed. */
    mixVersion?: number;
  }
): Promise<Feed | null> {
  await ensureLiveSchema();
  const shared = await sharedFeed(streamId);
  if (!shared) return null;
  const isHost = !!opts.userId && opts.userId === shared.row.host_id;
  const live = shared.row.status === "live";

  if (live && isHost) {
    const last = hostSeen.get(streamId) ?? 0;
    if (Date.now() - last > HOST_SEEN_EVERY_MS) {
      hostSeen.set(streamId, Date.now());
      await sql`UPDATE live_streams SET host_seen_at = now() WHERE id = ${streamId}`;
      // Back after being away: everyone hears so at once.
      if (shared.row.away) feedChanged(streamId);
    }
  } else if (live && opts.heartbeat) {
    reportViewer(streamId, opts.sessionId, opts.userId);
  }
  const { row } = shared;
  // Tabs that reported in since the read began (not written yet) count too.
  const entry = feeds.get(streamId);
  const viewers = shared.viewers + Math.max(0, (entry?.arrivals ?? 0) - shared.counted.arrivals);
  const guests = shared.audience.guests + Math.max(0, (entry?.guestArrivals ?? 0) - shared.counted.guests);

  // A fresh tab gets the recent chat; one that's following along gets what's new —
  // from the shared read, or (a tab that fell far behind) from the database.
  let events: LiveEvent[];
  if (opts.after <= 0) events = shared.recentChat.map((e) => forTab(e, opts.sessionId));
  else if (opts.after >= shared.complete) events = shared.events.filter((e) => e.id > opts.after).slice(0, 120).map((e) => forTab(e, opts.sessionId));
  else {
    events = await sql<LiveEvent[]>`
      SELECT ${eventColumns(opts.sessionId)} FROM live_events e
      JOIN live_streams s ON s.id = e.stream_id LEFT JOIN users u ON u.id = e.user_id
      WHERE e.stream_id = ${streamId} AND e.id > ${opts.after} AND NOT e.hidden
      ORDER BY e.id LIMIT 120
    `;
  }

  const banned = shared.bans.has(`sid:${opts.sessionId}`) || (!!opts.userId && shared.bans.has(`user:${opts.userId}`));
  const mix = row.mode === "studio" && opts.mixVersion !== undefined && opts.mixVersion !== shared.mixVersion ? shared.mix : undefined;

  return {
    now: Date.now() + shared.clockOffset,
    stream: {
      status: row.status,
      mode: row.mode,
      mixVersion: shared.mixVersion ?? row.mix_version,
      title: row.title,
      remixId: row.remix_id,
      state: parseState(row.state_json),
      stateAt: row.state_at,
      stateVersion: row.state_version,
      modVersion: row.mod_version,
      chatMode: row.chat_mode,
      slowMode: row.slow_mode,
      pinned: shared.pinned ? forTab(shared.pinned, opts.sessionId) : null,
      viewers,
      peak: Math.max(row.peak_viewers, viewers),
      hostAway: row.away,
      reactions: shared.reactions,
    },
    events,
    hidden: row.mod_version !== opts.modVersion ? shared.hidden : [],
    // Who's here: the host's audience list, and the crowd on everyone's dance floor (with a listener's heartbeat).
    audience: isHost || (live && opts.heartbeat) ? { ...shared.audience, guests } : undefined,
    you: { banned },
    mix,
    pollMs: pollMsFor(viewers),
  };
}

// --- Chat and reactions ------------------------------------------------------------------

/** "Guest 4821", the same for a given browser every time. */
export function guestName(sessionId: string) {
  let hash = 0;
  for (const ch of sessionId) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return `Guest ${String(hash % 10000).padStart(4, "0")}`;
}

/** A guest's chosen name: letters, numbers and a few marks, 2–20 of them. */
export function cleanGuestName(raw: string | undefined, sessionId: string) {
  const name = (raw ?? "").replace(/[^\p{L}\p{N} _.'-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 20);
  return name.length >= 2 ? name : guestName(sessionId);
}

/** Message text with control characters gone and spaces tidied. */
export function cleanChat(raw: string) {
  return raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, CHAT_MAX);
}

const LINK = /(https?:\/\/|www\.)\S+/gi;

export type SendResult = { ok: true; id: number } | { ok: false; error: string; status: number };

export async function sendChat(
  stream: Pick<LiveStream, "id" | "host_id" | "chat_mode" | "slow_mode" | "status">,
  who: { userId: string | null; sessionId: string; guestName?: string },
  rawBody: string
): Promise<SendResult> {
  if (stream.status !== "live") return { ok: false, error: "This session isn't live", status: 409 };
  const isHost = who.userId === stream.host_id;
  let body = cleanChat(rawBody);
  if (!body) return { ok: false, error: "Write something first", status: 400 };

  if (!isHost) {
    if (stream.chat_mode === "off") return { ok: false, error: "The host turned chat off", status: 403 };
    if (await isBanned(stream.id, who.userId, who.sessionId)) {
      return { ok: false, error: "You can't chat in this session", status: 403 };
    }
    if (stream.chat_mode === "followers") {
      if (!who.userId) return { ok: false, error: "Chat is for followers — sign in and follow to join in", status: 403 };
      const [follows] = await sql`SELECT 1 FROM follows WHERE follower_id = ${who.userId} AND followee_id = ${stream.host_id}`;
      if (!follows) return { ok: false, error: "Chat is for followers — follow the host to join in", status: 403 };
    }
    // No links from guests (they're how spam arrives).
    if (!who.userId) body = body.replace(LINK, "•••");

    // Flood protection, and the host's slow mode (guests wait at least 3 s).
    const gap = Math.max(stream.slow_mode, who.userId ? 0 : 3);
    const [recent] = await sql<{ last: number | null; n: number }[]>`
      SELECT (extract(epoch FROM now() - MAX(created_at)))::float8 AS last, COUNT(*)::int AS n FROM live_events
      WHERE stream_id = ${stream.id} AND kind = 'chat' AND created_at > now() - interval '30 seconds'
        AND (${who.userId ? sql`user_id = ${who.userId}` : sql`session_id = ${who.sessionId}`})
    `;
    if (gap > 0 && recent.last !== null && recent.last < gap) {
      return { ok: false, error: `Slow mode — wait ${Math.ceil(gap - recent.last)}s`, status: 429 };
    }
    if (recent.n >= 8) return { ok: false, error: "Slow down a little", status: 429 };
  }

  const [row] = await sql<{ id: number }[]>`
    INSERT INTO live_events (stream_id, user_id, session_id, guest_name, kind, body)
    VALUES (${stream.id}, ${who.userId}, ${who.sessionId}, ${who.userId ? null : cleanGuestName(who.guestName, who.sessionId)}, 'chat', ${body})
    RETURNING id::float8 AS id
  `;
  feedChanged(stream.id);
  return { ok: true, id: row.id };
}

export async function sendReaction(
  stream: Pick<LiveStream, "id" | "status">,
  who: { userId: string | null; sessionId: string },
  emoji: string,
  count: number
): Promise<SendResult> {
  if (stream.status !== "live") return { ok: false, error: "This session isn't live", status: 409 };
  if (!(LIVE_REACTIONS as readonly string[]).includes(emoji)) return { ok: false, error: "Unknown reaction", status: 400 };
  if (await isBanned(stream.id, who.userId, who.sessionId)) return { ok: false, error: "You can't react here", status: 403 };
  const n = Math.max(1, Math.min(10, Math.round(count)));
  const [recent] = await sql<{ n: number }[]>`
    SELECT COALESCE(SUM(count), 0)::int AS n FROM live_events
    WHERE stream_id = ${stream.id} AND kind = 'reaction' AND created_at > now() - interval '10 seconds'
      AND (${who.userId ? sql`user_id = ${who.userId}` : sql`session_id = ${who.sessionId}`})
  `;
  if (recent.n + n > 40) return { ok: false, error: "Easy — that's a lot of reactions", status: 429 };
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO live_events (stream_id, user_id, session_id, kind, body, count)
    VALUES (${stream.id}, ${who.userId}, ${who.sessionId}, 'reaction', ${emoji}, ${n})
    RETURNING id::float8 AS id
  `;
  await sql`
    INSERT INTO live_reactions (stream_id, emoji, total) VALUES (${stream.id}, ${emoji}, ${n})
    ON CONFLICT (stream_id, emoji) DO UPDATE SET total = live_reactions.total + ${n}
  `;
  feedChanged(stream.id);
  return { ok: true, id: row.id };
}

async function isBanned(streamId: string, userId: string | null, sessionId: string) {
  const [row] = await sql`
    SELECT 1 FROM live_bans WHERE stream_id = ${streamId}
      AND who IN (${userId ? `user:${userId}` : "-"}, ${`sid:${sessionId}`})
  `;
  return !!row;
}

// --- Moderation (host only) ---------------------------------------------------------------

export async function hideMessage(streamId: string, eventId: number, ban: boolean) {
  const [event] = await sql<{ user_id: string | null; session_id: string }[]>`
    UPDATE live_events SET hidden = true WHERE id = ${eventId} AND stream_id = ${streamId} AND kind = 'chat'
    RETURNING user_id, session_id
  `;
  if (!event) return false;
  if (ban) {
    const who = event.user_id ? `user:${event.user_id}` : `sid:${event.session_id}`;
    await sql`INSERT INTO live_bans (stream_id, who) VALUES (${streamId}, ${who}) ON CONFLICT DO NOTHING`;
    // Everything they said goes with them.
    await sql`
      UPDATE live_events SET hidden = true
      WHERE stream_id = ${streamId} AND kind = 'chat'
        AND (${event.user_id ? sql`user_id = ${event.user_id}` : sql`session_id = ${event.session_id}`})
    `;
  }
  await sql`
    UPDATE live_streams SET mod_version = mod_version + 1,
      pinned_event_id = CASE WHEN pinned_event_id = ${eventId} THEN NULL ELSE pinned_event_id END
    WHERE id = ${streamId}
  `;
  feedChanged(streamId);
  return true;
}

export async function pinMessage(streamId: string, eventId: number | null) {
  if (eventId !== null) {
    const [ok] = await sql`SELECT 1 FROM live_events WHERE id = ${eventId} AND stream_id = ${streamId} AND kind = 'chat' AND NOT hidden`;
    if (!ok) return false;
  }
  await sql`UPDATE live_streams SET pinned_event_id = ${eventId}, mod_version = mod_version + 1 WHERE id = ${streamId}`;
  feedChanged(streamId);
  return true;
}

// --- After the show --------------------------------------------------------------------------

export type Recap = {
  durationSeconds: number;
  peak: number;
  unique: number;
  messages: number;
  reactions: number;
  topReaction: string | null;
  newFollowers: number;
  chatters: number;
};

export async function recap(stream: Pick<LiveStream, "id" | "host_id" | "started_at" | "ended_at" | "peak_viewers">): Promise<Recap> {
  await ensureLiveSchema();
  const [stats] = await sql<
    { unique: number; messages: number; chatters: number; reactions: number; top: string | null; followers: number }[]
  >`
    SELECT
      (SELECT COUNT(DISTINCT COALESCE(user_id, session_id)) FROM live_viewers WHERE stream_id = ${stream.id})::int AS unique,
      (SELECT COUNT(*) FROM live_events WHERE stream_id = ${stream.id} AND kind = 'chat')::int AS messages,
      (SELECT COUNT(DISTINCT COALESCE(user_id, session_id)) FROM live_events WHERE stream_id = ${stream.id} AND kind = 'chat')::int AS chatters,
      (SELECT COALESCE(SUM(total), 0) FROM live_reactions WHERE stream_id = ${stream.id})::int AS reactions,
      (SELECT emoji FROM live_reactions WHERE stream_id = ${stream.id} ORDER BY total DESC LIMIT 1) AS top,
      (SELECT COUNT(*) FROM follows WHERE followee_id = ${stream.host_id}
         AND created_at >= ${stream.started_at ?? new Date(0)} AND created_at <= ${stream.ended_at ?? new Date()})::int AS followers
  `;
  const start = stream.started_at ? new Date(stream.started_at).getTime() : 0;
  const end = stream.ended_at ? new Date(stream.ended_at).getTime() : Date.now();
  return {
    durationSeconds: start ? Math.max(0, Math.round((end - start) / 1000)) : 0,
    peak: stream.peak_viewers,
    unique: stats.unique,
    messages: stats.messages,
    reactions: stats.reactions,
    topReaction: stats.top,
    newFollowers: stats.followers,
    chatters: stats.chatters,
  };
}

/**
 * An ended session's replay: its stage states, studio mixes (without their
 * bodies: see replayMix), chat and reactions, timed from when it started.
 * Null while it's live or before it started.
 */
export async function readReplay(stream: Pick<LiveStream, "id" | "mode" | "status" | "started_at" | "ended_at">): Promise<Replay | null> {
  await ensureLiveSchema();
  if (stream.status !== "ended" || !stream.started_at) return null;
  const start = stream.started_at;
  const since = (column: string) => sql`(extract(epoch FROM ${sql(column)} - ${start}::timestamptz))::float8`;
  const [states, mixes, chat, reactions] = await Promise.all([
    sql<{ t: number; body: string; remix_id: string | null }[]>`
      SELECT ${since("created_at")} AS t, body, remix_id FROM live_timeline
      WHERE stream_id = ${stream.id} AND kind = 'state' ORDER BY id
    `,
    sql<{ id: number; t: number }[]>`
      SELECT id::float8 AS id, ${since("created_at")} AS t FROM live_timeline
      WHERE stream_id = ${stream.id} AND kind = 'mix' ORDER BY id
    `,
    sql<ReplayChat[]>`
      SELECT e.id::float8 AS id, ${since("e.created_at")} AS t, e.user_id, e.body,
             COALESCE(u.artist_name, e.guest_name, 'Guest') AS name, COALESCE(u.avatar_color, '#52525b') AS color,
             (e.user_id IS NOT NULL AND e.user_id = s.host_id) AS is_host
      FROM live_events e JOIN live_streams s ON s.id = e.stream_id LEFT JOIN users u ON u.id = e.user_id
      WHERE e.stream_id = ${stream.id} AND e.kind = 'chat' AND NOT e.hidden
      ORDER BY e.id LIMIT 3000
    `,
    sql<{ t: number; emoji: string; count: number }[]>`
      SELECT ${since("created_at")} AS t, body AS emoji, count FROM live_events
      WHERE stream_id = ${stream.id} AND kind = 'reaction' ORDER BY id LIMIT 5000
    `,
  ]);
  const end = stream.ended_at ? new Date(stream.ended_at).getTime() : Date.now();
  return {
    duration: Math.max(0, (end - new Date(start).getTime()) / 1000),
    mode: stream.mode,
    states: states.map((r) => ({ t: Math.max(0, r.t), state: parseState(r.body), remixId: r.remix_id })),
    mixes: mixes.map((m) => ({ id: m.id, t: Math.max(0, m.t) })),
    chat: chat.map((c) => ({ ...c, t: Math.max(0, c.t) })),
    reactions: reactions.map((r) => ({ ...r, t: Math.max(0, r.t) })),
  };
}

/** One studio mix from a replay, as the host's Studio sent it. */
export async function replayMix(streamId: string, mixId: number): Promise<string | null> {
  await ensureLiveSchema();
  const [row] = await sql<{ body: string }[]>`
    SELECT t.body FROM live_timeline t JOIN live_streams s ON s.id = t.stream_id
    WHERE t.id = ${mixId} AND t.stream_id = ${streamId} AND t.kind = 'mix' AND s.status = 'ended'
  `;
  return row?.body ?? null;
}

/** The host's published remixes, to choose what to perform. */
export async function performableRemixes(hostId: string) {
  await ensureLiveSchema();
  return sql<{ id: string; title: string; cover_key: string | null; lanes: number }[]>`
    SELECT r.id, r.title, r.cover_key, (SELECT COUNT(*)::int FROM remix_lanes WHERE remix_id = r.id) AS lanes
    FROM remixes r WHERE r.owner_id = ${hostId} AND r.published
    ORDER BY r.updated_at DESC LIMIT 100
  `;
}
