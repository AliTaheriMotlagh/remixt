// The assistant end to end, on a made-up pair of songs: what's asked, in
// English or Persian, what it does to the mix, and what it says it did.
//
//   node --import ./tests/support/register.mjs --test tests/assistant-act.test.ts

import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import { assist, bringSong, firstLook, freshMemory, putVersion, versionOn, type Memory, type Outside } from "../src/lib/client/assistant/act.ts";
import { mastered } from "../src/lib/client/assistant/mastering.ts";
import { suiting } from "../src/lib/client/assistant/songs.ts";
import { compare, useAiTrial } from "../src/lib/client/aiTrial.ts";
import type { MasterResult } from "../src/lib/client/mixEngineer.ts";
import { undo } from "../src/lib/client/studioHistory.ts";
import { DEFAULT_MASTER, useStudioStore, type LoadableStem } from "../src/lib/client/studioStore.ts";
import { studio } from "./support/mix.ts";

let ctx: ReturnType<typeof studio>;
let memory: Memory;
let outside: Outside;
const ask = (text: string) => assist(text, ctx, memory, outside);
const on = () => useAiTrial.getState().trial?.ideas.map((i) => i.id) ?? [];
const lane = (id: string) => useStudioStore.getState().lanes.find((l) => l.laneId === id)!;
const mix = () => JSON.stringify([useStudioStore.getState().lanes, useStudioStore.getState().projectBpm]);

const stem = (id: string, bpm: number, key: string | null = null): LoadableStem & { track_key: string | null } => ({ id, kind: "beat", track_title: id, artist_name: "Lib", peaks_json: "[]", track_duration: 120, track_bpm: bpm, track_key: key });

beforeEach(() => {
  ctx = studio();
  memory = freshMemory();
  outside = {
    master: async (id) => mastered({ before: { lufs: -20 }, after: { lufs: -13 }, target: { id, lufs: -14, label: "", hint: "" }, master: { ...DEFAULT_MASTER }, short: false, notes: [] } as unknown as MasterResult),
    stems: async () => [stem("near", 112), stem("far", 160), stem("same", 110), stem("stem-beat", 110)],
  };
});

describe("fixing the mix", () => {
  test("asked why, it says what's wrong and changes nothing; “yes” then fixes it", async () => {
    const before = mix();
    const why = await ask("why does it sound off?");
    assert.match(why.lines.join(" "), /110 BPM.*120 BPM/);
    assert.equal(mix(), before);
    const yes = await ask("yes");
    assert.deepEqual(on(), ["auto-good"]);
    assert.ok(yes.score && yes.score.after > yes.score.before + 30, JSON.stringify(yes.score));
  });

  test("Persian: the same, answered in Persian", async () => {
    const r = await ask("بهترش کن");
    assert.equal(r.lang, "fa");
    assert.deepEqual(on(), ["auto-good"]);
    assert.match(r.lines[0], /[؀-ۿ]/);
  });

  test("the first look says what it heard and offers the fix", () => {
    const look = firstLook(ctx.session()!, "en");
    assert.match(look.lines[0], /Night Train.*Big Room/);
    assert.ok(look.buttons.length >= 3);
    assert.deepEqual(on(), []);
  });

  test("a change that makes the parts fit much worse is said to", async () => {
    await ask("make it sound good");
    await ask("slower");
    const r = await ask("make it club but don't change the speed");
    if (r.score && r.score.after <= r.score.before - 15) assert.match(r.lines.join(" "), /fit each other less/);
  });
});

describe("small changes, and following on from them", () => {
  test("louder, a bit more, the beat too, undo that", async () => {
    await ask("make it sound good");
    await ask("vocal 3 dB louder in the chorus");
    const louder = on().find((id) => id.startsWith("ask:level:vocal"));
    assert.ok(louder);
    const more = await ask("a bit more");
    assert.match(more.lines[0], /4\.5 dB/);
    await ask("the beat too");
    assert.ok(on().some((id) => id.startsWith("ask:level:beat")));
    await ask("undo that");
    assert.ok(!on().some((id) => id.startsWith("ask:level:beat")) && on().includes(louder!) && on().includes("auto-good"));
  });

  test("undo takes back one request at a time, back to the mix as it was; redo puts it back", async () => {
    const before = mix();
    await ask("make it sound good");
    const good = mix();
    await ask("less bass");
    await ask("undo that");
    assert.equal(mix(), good);
    await ask("undo that");
    assert.equal(mix(), before);
    assert.deepEqual(on(), []);
    await ask("redo");
    assert.equal(mix(), good);
  });

  test("the bass is turned down on the beat, not the voice", async () => {
    await ask("less bass");
    assert.ok(lane("beat").fx.eqLow < 0);
    assert.equal(lane("vocal").fx.eqLow, 0);
  });

  test("the drums alone: the beat's own parts take its place first", async () => {
    const r = await ask("mute the drums before the drop");
    assert.ok(lane("beat~drums") && lane("beat~bass"));
    assert.equal(r.changes.length, 2);
  });

  test("no parts in the library: it says so, offers the split and changes nothing", async () => {
    ctx = studio({ parts: false });
    const before = mix();
    const r = await ask("mute the drums before the drop");
    assert.equal(mix(), before);
    assert.ok(r.buttons.some((b) => "open" in b.go && b.go.open === "split"));
  });

  test("a sound in one part of the song leaves the rest alone", async () => {
    await ask("make it sound good");
    const r = await ask("make the intro sound like an old radio");
    assert.match(r.lines.join(" "), /only in the intro/);
    assert.ok(on().some((id) => id.startsWith("ask:vibe-old-radio")));
    assert.equal(useStudioStore.getState().projectBpm, 120);
  });

  test("asked while the original is playing, it changes the version with the ideas on", async () => {
    await ask("make it sound good");
    compare("original");
    await ask("less bass");
    assert.equal(useAiTrial.getState().trial?.showing, "idea");
    assert.ok(on().includes("auto-good"));
  });
});

describe("whole versions", () => {
  test("three different ones, scored without touching the mix; picking one puts exactly it on", async () => {
    const before = mix();
    const r = await ask("give me 3 versions");
    assert.equal(mix(), before);
    assert.equal(r.versions.length, 3);
    assert.equal(new Set(r.versions.map((v) => v.ideas[0].id)).size, 3);
    for (const v of r.versions) {
      assert.ok(v.score > 80, `${v.id}: ${v.score}`);
      putVersion(v, ctx, memory);
      assert.ok(versionOn(v, useAiTrial.getState().trial), `${v.id}: ${on()}`);
    }
    await ask("undo that");
    assert.ok(versionOn(r.versions[1], useAiTrial.getState().trial));
  });

  test("with the beat already in its parts, too", async () => {
    await ask("mute the drums before the drop");
    assert.equal((await ask("give me 3 versions")).versions.length, 3);
  });

  test("finish it: best version, mastered, named, ready to save; keep is one undo", async () => {
    const before = mix();
    const r = await ask("finish it");
    assert.ok(on().includes("ask:master"));
    assert.match(r.lines.join(" "), /-13|−13/);
    assert.ok(r.buttons.some((b) => "name" in b.go) && r.buttons.some((b) => "open" in b.go && b.go.open === "save"));
    await ask("keep it");
    assert.equal(useAiTrial.getState().trial, null);
    assert.notEqual(mix(), before);
    undo();
    assert.equal(mix(), before);
  });

  test("finishing what's already on never makes it fit worse", async () => {
    for (const first of ["make it sound good", "make it dreamy", "make it a club remix"]) {
      ctx = studio();
      memory = freshMemory();
      await ask(first);
      const r = await ask("finish it");
      assert.ok(!r.score || r.score.after >= r.score.before, `${first}: ${JSON.stringify(r.score)}`);
      assert.ok(on().includes("ask:master"));
    }
  });

  test("a render that fails is said, not hidden", async () => {
    outside.master = async () => Promise.reject(new Error("no audio"));
    assert.match((await ask("master it")).lines.join(" "), /couldn't render/);
  });
});

describe("songs from the library", () => {
  test("nearest in speed first, nothing bent out of shape, nothing already in the mix", () => {
    const picks = suiting([stem("near", 112), stem("far", 160), stem("same", 110), stem("in", 110)], 110, null, new Set(["in"]));
    assert.deepEqual(picks.map((p) => p.stem.id), ["same", "near"]);
  });

  test("swapping one in: the new beat is in, the old one out, the voice as it was", async () => {
    const r = await ask("find a beat that fits");
    assert.equal(r.songs?.picks[0].stem.id, "same");
    await bringSong(r.songs!.picks[0].stem, r.songs!.replaces, ctx, "en");
    assert.ok(!lane("beat") && useStudioStore.getState().lanes.some((l) => l.stemId === "same"));
    assert.ok(lane("vocal"));
  });
});

describe("talking", () => {
  test("what it can't understand changes nothing and is said", async () => {
    const before = mix();
    const r = await ask("blorf the wizzle");
    assert.match(r.lines[0], /didn't get that/);
    assert.equal(mix(), before);
  });

  test("asking how is answered, not done", async () => {
    const before = mix();
    const r = await ask("how do I make the vocal louder?");
    assert.equal(mix(), before);
    assert.ok(r.lines.length > 0);
    await ask("yes");
    assert.notEqual(mix(), before);
  });

  test("an empty mix: it points to the library", async () => {
    const empty = { session: () => null, ideas: () => [], listen: async () => null };
    const r = await assist("make it sound good", empty, freshMemory());
    assert.ok(r.buttons.some((b) => "open" in b.go && b.go.open === "library"));
  });
});
