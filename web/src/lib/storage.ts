import { createReadStream } from "fs";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "fs/promises";
import path from "path";
import { Readable } from "stream";
import { AwsClient } from "aws4fetch";
import { BlobNotFoundError, del, head, list, put } from "@vercel/blob";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";

// Where stems live. Three backends, picked by environment:
//
// - "blob": Vercel Blob. Used when BLOB_READ_WRITE_TOKEN is set, which
//   Vercel does by itself once a Blob store is connected to the project.
// - "r2": Cloudflare R2 (any S3-compatible bucket works). Used when
//   R2_BUCKET is set.
// - "local": files on disk under STORAGE_DIR (repo-root `storage/` by
//   default), uploaded and streamed through this app. For development and
//   the single-server Docker image.
//
// With Blob and R2, browsers upload straight to the store with a
// short-lived credential and play stems from its public URL, so audio
// never passes through the web server — which is what lets the app run on
// free serverless hosting with its small request-size limits.

// Vercel names the variable BLOB_READ_WRITE_TOKEN, unless the store was
// connected with a custom prefix (e.g. STEMS_READ_WRITE_TOKEN) — so accept
// any variable that holds a Blob read-write token.
function findBlobToken(): string | undefined {
  if (process.env.BLOB_READ_WRITE_TOKEN) return process.env.BLOB_READ_WRITE_TOKEN;
  return Object.entries(process.env).find(
    ([name, value]) => name.endsWith("READ_WRITE_TOKEN") && value?.startsWith("vercel_blob_rw_")
  )?.[1];
}

const blobToken = process.env.R2_BUCKET ? undefined : findBlobToken();
/**
 * With R2 in use, a Blob store still connected is the old home of files
 * not moved yet: read from (and copied into R2) when R2 lacks a file,
 * never written to. See ensureStored.
 */
const legacyBlobToken = process.env.R2_BUCKET ? findBlobToken() : undefined;

/**
 * Why uploads can't work in this environment, if they can't. Serverless
 * hosts like Vercel have no writable disk, so the local backend is only
 * usable on a real server; say so plainly instead of failing mid-upload.
 */
export function storageProblem(): string | null {
  if (blobToken || r2 || !process.env.VERCEL) return null;
  return "File storage isn't set up: connect a Vercel Blob store to this project (Storage tab), then redeploy.";
}

type BlobAccess = "public" | "private";
let blobAccessCheck: Promise<BlobAccess> | null = null;
const ACCESS_MARKER = ".remixt/access-check.txt";

/**
 * A stored blob's URL read without the token: a public store hands it
 * over, a private one refuses. Null when the answer says neither.
 */
async function accessOf(url: string): Promise<BlobAccess | null> {
  try {
    const res = await fetch(url, { headers: { Range: "bytes=0-0" }, cache: "no-store" });
    void res.body?.cancel();
    if (res.ok) return "public";
    if (res.status === 401 || res.status === 403) return "private";
  } catch {
    // Unreachable just now: no answer either way.
  }
  return null;
}

/**
 * Whether the connected Blob store is public or private. It's fixed when
 * the store is created, the two need different handling, and uploading
 * with the wrong one is rejected. BLOB_ACCESS says it outright; otherwise
 * it's read off a blob already stored (`sampleUrl`, or the marker file),
 * once per server instance. Only a store with nothing in it yet is
 * probed by writing — playing a stem must never depend on a write
 * succeeding, since a store over its plan's operation limit refuses
 * writes while it still serves reads.
 */
function blobAccess(sampleUrl?: string): Promise<BlobAccess> {
  const set = process.env.BLOB_ACCESS?.trim().toLowerCase();
  if (set === "public" || set === "private") return Promise.resolve(set);
  blobAccessCheck ??= (async () => {
    if (sampleUrl) {
      const seen = await accessOf(sampleUrl);
      if (seen) return seen;
    }
    const marker = await head(ACCESS_MARKER, { token: blobToken }).catch(() => null);
    if (marker) {
      const seen = await accessOf(marker.url);
      if (seen) return seen;
    }
    const probe = (access: BlobAccess) =>
      put(ACCESS_MARKER, "ok", {
        access,
        token: blobToken,
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: "text/plain",
      });
    try {
      await probe("private");
      return "private";
    } catch {
      await probe("public");
      return "public";
    }
  })();
  blobAccessCheck.catch(() => (blobAccessCheck = null));
  return blobAccessCheck;
}

/** Largest stem accepted: 20 minutes of 192 kbps MP3 is ~29 MB. */
export const MAX_STEM_BYTES = 40 * 1024 * 1024;

const r2 = process.env.R2_BUCKET
  ? {
      bucket: process.env.R2_BUCKET,
      // R2_ENDPOINT: any other S3-compatible store (path-style URLs).
      endpoint: (process.env.R2_ENDPOINT || `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`).replace(/\/$/, ""),
      publicUrl: (process.env.R2_PUBLIC_URL ?? "").replace(/\/$/, ""),
      client: new AwsClient({
        accessKeyId: process.env.R2_ACCESS_KEY_ID ?? "",
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
        service: "s3",
        region: "auto",
      }),
    }
  : null;

/**
 * STORAGE_THROUGH_APP=1: files in R2 are always sent through this app, never
 * by a redirect to the bucket — for a server near its visitors where
 * Cloudflare is slow or filtered for them (Iran), while the server itself
 * reaches it well.
 */
const throughThisApp = !!r2 && process.env.STORAGE_THROUGH_APP === "1";

export const STORAGE_DIR = path.resolve(
  process.env.STORAGE_DIR ?? path.join(/* turbopackIgnore: true */ process.cwd(), "..", "storage")
);

const CONTENT_TYPES: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".flac": "audio/flac",
  ".ogg": "audio/ogg",
  ".aac": "audio/aac",
  ".webm": "audio/webm",
  ".opus": "audio/ogg",
  ".mp4": "audio/mp4",
  ".jpg": "image/jpeg",
  ".png": "image/png",
};

export function contentTypeFor(key: string): string {
  return CONTENT_TYPES[path.extname(key).toLowerCase()] ?? "application/octet-stream";
}

// Maps a storage key ("stems/<id>/vocals.mp3") to an absolute path, refusing
// anything that escapes STORAGE_DIR — keys reach here straight from URLs.
export function resolveKey(key: string): string | null {
  const full = path.resolve(STORAGE_DIR, key);
  const rel = path.relative(STORAGE_DIR, full);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return full;
}

/**
 * Puts bytes into R2 under `key`. Signed first, then sent with the bytes
 * themselves rather than the signed Request: a Request's body is a
 * stream, which the server's fetch (Next's) sends in chunks with no
 * length — and R2 refuses a PUT without one (411 Length Required).
 */
async function r2Put(key: string, bytes: Uint8Array<ArrayBuffer>, contentType: string): Promise<Response> {
  const signed = await r2!.client.sign(objectUrl(key), { method: "PUT", body: bytes, headers: { "Content-Type": contentType } });
  // Bytes in hand: fetch sends their length itself.
  return fetch(signed.url, { method: "PUT", headers: signed.headers, body: bytes, cache: "no-store" });
}

function objectUrl(key: string) {
  return `${r2!.endpoint}/${r2!.bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

/**
 * `relay`, when there: a route on this app that takes the same file a
 * slice at a time (see lib/uploadRelay.ts) — for a browser that can't
 * reach the store itself (it's blocked in the user's country, say).
 */
export type UploadTarget = (
  | { type: "put"; url: string; headers: Record<string, string> }
  | { type: "blob"; pathname: string; token: string; contentType: string; access: BlobAccess }
) & { relay?: string };

/**
 * How the browser should upload the file for `key`. With Blob that's a
 * client token that can only write that one path (as often as it takes),
 * with that type and up to MAX_STEM_BYTES, for an hour. With R2 it's a signed bucket URL valid for
 * an hour; locally it's `localPath`, a route on this app that checks
 * ownership and streams the body to disk.
 */
export async function createUploadTarget(
  key: string,
  localPath: string,
  maxBytes = MAX_STEM_BYTES
): Promise<UploadTarget> {
  const contentType = contentTypeFor(key);
  if (blobToken) {
    const token = await generateClientTokenFromReadWriteToken({
      token: blobToken,
      pathname: key,
      allowedContentTypes: [contentType],
      maximumSizeInBytes: maxBytes,
      validUntil: Date.now() + 60 * 60 * 1000,
      addRandomSuffix: false,
      // Uploads are retried — by the browser after a timeout, and by the
      // Blob library itself after a dropped connection — and a first try
      // may have landed even though its answer never arrived. Without
      // this, every retry after that fails with "this blob already
      // exists", and the stem (or queued song) can never be uploaded.
      allowOverwrite: true,
    });
    return { type: "blob", pathname: key, token, contentType, access: await blobAccess(), relay: localPath };
  }
  const headers = { "Content-Type": contentType };
  // On disk the "store" is this app, and so is the relay: a phone sends its
  // slices here in development exactly as it does in production.
  if (!r2) return { type: "put", url: localPath, headers, relay: localPath };
  const url = new URL(objectUrl(key));
  url.searchParams.set("X-Amz-Expires", "3600");
  const signed = await r2.client.sign(new Request(url, { method: "PUT" }), {
    aws: { signQuery: true },
  });
  return { type: "put", url: signed.url, headers, relay: localPath };
}

/**
 * A stored object's size, and its public URL when it has one (a public
 * Blob store); null if it isn't there.
 */
export async function storedObject(key: string): Promise<{ size: number; url: string | null } | null> {
  if (blobToken) {
    try {
      const blob = await head(key, { token: blobToken });
      // A private store's URLs need the secret token, so they're useless
      // to a browser — those stems are served by serveBlobRange instead.
      const isPublic = (await blobAccess(blob.url)) === "public";
      return { size: blob.size, url: isPublic ? blob.url : null };
    } catch {
      return null;
    }
  }
  const size = await storedSize(key);
  return size === null ? null : { size, url: null };
}

async function storedSize(key: string): Promise<number | null> {
  if (r2) {
    const res = await r2.client.fetch(objectUrl(key), { method: "HEAD" });
    if (!res.ok) return null;
    return Number(res.headers.get("content-length") ?? 0);
  }
  const full = resolveKey(key);
  if (!full) return null;
  try {
    const info = await stat(/* turbopackIgnore: true */ full);
    return info.isFile() ? info.size : null;
  } catch {
    return null;
  }
}

/** True when stems have to be served through this app: they live in Blob, or this server is set to (STORAGE_THROUGH_APP). */
export function servesThroughApp(key: string): boolean {
  return throughThisApp || (!!blobToken && !/^https?:\/\//.test(key));
}

/**
 * Vercel caps a function's response at 4.5 MB, and a stem is bigger, so a
 * private Blob stem is served a slice at a time: every response is a 206
 * of at most this much, and players (and lib/client/stemFetch.ts) ask for
 * the next slice themselves.
 */
const MAX_SLICE = 4 * 1024 * 1024;

export async function serveBlobRange(key: string, rangeHeader: string | null): Promise<Response> {
  let blob;
  try {
    blob = await head(key, { token: blobToken });
  } catch {
    return new Response("Not found", { status: 404 });
  }
  const size = blob.size;
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader ?? "bytes=0-");
  const start = match?.[1] ? parseInt(match[1], 10) : 0;
  const wanted = match?.[2] ? parseInt(match[2], 10) : size - 1;
  if (!match || start >= size || start > wanted) {
    return new Response("Range not satisfiable", {
      status: 416,
      headers: { "Content-Range": `bytes */${size}` },
    });
  }
  const end = Math.min(wanted, size - 1, start + MAX_SLICE - 1);

  const isPrivate = (await blobAccess(blob.url)) === "private";
  const upstream = await fetch(blob.url, {
    headers: { ...(isPrivate ? { Authorization: `Bearer ${blobToken}` } : {}), Range: `bytes=${start}-${end}` },
    cache: "no-store",
  });
  if (!upstream.ok || !upstream.body) {
    return new Response("Couldn't read the stem", { status: 502 });
  }
  return new Response(upstream.body, {
    status: 206,
    headers: {
      "Content-Type": blob.contentType || contentTypeFor(key),
      "Content-Length": String(end - start + 1),
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=86400",
    },
  });
}

/**
 * Serves a stored object through this app, a slice at a time, even where
 * it'd normally be a redirect to the store's CDN — for browsers that can't
 * reach the CDN (it's blocked in some countries). `fileUrl` is a storage
 * key or a stored object's URL.
 */
export async function serveThroughApp(fileUrl: string, rangeHeader: string | null): Promise<Response> {
  if (blobToken) return serveBlobRange(fileUrl, rangeHeader);
  if (r2) {
    const base = r2.publicUrl;
    const key = /^https?:\/\//.test(fileUrl)
      ? base && fileUrl.startsWith(`${base}/`)
        ? fileUrl.slice(base.length + 1).split("/").map(decodeURIComponent).join("/")
        : null
      : fileUrl;
    if (!key) return new Response("Not found", { status: 404 });
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader ?? "bytes=0-");
    const start = match?.[1] ? parseInt(match[1], 10) : 0;
    const wanted = match?.[2] ? parseInt(match[2], 10) : Number.MAX_SAFE_INTEGER;
    const end = Math.min(wanted, start + MAX_SLICE - 1);
    if (!(await ensureStored(key))) return new Response("Not found", { status: 404 });
    // Asked for whole, on a server with no cap on its answers: sent whole, so a picture is a plain 200.
    const whole = throughThisApp && !rangeHeader;
    const upstream = await r2.client.fetch(objectUrl(key), whole ? {} : { headers: { Range: `bytes=${start}-${end}` } });
    if (!upstream.ok || !upstream.body) return new Response("Not found", { status: upstream.status === 416 ? 416 : 404 });
    const headers = new Headers({
      "Content-Type": upstream.headers.get("content-type") ?? contentTypeFor(key),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=86400",
    });
    for (const name of ["content-length", "content-range"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  }
  return serveStorageFile(fileUrl, rangeHeader);
}

/** Keys known to be in R2 already (this server instance): no need to look again. */
const inR2 = new Set<string>();
const copying = new Map<string, Promise<boolean>>();

/** A file's bytes from the old Blob store (private or public), or null when it isn't there or the store refuses. */
/** How long the old store is left alone once it refuses (suspended, rate-limited), and a file found nowhere is taken as gone. */
export const LEGACY_REST_MS = 5 * 60 * 1000;
let legacyRestingUntil = 0;
let legacyRefusal = "";
/** Files in neither store, until when (so a page showing them doesn't look again on every view). */
const nowhere = new Map<string, number>();

/** Why the old store isn't being asked right now, or null when it may be. */
export function legacyResting(): string | null {
  return Date.now() < legacyRestingUntil ? legacyRefusal : null;
}

/** Forgets a refusal and the files found nowhere (tests; a store known to be back). */
export function forgetLegacyRefusal() {
  legacyRestingUntil = 0;
  nowhere.clear();
}

/** The old store refused (anything but "no such file"): leave it alone a while, not ask again per file. */
function legacyRefused(error: unknown) {
  legacyRestingUntil = Date.now() + LEGACY_REST_MS;
  legacyRefusal = error instanceof Error ? error.message.replace(/^Vercel Blob:\s*/, "") : "It didn't answer";
}

async function legacyBlobBytes(key: string): Promise<{ bytes: ArrayBuffer; contentType: string } | null> {
  if (legacyResting()) return null;
  const found = await head(key, { token: legacyBlobToken }).catch((error: unknown) => {
    if (!(error instanceof BlobNotFoundError)) legacyRefused(error);
    return null;
  });
  if (!found) return null;
  for (const auth of [true, false]) {
    const res = await fetch(found.url, {
      headers: auth ? { Authorization: `Bearer ${legacyBlobToken}` } : {},
      cache: "no-store",
    }).catch(() => null);
    if (res?.ok) return { bytes: await res.arrayBuffer(), contentType: found.contentType || contentTypeFor(key) };
  }
  return null;
}

/**
 * Moving from Blob to R2 without losing a song: with R2 in use and the old
 * Blob store still connected, a file R2 doesn't have yet is copied over
 * the first time it's asked for (scripts/blob-to-r2.mjs moves the rest in
 * one go). True when R2 has the file — or can't say, and the normal path
 * should answer. Free without a Blob store, or once a file is seen in R2.
 */
export async function ensureStored(key: string): Promise<boolean> {
  if (!r2 || !legacyBlobToken || /^https?:\/\//.test(key) || inR2.has(key)) return true;
  if ((nowhere.get(key) ?? 0) > Date.now()) return false;
  let pending = copying.get(key);
  if (!pending) {
    pending = (async () => {
      const there = await r2.client.fetch(objectUrl(key), { method: "HEAD" }).catch(() => null);
      if (there?.ok) return true;
      if (!there || there.status !== 404) return true;
      const old = await legacyBlobBytes(key);
      if (!old) return false;
      const put = await r2Put(key, new Uint8Array(old.bytes), old.contentType);
      return put.ok;
    })()
      .catch(() => false)
      .then((ok) => {
        if (ok) inR2.add(key);
        else {
          // Remembered a while, the oldest forgotten first if many.
          if (nowhere.size > 5000) nowhere.delete(nowhere.keys().next().value!);
          nowhere.set(key, Date.now() + LEGACY_REST_MS);
        }
        return ok;
      })
      .finally(() => copying.delete(key));
    copying.set(key, pending);
  }
  return pending;
}

/** How long a signed link to a file in a private R2 bucket works. */
export const SIGNED_URL_SECONDS = 12 * 60 * 60;

/**
 * Where a browser can fetch a stored file straight from the store, at the
 * store's speed and without passing through this app: the bucket's public
 * URL (R2_PUBLIC_URL), or else — the bucket kept private — a link signed
 * for SIGNED_URL_SECONDS, given only to someone the app has let hear it.
 * Signed as of the start of the hour, so the same file has the same link
 * for an hour and the browser's cache can keep it. Null when files come
 * through this app instead (Blob, disk, STORAGE_THROUGH_APP).
 */
export async function directUrl(key: string): Promise<string | null> {
  if (!r2 || throughThisApp) return null;
  if (r2.publicUrl) return publicUrl(key);
  const url = new URL(objectUrl(key));
  url.searchParams.set("X-Amz-Expires", String(SIGNED_URL_SECONDS));
  const hour = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
  const datetime = hour.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const signed = await r2.client.sign(new Request(url, { method: "GET" }), { aws: { signQuery: true, datetime } });
  return signed.url;
}

/** Public URL for a stored object when the backend has one (R2). */
export function publicUrl(key: string): string | null {
  if (!r2?.publicUrl) return null;
  return `${r2.publicUrl}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

// Streams a request body straight to disk (local backend only), so an
// upload never has to sit in memory. Stops at `maxBytes` and reports the
// total, so the caller can reject oversized files.
export async function writeStorageStream(
  key: string,
  body: ReadableStream<Uint8Array>,
  maxBytes: number
): Promise<number> {
  const full = resolveKey(key);
  if (!full) throw new Error(`invalid storage key: ${key}`);
  await mkdir(path.dirname(full), { recursive: true });

  const { createWriteStream } = await import("fs");
  const { pipeline } = await import("stream/promises");
  const { Transform } = await import("stream");
  let written = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      written += chunk.length;
      if (written > maxBytes) callback(new Error("too large"));
      else callback(null, chunk);
    },
  });
  try {
    await pipeline(
      Readable.fromWeb(body as never),
      limit,
      createWriteStream(/* turbopackIgnore: true */ full)
    );
  } catch (err) {
    if (written > maxBytes) return written;
    throw err;
  }
  return (await stat(/* turbopackIgnore: true */ full)).size;
}

// Serves a stored file with Range support, which the browser needs to seek
// and scrub within a stem. Local backend only; R2 serves its own ranges.
export async function serveStorageFile(
  key: string,
  rangeHeader: string | null
): Promise<Response> {
  const full = resolveKey(key);
  if (!full) return new Response("Not found", { status: 404 });

  let size: number;
  try {
    const info = await stat(/* turbopackIgnore: true */ full);
    if (!info.isFile()) return new Response("Not found", { status: 404 });
    size = info.size;
  } catch {
    return new Response("Not found", { status: 404 });
  }

  const type = contentTypeFor(key);
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader ?? "");
  if (match) {
    const start = match[1] ? parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(parseInt(match[2], 10), size - 1) : size - 1;
    if (Number.isNaN(start) || start > end || start >= size) {
      return new Response("Range not satisfiable", {
        status: 416,
        headers: { "Content-Range": `bytes */${size}` },
      });
    }
    const stream = Readable.toWeb(
      createReadStream(/* turbopackIgnore: true */ full, { start, end })
    ) as ReadableStream<Uint8Array>;
    return new Response(stream, {
      status: 206,
      headers: {
        "Content-Type": type,
        "Content-Length": String(end - start + 1),
        "Content-Range": `bytes ${start}-${end}/${size}`,
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=3600",
      },
    });
  }

  const stream = Readable.toWeb(createReadStream(/* turbopackIgnore: true */ full)) as ReadableStream<Uint8Array>;
  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": type,
      "Content-Length": String(size),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600",
    },
  });
}

// --- Files the server writes itself ------------------------------------------------
//
// A song fetched from a link (see lib/linkImport.ts) is parked under
// imports/ just long enough for the browser to download it, split it and
// throw it away, the same way it would a file from the device.

/** Stores `body` at `key`, in whichever backend is in use. */
export async function putObject(key: string, body: Buffer): Promise<void> {
  const contentType = contentTypeFor(key);
  if (blobToken) {
    await put(key, body, {
      access: await blobAccess(),
      token: blobToken,
      contentType,
      addRandomSuffix: false,
      allowOverwrite: true,
      multipart: body.length > 8 * 1024 * 1024,
    });
    return;
  }
  if (r2) {
    const res = await r2Put(key, new Uint8Array(body), contentType);
    if (!res.ok) throw new Error(`storage PUT failed (HTTP ${res.status})`);
    return;
  }
  const full = resolveKey(key);
  if (!full) throw new Error(`invalid storage key: ${key}`);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(/* turbopackIgnore: true */ full, body);
}

/** A stored object's bytes, from whichever backend is in use; null if it isn't there. */
export async function readObject(key: string): Promise<Buffer | null> {
  if (blobToken) {
    let blob;
    try {
      blob = await head(key, { token: blobToken });
    } catch {
      return null;
    }
    const isPrivate = (await blobAccess(blob.url)) === "private";
    const res = await fetch(blob.url, {
      headers: isPrivate ? { Authorization: `Bearer ${blobToken}` } : {},
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`storage GET failed (HTTP ${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }
  if (r2) {
    if (!(await ensureStored(key))) return null;
    const res = await r2.client.fetch(objectUrl(key));
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`storage GET failed (HTTP ${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }
  const full = resolveKey(key);
  if (!full) return null;
  return readFile(/* turbopackIgnore: true */ full).catch(() => null);
}

export async function deleteObject(key: string): Promise<void> {
  if (blobToken) return del(key, { token: blobToken });
  if (r2) {
    await r2.client.fetch(objectUrl(key), { method: "DELETE" });
    return;
  }
  const full = resolveKey(key);
  if (full) await rm(/* turbopackIgnore: true */ full, { force: true });
}

/**
 * Serves a stored object to the browser, with Range support: from the
 * CDN for R2 and a public Blob store (straight there, at full speed), in
 * slices through this app for a private Blob store, or from disk.
 */
export async function serveObject(
  key: string,
  rangeHeader: string | null,
  { throughApp = false }: { throughApp?: boolean } = {}
): Promise<Response> {
  if (throughApp) return serveThroughApp(key, rangeHeader);
  if (blobToken) {
    if ((await blobAccess()) === "public") {
      const stored = await storedObject(key);
      if (!stored?.url) return new Response("Not found", { status: 404 });
      return Response.redirect(stored.url, 302);
    }
    return serveBlobRange(key, rangeHeader);
  }
  if (r2) {
    if (!(await ensureStored(key))) return new Response("Not found", { status: 404 });
    const direct = await directUrl(key);
    return direct ? Response.redirect(direct, 302) : serveThroughApp(key, rangeHeader);
  }
  return serveStorageFile(key, rangeHeader);
}

export type StoredFile = { key: string; size: number; uploadedAt: Date };

/** The storage key behind what a row holds: a key already, or a Blob / R2 URL from older builds. */
export function keyOfFileUrl(fileUrl: string): string {
  if (!/^https?:\/\//.test(fileUrl)) return fileUrl;
  const base = r2?.publicUrl;
  if (base && fileUrl.startsWith(`${base}/`)) return fileUrl.slice(base.length + 1).split("/").map(decodeURIComponent).join("/");
  try {
    return new URL(fileUrl).pathname.slice(1).split("/").map(decodeURIComponent).join("/");
  } catch {
    return fileUrl;
  }
}

/** How much the store holds before its plan stops it, when known: STORAGE_LIMIT_GB, else Vercel Blob Hobby's 1 GB. */
export function storageLimitBytes(): number | null {
  const set = Number(process.env.STORAGE_LIMIT_GB);
  if (set > 0) return set * 1e9;
  // Vercel Blob Hobby's 1 GB; R2's free tier is 10 GB.
  return blobToken ? 1e9 : r2 ? 10e9 : null;
}

export function storageBackend(): "blob" | "r2" | "local" {
  return blobToken ? "blob" : r2 ? "r2" : "local";
}

function xmlText(value: string) {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/**
 * Every file in storage, for the admin's Storage tab. A Blob store is
 * listed a thousand at a time (each page is one of the plan's "advanced"
 * operations), so `max` stops a runaway listing.
 */
export async function listStoredFiles(max = 20000, prefix = ""): Promise<StoredFile[]> {
  const out: StoredFile[] = [];
  if (blobToken) {
    let cursor: string | undefined;
    do {
      const page = await list({ token: blobToken, cursor, limit: 1000, ...(prefix ? { prefix } : {}) });
      for (const b of page.blobs) out.push({ key: b.pathname, size: b.size, uploadedAt: new Date(b.uploadedAt) });
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor && out.length < max);
    return out;
  }
  if (r2) {
    let token: string | undefined;
    do {
      const url = new URL(`${r2.endpoint}/${r2.bucket}`);
      url.searchParams.set("list-type", "2");
      url.searchParams.set("max-keys", "1000");
      if (prefix) url.searchParams.set("prefix", prefix);
      if (token) url.searchParams.set("continuation-token", token);
      const res = await r2.client.fetch(url.toString());
      if (!res.ok) throw new Error(`storage LIST failed (HTTP ${res.status})`);
      const xml = await res.text();
      for (const [, item] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const key = /<Key>([\s\S]*?)<\/Key>/.exec(item)?.[1];
        if (!key) continue;
        out.push({
          key: xmlText(key),
          size: Number(/<Size>(\d+)<\/Size>/.exec(item)?.[1] ?? 0),
          uploadedAt: new Date(/<LastModified>([^<]+)<\/LastModified>/.exec(item)?.[1] ?? 0),
        });
      }
      const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
      token = truncated ? xmlText(/<NextContinuationToken>([^<]+)</.exec(xml)?.[1] ?? "") || undefined : undefined;
    } while (token && out.length < max);
    return out;
  }
  const entries = await readdir(/* turbopackIgnore: true */ STORAGE_DIR, { recursive: true, withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile() || out.length >= max) continue;
    const full = path.join(entry.parentPath, entry.name);
    const key = path.relative(STORAGE_DIR, full).split(path.sep).join("/");
    if (prefix && !key.startsWith(prefix)) continue;
    const info = await stat(/* turbopackIgnore: true */ full).catch(() => null);
    if (info) out.push({ key, size: info.size, uploadedAt: info.mtime });
  }
  return out;
}

// --- Moving from Blob to R2 (the admin's Storage tab) ------------------------

/** True when R2 is in use and an old Blob store is still connected (read only). */
export function hasLegacyBlob(): boolean {
  return !!r2 && !!legacyBlobToken;
}

/** Every file in the old Blob store. Throws what the store says when it refuses (e.g. suspended). */
export async function listLegacyBlobFiles(max = 20000): Promise<StoredFile[]> {
  if (!legacyBlobToken) return [];
  const resting = legacyResting();
  if (resting) throw new Error(`${resting} (asked again in a few minutes)`);
  const out: StoredFile[] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ token: legacyBlobToken, cursor, limit: 1000 }).catch((error: unknown) => {
      legacyRefused(error);
      throw error;
    });
    for (const b of page.blobs) out.push({ key: b.pathname, size: b.size, uploadedAt: new Date(b.uploadedAt) });
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor && out.length < max);
  return out;
}

/**
 * Copies these files from the old Blob store into R2 (see ensureStored),
 * a few at a time, stopping once `budgetMs` has run out so a request
 * never hits the function's time limit. Says how many went over and
 * which couldn't.
 */
export async function copyFromLegacyBlob(keys: string[], budgetMs: number): Promise<{ copied: number; failed: string[]; done: number }> {
  const until = Date.now() + budgetMs;
  // Listed in the old store just now: worth asking for, whatever was remembered.
  for (const key of keys) nowhere.delete(key);
  const queue = [...keys];
  let copied = 0;
  let done = 0;
  const failed: string[] = [];
  const worker = async () => {
    for (let key = queue.shift(); key !== undefined && Date.now() < until; key = queue.shift()) {
      if (await ensureStored(key)) copied++;
      else failed.push(key);
      done++;
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  forgetStoredKeys(); // the radio's view of the bucket: new files in it
  return { copied, failed, done };
}

/** Deletes files from the old Blob store (free on Vercel), a batch per call. */
export async function deleteFromLegacyBlob(keys: string[]): Promise<void> {
  if (!legacyBlobToken) return;
  for (let i = 0; i < keys.length; i += 500) await del(keys.slice(i, i + 500), { token: legacyBlobToken });
}

let keysSeen: { at: number; keys: Promise<Set<string>>; ready: Set<string> | null; loading: boolean } | null = null;
const KEYS_FRESH_MS = 2 * 60 * 1000;
/** Where every stem made since R2 lives; the only prefix the radio needs listed. */
export const STEM_PREFIX = "stems/";
/** A stem listing that runs away is stopped here (a million stems is ~250k songs). */
const STEM_KEYS_MAX = 1_000_000;

/**
 * Every stem's key in an R2 bucket (under stems/ only), listed at most
 * every two minutes per server instance: what the radio checks a song
 * against before putting it on air, so it never plays one whose files
 * aren't there (an old song not moved from Blob yet). Null with any other
 * storage, where every file a row names is taken to be there.
 *
 * Only stems/ is listed: uploads in progress (relay slices, queued songs,
 * imports) sort before it, and a whole-bucket listing that stopped at a
 * cap before reaching stems/ made every song look missing — the radio
 * went silent while people uploaded. Once a listing has come back, an old
 * one is answered at once while the next is fetched, so a listener's
 * request never waits on the bucket.
 */
export function storedKeys(): Promise<Set<string>> | null {
  if (!r2) return null;
  // (One listing at a time per server: a stale one asked for again while it's coming isn't asked for twice.)
  if (!keysSeen || (Date.now() - keysSeen.at > KEYS_FRESH_MS && !keysSeen.loading)) {
    const previous = keysSeen?.ready ?? null;
    const keys = listStoredFiles(STEM_KEYS_MAX, STEM_PREFIX).then((files) => new Set(files.map((f) => f.key)));
    const entry = { at: Date.now(), keys, ready: previous, loading: true };
    keysSeen = entry;
    keys.then(
      (set) => {
        entry.ready = set;
        entry.loading = false;
      },
      () => {
        entry.loading = false;
        // Listing failed: keep answering with the last good one, and ask again in 15 s.
        if (keysSeen === entry) keysSeen = previous ? { at: Date.now() - KEYS_FRESH_MS + 15_000, keys: Promise.resolve(previous), ready: previous, loading: false } : null;
      }
    );
    if (previous) return Promise.resolve(previous);
  }
  return keysSeen.ready ? Promise.resolve(keysSeen.ready) : keysSeen.keys;
}

/** Forget the radio's view of the bucket (new stems in it): the next check lists it again. */
export function forgetStoredKeys() {
  if (keysSeen) keysSeen.at = 0;
}

/** Deletes many stored files by key: a Blob store takes them a batch per call. */
export async function deleteObjects(keys: string[]): Promise<void> {
  if (blobToken) {
    for (let i = 0; i < keys.length; i += 500) await del(keys.slice(i, i + 500), { token: blobToken });
    return;
  }
  for (let i = 0; i < keys.length; i += 10) {
    await Promise.all(keys.slice(i, i + 10).map((key) => deleteObject(key)));
  }
}

/**
 * Deletes whatever's under `prefix` and older than `maxAgeMs` — imports
 * whose browser never came back for them, slices of relayed uploads that
 * were never joined. R2 is listed under the prefix only.
 */
export async function sweepOld(prefix: string, maxAgeMs: number): Promise<void> {
  const cutoff = Date.now() - maxAgeMs;
  if (blobToken) {
    const { blobs } = await list({ prefix, token: blobToken, limit: 1000 });
    const stale = blobs.filter((b) => b.uploadedAt.getTime() < cutoff).map((b) => b.url);
    if (stale.length) await del(stale, { token: blobToken });
    return;
  }
  if (r2) {
    // Listed by prefix, so this reads only what's under it (relay slices, imports), never the stems.
    const files = await listStoredFiles(20000, prefix);
    const stale = files.filter((f) => f.uploadedAt.getTime() < cutoff).map((f) => f.key);
    await deleteObjects(stale);
    return;
  }
  const dir = resolveKey(prefix);
  if (!dir) return;
  const entries = await readdir(/* turbopackIgnore: true */ dir, {
    recursive: true,
    withFileTypes: true,
  }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const full = path.join(entry.parentPath, entry.name);
    const info = await stat(/* turbopackIgnore: true */ full).catch(() => null);
    if (info && info.mtimeMs < cutoff) await rm(/* turbopackIgnore: true */ full, { force: true });
  }
}

/**
 * Deletes a stem's file given what's stored in stems.file_url: a storage
 * key, a Blob URL, or (from older builds) an R2 public URL. Anything
 * else — a URL outside our storage — is left alone.
 */
export async function deleteStemFile(fileUrl: string): Promise<void> {
  if (!/^https?:\/\//.test(fileUrl)) return deleteObject(fileUrl);
  if (blobToken) {
    await del(fileUrl, { token: blobToken });
    return;
  }
  const base = r2?.publicUrl;
  if (base && fileUrl.startsWith(`${base}/`)) {
    const key = fileUrl.slice(base.length + 1).split("/").map(decodeURIComponent).join("/");
    await deleteObject(key);
  }
}
