// STORAGE_THROUGH_APP=1: files in R2 come through this app, never by a
// redirect to Cloudflare, which is slow or filtered for some visitors.
//
//   node --import ./tests/support/register.mjs --test tests/storage-through-app.test.ts

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";

const FILE = Buffer.alloc(6 * 1024 * 1024, 7);
let storage: typeof import("../src/lib/storage.ts");
let bucket: Server;

before(async () => {
  bucket = createServer((req, res) => {
    if (req.url!.includes("missing")) return void res.writeHead(404).end();
    const range = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? "");
    if (!range) return void res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": FILE.length }).end(req.method === "HEAD" ? undefined : FILE);
    const [start, end] = [Number(range[1]), Math.min(Number(range[2]), FILE.length - 1)];
    res.writeHead(206, { "Content-Type": "audio/mpeg", "Content-Length": end - start + 1, "Content-Range": `bytes ${start}-${end}/${FILE.length}` }).end(FILE.subarray(start, end + 1));
  });
  await new Promise<void>((done) => bucket.listen(0, "127.0.0.1", done));
  Object.assign(process.env, {
    R2_BUCKET: "bkt",
    R2_ENDPOINT: `http://127.0.0.1:${(bucket.address() as AddressInfo).port}`,
    R2_ACCESS_KEY_ID: "AKIDEXAMPLE",
    R2_SECRET_ACCESS_KEY: "secret",
    R2_PUBLIC_URL: "https://cdn.example.com",
    STORAGE_THROUGH_APP: "1",
  });
  delete process.env.BLOB_READ_WRITE_TOKEN;
  storage = await import("../src/lib/storage.ts");
});
after(() => bucket.close());

describe("files sent through this app", () => {
  test("never a link to the store", async () => {
    assert.equal(await storage.directUrl("stems/x/beat.mp3"), null);
    assert.ok(storage.servesThroughApp("stems/x/beat.mp3"));
  });

  test("a picture comes whole, as a plain 200", async () => {
    const res = await storage.serveObject("covers/a.jpg", null);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("location"), null);
    assert.equal((await res.arrayBuffer()).byteLength, FILE.length);
  });

  test("a player's range is answered with that range", async () => {
    const res = await storage.serveObject("stems/x/beat.mp3", "bytes=100-199");
    assert.equal(res.status, 206);
    assert.equal(res.headers.get("content-range"), `bytes 100-199/${FILE.length}`);
    assert.equal((await res.arrayBuffer()).byteLength, 100);
  });

  test("a stem from an older build, kept as its public address, too", async () => {
    assert.equal((await storage.serveThroughApp("https://cdn.example.com/stems/x/beat.mp3", "bytes=0-9")).status, 206);
  });

  test("a file that isn't there is a 404", async () => {
    assert.equal((await storage.serveObject("covers/missing.jpg", null)).status, 404);
  });
});
