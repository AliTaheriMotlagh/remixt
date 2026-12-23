// Telling visitors in Iran from the rest by address (lib/country.ts).
//
//   node --import ./tests/support/register.mjs --test tests/country.test.ts

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { countryOf, isIranian } from "../src/lib/country.ts";

describe("which country a visitor is in", () => {
  test("addresses registered in Iran", () => {
    // Mobile Telecom, Iran's telecom company, a data centre — and the very edges of a range (2.144.0.0/14).
    for (const ip of ["5.112.10.20", "2.176.0.1", "185.143.232.10", "2.144.0.0", "2.147.255.255", "::ffff:5.112.10.20", " 5.112.10.20 "]) assert.equal(isIranian(ip), true, ip);
  });

  test("addresses elsewhere, and things that aren't addresses", () => {
    for (const ip of ["8.8.8.8", "1.1.1.1", "2.143.255.255", "2.148.0.0", "0.0.0.0", "255.255.255.255", "192.168.1.1", "66.249.66.1", "2001:4860:4860::8888", "999.1.1.1", "unknown", "", null, undefined])
      assert.equal(isIranian(ip), false, String(ip));
  });

  test("what the host's edge says comes first; the address is only asked when it says nothing", () => {
    const of = (h: Record<string, string>) => countryOf(new Headers(h));
    assert.equal(of({ "cf-ipcountry": "DE", "x-real-ip": "5.112.10.20" }), "DE");
    assert.equal(of({ "x-vercel-ip-country": "ir" }), "IR");
    assert.equal(of({ "x-real-ip": "5.112.10.20" }), "IR");
    assert.equal(of({ "x-forwarded-for": "5.112.10.20, 10.0.0.1" }), "IR");
    assert.equal(of({ "x-real-ip": "8.8.8.8" }), "");
    assert.equal(of({}), "");
  });
});
