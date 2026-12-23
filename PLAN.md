# Remixt — the one plan

The only to-do list: **only what's left**. Finished work lives in git history (`git log`), not here.
Read this first in a new session, then `git status`. Before a session ends: delete what got done, add what was found.

Last cleaned: 2026-11-26 (everything finished before then was removed).

---

## 1. Money — what the owner has to do (the code is built)

Everything below is switched on from **Admin** once the account/key exists. Nothing earns until these are done.

### Before anything else

- [ ] **After the move to the shared server** (live there since 2026-12-23, `DEPLOY.md` → "On a server you share with other apps"): after a few good days, delete the old Cloudflare Worker and container. Copy the nightly backups off the server. The server has 2 GB for every app on it: 4 GB would be safer.
- [ ] **First visit to the Studio is slow on a slow line:** about 30 MB (two songs, ONNX Runtime, the beat model) before the AI is ready — 135 s measured at ~0.7 MB/s on a busy computer, 52 s the second time. Let the AI start with the Studio's own beat tracker and take the model's answer when it comes.
- [ ] **Change the admin password.** The one in use is weak (Admin now shows a red warning until it's changed). Changing it signs out every other device.
- [ ] **Your own domain** (e.g. `remixt.app`). AdSense does not approve `*.vercel.app` / `*.workers.dev` addresses, search ranking can't be moved later, and Iranian filters treat shared domains as one. Then: set `PUBLIC_BASE_URL`, add the domain to the R2 bucket's CORS, submit `/sitemap.xml` in Google Search Console and Bing.
- [ ] **Legal (decision 5).** Where Remixt is registered decides what's possible: AdSense, Stripe and PayPal don't accept publishers/merchants resident in Iran, and paying people in Iran from abroad has sanctions rules. Read `/privacy` and `/terms` (new, drafted from what the code does) and have them checked. Don't take advertiser money or pay anyone out before this.
- [ ] `SESSION_SECRET`, `ADMIN_EMAILS` set in production (the site refuses to sign anyone in without the secret).

### Ad networks (real ad money, shared with creators)

- [ ] **Google AdSense** (English-speaking traffic): apply at adsense.google.com with your domain → when approved: Ads → By ad unit → Display ad (responsive) → copy the publisher id `ca-pub-…` and the unit id → Admin → Settings → Ad networks → paste both, switch on. `/ads.txt` and the verification meta tag are written for you.
  - In AdSense → Privacy & messaging: turn on the **consent message for EEA/UK/Switzerland** (required by Google; `/privacy` already says visitors there are asked).
  - In AdSense → Blocking controls: block the categories the site never shows (gambling, dating, alcohol… — see the "Never on Remixt" list in `adRules.ts`).
- [ ] **An Iranian network** (Persian traffic; AdSense doesn't serve Iran): Yektanet or Mediaad → their panel gives a `<script src=…>` and a `<div id=…>` per position → Admin → Settings → Ad networks → "Another network": the script address and the element id; paste their `ads.txt` lines too. Persian pages then get it, English pages AdSense.
- [ ] **Each month**, when a network has paid: Admin → Ads & earnings → Ad networks → enter what it paid for that month → "Share out". It's split by each page's network views, then by the usual shares (artists 40 / remixers 30 / Remixt 22 / uploaders 5 / miners 3 on remixes), and members see it on `/earnings` after the 30-day hold. AdSense pays around the 21st for the month before, once your balance passes $100 — share each month's *finalized* amount from AdSense's Payments page.

### Plus subscriptions

- [ ] Stripe: secret key + webhook (Admin → Plans shows the webhook address). PayPal: client id/secret + webhook id. **Test with Stripe test keys and PayPal sandbox first**, then live keys.
- [ ] Admin → Settings → Plans → switch plans on (prices are there).

### Direct ads and promotions (already working)

- [ ] **Admin → Ads & earnings: follow "Set up ads, step by step" at the top** — it ticks itself from the live settings and opens the right place for each step. The one it will flag first on production: "Tell advertisers how to pay you" (Settings → How advertisers pay you).
- [ ] **The test ads you added in production:** each campaign there now says why it isn't showing. An approved ad shows only once it has money: press "Payment received" on its payment (that's what fills the budget). On 2026-11-25 the live site served one paid audio ad (radio) and no paid picture ad — the radio/site picture spots were showing Remixt's own ads.
- [ ] Then advertisers self-serve at `/advertise` (a 3-step form; each ad shows made → checked → paid → showing with the next step as a button).

### Other keys

- [ ] `RESEND_API_KEY` + `MAIL_FROM` (email confirmation, password reset — without it, nobody can reset a forgotten password).
- [ ] `OPENROUTER_API_KEY` (the site's AI) — then try a conversation in the Studio.
- [ ] R2 custom domain + `R2_PUBLIC_URL` (stems cached at Cloudflare's edge; see DEPLOY.md "Cloudflare: fast and cheap").
- [ ] `GENIUS_ACCESS_TOKEN` is set but Genius answers 403/503 from the dev machine: check the lyrics picker's Genius results from another network.

### Payouts

- [ ] Members ask; you send by hand and press "Mark sent" (Admin → Ads & earnings). Automated payouts only after the legal side is settled.

---

## 2. Checks that need a real device, an account or ears

- [ ] **Phones** (iPhone installed app + Safari tab, Android Chrome): lock the screen, switch app, go home, take a call — Studio, remix page, radio (a song change with the screen locked; unplug headphones). Remix tune-in time with nothing kept. Swipe-away is expected to stop (decision 1).
- [ ] New pieces on a real phone: Studio "With mix", remix "Before and after", DJ "Build a set", Key & tempo changer, the Feedback box (More → Send feedback — it never opened on phones before 2026-11-25), the DJ set planner `/dj/crate` (drag to reorder is desktop; phones use the arrows), the advertiser's 3-step form.
- [ ] Ears: the radio's first ad break now comes after ~3 min of listening (Admin → Settings → Audio ads → "Radio: the first break"), then every 20 min.
- [ ] **Ad spots with AdSense on** (after approval): a remix page, a tool page, the radio — the ad fills, nothing is cut off, an ad blocker shows Remixt's own ad instead, Studio/library/upload show no network ads. Also check a page reached by a link from the Studio loads fully (that's how the network can show).
- [ ] Signed in with real data in production: every page; a tagged MP3 upload shows its cover after splitting.
- [ ] Ears: each radio transition across a real song change (AutoMix's glide; iPhone's one-player handover), DJ loop points for clicks, the four clip visualizers in an exported video, a pre-roll and a radio break.
- [ ] A MIDI controller on the DJ decks.
- [ ] An Iranian listener on a VPN tries `/radio/remixt-radio`; if it fails, ask for the message under Tune in.
- [ ] Production speed: navigation timing after deploy; if the DB is Neon, use the pooled connection and turn off scale-to-zero for the main branch.

---

## 3. Code still to do

- [ ] **After the 2026-11-26 deploy, check on production:** Admin → Analytics → "Listening and songs" fills (listens, songs measured climbing as miners wait for work); the radio keeps playing while someone uploads from a phone; `BASE_URL=https://remixt.app node scripts/seo-audit.mjs` has no 30 s timeouts (the DB idle-timeout fix). (The 2026-12-04 problems export confirmed no `@context`, `radius`, `removeChild` or ORT `[object Event]` reports since.)
- [ ] **After the 2026-12-04 deploy (lighter pages, edge cache served stale while it refreshes):** Admin → Feedback & problems → "Mark all shown fixed" once it's live, so only what still happens comes back. A week later, read the new "slow", "stuck" and "no answer" reports' details: they now carry `lcp=… first-byte=… first-paint=…`, the connection (`net=3g rtt=…`) and how long a failed request took, which tells a slow server (first-byte high) from a slow phone or line (first-byte low, paint high). `curl -sI https://remixt.app/tools/vocal-remover | grep x-edge-cache` says HIT or STALE, never a wait. From Iran without a VPN, a page's tab spinner stops (the AdSense tag is taken out for IR visitors).
- [ ] **Before a big Live session (an invited artist):** measured 2026-12-05 on a copy limited like production (half a CPU, local DB): one Live session holds ~1,600 listeners comfortably (p50 24 ms, none failed) and starts failing at ~3,200 (2.5% timeouts); the radio holds 4,000 on screen, none failed. The whole site shares that one container. Before the day: (1) owner decision — `standard-2` (1 vCPU, roughly double) in `cloudflare/wrangler.jsonc` for the event (check Cloudflare's price first); (2) Neon on the *pooled* connection string and its compute not scaling to zero; (3) open the site ~5 minutes before (the container sleeps after 5 idle minutes — `sleepAfter` in `cloudflare/src/index.ts` — and the first visit wakes it); (4) a rehearsal on production with 3–4 real phones (host on the Studio, listeners on Wi-Fi and mobile data): sound in sync, chat, reactions, ending.
- [ ] Past ~3,000 in one Live session: rooms live in memory in one container, so more containers can't share the load. Next step: serve the shared part of the Live feed from the edge (one request to the container per stream per second, whatever the crowd; the per-tab part — `mine`, banned — is small), or move each room to a Durable Object.
- [ ] Radio cueing, next steps (ideas from RadioT): skip a song's silent *start* too (needs the player to start a file at an offset; today only the silent end is cut), and a peak limiter on the radio's output now that songs get a loudness gain.
- [ ] Use the stored song analysis further: the energy curve (`tracks.analysis_json.curve`) for "where to mix in/out" marks on the DJ decks and in the set planner; charts by energy/tempo; "more like this" from key + tempo + energy.
- [ ] `/admin` is slow to show (problem reports): it draws itself from `/api/admin/overview` and the Analytics tab's queries on production data: measure which is slow (time each with `EXPLAIN ANALYZE` on the production DB, read-only).
- [ ] Every page still loads ~177 kB (gzip) of JS before its own: React/Next plus the global bits (nav, feedback box, preview bar). The home page is 341 kB (its radio banner, live panel, challenge cards); the radio page 359 kB. Next candidates: the home page's client pieces below the fold, and the preview player only once something plays.
- [ ] **Intermittent stalls on remixt.app (2026-11-26):** from the dev machine about 1 request in 50 starts fast (first byte ~0.5 s) then stalls mid-body until the client gives up — edge-cached pages and container pages alike, any user agent; Cloudflare's own sites from the same machine never did (0/80). The SEO audit (Node fetch, one reused connection) loses ~6 of 53 pages to it. Check from another network (and a phone on mobile data) before blaming the zone; if it reproduces, look at the zone's HTML-rewriting features (the injected `__CF$cv$params` challenge script, Rocket Loader, Email Obfuscation) and HTTP/3. Rig: `for i in $(seq 40); do curl -s -o /dev/null -m 15 -w "%{time_total}\n" https://remixt.app/tools/vocal-remover; done | awk '$1>3'`.
- [ ] Lighthouse SEO on pages added since the last audit (`/privacy`, `/terms`, `/plus`, the newer tools) and `node scripts/seo-audit.mjs` against production.
- [ ] Phone screenshots: Admin → Feedback & problems, Admin → Ads & earnings → Ad networks, `/privacy`, `/terms`.
- [ ] `/earnings` counts network money in the balance but not in "paid views" (network views are paid per month, not per view) — show network views there too.
- [ ] **Whole site in Persian + SEO.** Plan: a proxy rewriting `/fa/<path>` to the same page with a locale header (keeping the real `/fa/tools`, `/fa/earnings`, `/fa/advertise`); `<html lang dir>` from it; a `LocaleLink` that keeps `/fa`; typed `{ en, fa }` messages per component; hreflang on every page and in the sitemap. Studio and DJ last. Read `web/.next-docs` first (proxy/middleware rules changed in this Next). Guides in Persian with it. `/privacy` and `/terms` in Persian.
- [ ] Only if a phone check shows the Studio stopping with the screen locked: live-engine MediaStream fallback.
- [ ] Before each commit: `cd web && npx tsc --noEmit && npm run lint && npm test -- --brief` (stop any `next dev` in `web/` first).

---

## 4. Decisions still open (owner)

- **1. Keep playing after the app is swiped away.** No web app can; only a native wrapper (Capacitor + background audio) can, and it needs App Store / Play Store accounts. Recommended: decide after the phone checks.
- **5. Paying money out — legal**, see section 1.

---

## 5. Roadmap — a mature music platform (each needs its own session; ✦ = owner decision)

1. Releases & rights ✦: distribution to streaming services via a partner, ISRC per release, split sheets signed by collaborators, fingerprint matching of uploads (today exact-file only).
2. Creator profiles that sell: verified artists, links-in-bio, pinned release, follower notifications, pre-save pages, artist analytics.
3. Listening: one persistent player across pages, queues/playlists, likes → personal mixes, offline for the installed app, Chromecast/AirPlay.
4. Discovery: charts by genre/country/week, editorial playlists from Admin, "because you liked", typo-tolerant search (Postgres trigram).
5. Collaboration: version history/branches, comments at a time in the mix, stem requests, a collaborators marketplace, real-time jam (WebRTC).
6. Money ✦: tips, paid stem packs / beat leasing, higher-quality downloads for Plus, automated payouts after decision 5.
7. Trust & safety: moderation queues with reasons, repeat-infringer policy, age gates for explicit tags, an audit log of admin actions.
8. Platform: native wrappers (decision 1), public API/embeds, status page and server-side error tracking, load tests at 100× traffic (analytics daily roll-ups past ~10M rows).
9. Arabic / Turkish after Persian.

---

## Notes and tools

- Live site: look and listen only; never save or delete there. Logins given in chat are not stored here.
- Deploying: every push to `main` builds on GitHub and deploys (~2 min) and then checks 16 live pages.
- Port 3000 is often another project: `curl -s localhost:3000 | head -c 300`; else `npx next dev -p 3100` and `BASE_URL=http://localhost:3100`.
- Signed in locally without a password: mint `remix_session` with `jose` (`new SignJWT({ userId }).setProtectedHeader({ alg: "HS256" }).setIssuedAt()…sign(SESSION_SECRET)`); an admin needs `ADMIN_EMAILS` to name that user's email when the dev server starts. Delete test accounts afterwards (`email LIKE '%@example.test'`).
- Isolated pages (COOP/COEP, every-core splitter, no network ads): `/studio /upload /library /dj /live /examples /storage` — one list in `web/src/lib/isolation.ts`, used by `next.config.ts` and `IsolationBoundary`.
- Rigs in `web/scripts/`: `page-audit.mjs` (every page, phone + desktop; `COOKIE=` signed in), `radio-check.mjs`, `radio-phone-check.mjs` (`PHONE=ios|android`, `ENGINE=webkit`), `radio-cache-check.mjs`, `radio-words-check.mjs`, `singer-check.mjs` (`POINT=1`, `LYRICS=1`), `dj-check.mjs`, `phone-measure.mjs`, `phone-upload.mjs`, `preview-play.mjs`, `ai-drive.mjs` + `measure-wav.mjs`, `heavy-play.mjs`, `seo-audit.mjs`, `shot.mjs`.
- Load test (never against remixt.app): build the Docker image, run it with `--cpus=0.5 --memory=4g -p 3300:3000` and `DATABASE_URL` on a copy of the test DB, then `node scripts/load-test.mjs live|radio|pages 800,1600,3200` (`HOST_COOKIE=remix_session=…` for Live, `STEP_S=40`). The first step after a fresh start includes warming up. One machine runs out of sockets past ~4,000 simulated listeners.
- Cheap tests: `npm test -- --unit --brief` (no server); one file: `node --import ./tests/support/register.mjs --test tests/<name>.test.ts`.
- New network problems: add a case to `tests/upload-sim.test.ts` with `tests/support/line.ts`.
- 3 lint errors are old, in vendored files under `public/`.
