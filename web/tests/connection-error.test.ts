import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { isConnectionError } from "../src/lib/client/connection";

describe("a page that failed for a dropped connection, not a bug", () => {
  test("each browser's words for a request that didn't arrive", () => {
    assert.ok(isConnectionError(new TypeError("Load failed"))); // Safari
    assert.ok(isConnectionError(new TypeError("Failed to fetch"))); // Chrome
    assert.ok(isConnectionError(new TypeError("NetworkError when attempting to fetch resource."))); // Firefox
  });
  test("a piece of the page's code that didn't arrive", () => {
    assert.ok(isConnectionError(Object.assign(new Error("Loading chunk 123 failed."), { name: "ChunkLoadError" })));
    assert.ok(isConnectionError(new Error("Failed to load chunk /_next/static/chunks/abc.js")));
    assert.ok(isConnectionError(new TypeError("Importing a module script failed.")));
  });
  test("real errors are still errors", () => {
    assert.equal(isConnectionError(new TypeError("Cannot read properties of undefined (reading 'id')")), false);
    assert.equal(isConnectionError(new Error("Minified React error #418")), false);
    assert.equal(isConnectionError(null), false);
  });
});
