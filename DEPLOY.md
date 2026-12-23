# Deploying Remixt 

Songs are split into vocals and beat **in the listener's browser**, so the
server only handles accounts, the library and remixes. Four setups:

- **[Free on Vercel](#free-on-vercel-with-neon-and-vercel-blob)**
  (recommended): the app, the database (Neon) and the stems (Vercel Blob)
  are all created and managed from one Vercel dashboard. No card, no
  server to look after.
- **[Free, one server](#free-all-in-one-place-oracle-cloud)**: one Docker
  container on Oracle Cloud's Always Free server. Needs a card Oracle
  accepts.
- **[Any other server](#your-own-server-docker)**: the same Docker image
  on any VPS.
- **[A server you share with other apps](#on-a-server-you-share-with-other-apps)**:
  next to them, behind the Caddy that's already there. **remixt.app is set
  up this way.**

## How the splitting works (and what it costs visitors)

The first time someone signs in, their browser downloads the song splitter
once: the Demucs model (~172 MB, from Hugging Face) and its runtime (~28
MB, from this app). A progress pill in the corner shows it. It's then kept
in the browser's cache, so later visits get it from disk in a few seconds.

When they upload a song, it's split on their device:

- about 1–2 minutes on a GPU (WebGPU: current Chrome and Edge, Safari 26+),
- several minutes on the CPU otherwise.

The original file never leaves their device; only the two MP3 stems are
uploaded.

On phones and tablets (iPhone, iPad, Android) the splitter isn't
preloaded. It loads when a song is picked and is unloaded again
afterwards, because iOS reloads a tab that holds too much memory. Songs
there can be up to 10 minutes (15 on a computer), and the screen is kept
awake while a song is split.

### Songs from a link

The Upload page also takes a link (YouTube, SoundCloud, Bandcamp, Vimeo, a
direct MP3 URL, and
[many more sites](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md)).
The server fetches the audio with [yt-dlp](https://github.com/yt-dlp/yt-dlp)
and keeps it in storage under `imports/` for a moment. The browser
downloads it, splits it like any other file, and deletes it. Leftovers
older than an hour are swept away. (On R2, add a lifecycle rule that
expires `imports/` after a day.)

`npm run build` downloads the latest yt-dlp for the build machine into
`web/bin/`, and it ships with the `/api/import` function. There's nothing
to install, on Vercel or in Docker.

**YouTube often blocks downloads from cloud servers** (Vercel, Oracle and
other data centres) with *"Sign in to confirm you're not a bot"*. So
YouTube links are turned off by default: the Upload page says so as soon
as one is pasted and suggests uploading the file instead. Other sites
usually work. Setting either of these environment variables turns YouTube
links back on:

| Variable | Meaning |
| --- | --- |
| `YTDLP_PROXY` | e.g. `http://user:pass@host:port`: fetch through a residential proxy. |
| `YTDLP_COOKIES` | The contents of a `cookies.txt` (Netscape format) exported from a browser signed in to YouTube. Use a throwaway account. |
| `YTDLP_PATH` | Use an installed yt-dlp instead of the downloaded one. |

Only let people import what they have the right to use; see
[Before you open it to the public](#before-you-open-it-to-the-public).

### Lyrics from Genius (optional)

The Studio's lyrics search uses LRCLIB, which needs no setup. To also list
matching songs from Genius, set `GENIUS_ACCESS_TOKEN` to a client access
token from [genius.com/api-clients](https://genius.com/api-clients).
Without it, people can still paste a Genius link or embed code. Genius
usually refuses to let servers read its pages, so the Studio then asks
them to copy the words by hand and paste them; the words still get their
times from LRCLIB when it has the song.

### Iranian music sites (optional)

The lyrics search and the Vocalist's "Find a song" tab also search Iranian
music sites through their WordPress search API — beatmastering.ir,
rozmusic.com, upmusics.com, musicfeed.ir, nicmusic.net and nex1music.ir by
default — for a song's words and its MP3. Set `MUSIC_SITES` to a
comma-separated list of hosts to ask others instead. A site that's down or
blocks the server just adds nothing. Many `.ir` sites can't be reached
from servers outside Iran (and some only from inside it), so which ones
answer depends on where the app is hosted.

---

## Free on Vercel, with Neon and Vercel Blob

Everything is set up from the Vercel dashboard: Vercel runs the app, and
from its **Storage** tab you add a Neon Postgres database and a Blob store
for the stems. Vercel fills in their connection settings for you. You need
a GitHub account and about 20 minutes, **no credit card**.

Free-tier limits at the time of writing (check the providers' pricing
pages):

| Part | Free allowance |
| --- | --- |
| Vercel Hobby (the app) | 100 GB bandwidth/month, **non-commercial use only** |
| Neon Free (database) | 0.5 GB, plenty for accounts, tracks and remixes |
| Vercel Blob (stems) | 1 GB stored, 10 GB downloaded/month |

When a free limit runs out, the feature pauses until the month resets.
Nothing is billed. With 128 kbps stems (step 3) a 4-minute song takes ~7.7
MB, so 1 GB holds roughly **130 songs**.

### 1. Put the code on GitHub

Create a repository on GitHub (private is fine) and push the project:

```bash
cd ~/Desktop/code
git remote add origin https://github.com/<you>/remixt.git
git push -u origin main
```

### 2. Create the Vercel project

1. Sign up at [vercel.com](https://vercel.com) with **Continue with
   GitHub**, and choose the **Hobby** plan.
2. **Add New… → Project**, then **Import** your `remixt` repository. (If it
   isn't listed, click *Adjust GitHub App Permissions* and give Vercel
   access to it.)
3. **Root Directory → Edit → `web`**. The framework shows as Next.js.
4. Open **Environment Variables** and add:

   | Name | Value |
   | --- | --- |
   | `SESSION_SECRET` | a long random string (run `openssl rand -base64 48` in Terminal) |
   | `ADMIN_EMAILS` | your email (comma-separate several). These accounts get the **Admin** page for managing users, songs and remixes |

5. Click **Deploy**. It builds and goes live at
   `https://<project>.vercel.app`, but it can't sign anyone in yet, because
   there's no database. That's the next step.

### 3. Add the database (Neon)

1. In the project, open the **Storage** tab → **Create Database** →
   **Neon** (Serverless Postgres) → accept, choose the **Free** plan and a
   region near you (the same one you'll use for functions in step 5).
2. **Connect** it to the project, with all environments ticked. Vercel adds
   `DATABASE_URL` (pooled; the app uses this one) and
   `DATABASE_URL_UNPOOLED` to the project's environment variables.
3. Create the tables. Open the new database from the Storage tab, click
   **Open in Neon Console**, go to the **SQL Editor**, paste the whole of
   [`web/scripts/schema.sql`](web/scripts/schema.sql), and click **Run**.

   (Or from Terminal: copy `DATABASE_URL_UNPOOLED` from Vercel's
   environment variables and run
   `cd web && DATABASE_URL='<that value>' node scripts/migrate.mjs`.)

### 4. Add stem storage (Vercel Blob)

1. **Storage** tab → **Create Database** → **Blob**. Name it `stems`.
   Either access mode works. **Public** is a little more efficient, because
   players stream straight from Blob's CDN. With **Private**, the app
   streams stems itself, 4 MB at a time, and nobody can fetch them without
   going through the app.
2. **Connect** it to the project, with Production, Preview and Development
   ticked. Vercel adds `BLOB_READ_WRITE_TOKEN`; the app sees it, works out
   whether the store is public or private, and stores stems there.
   (Optionally set `BLOB_ACCESS` to `public` or `private` to say it
   outright.) Watch the store's **Usage** on the Hobby plan: once it's
   over its monthly operation limit, Blob refuses uploads, so new songs,
   takes and covers can't be saved until the month resets or the plan
   changes.

### 5. Redeploy and finish

1. **Deployments** tab → the latest deployment's **⋯** menu → **Redeploy**.
   Environment variables only apply to new deployments.
2. **Settings → Functions → Function Region**: pick the region your Neon
   database is in. Every page queries the database, so this makes the site
   noticeably faster.

### 6. Try it

Open `https://<project>.vercel.app`, sign up, and go to **Upload**:

- The corner shows the song splitter downloading, once (~209 MB).
- Pick a song; the box shows reading → separating → encoding → uploading.
- The track appears as **Ready**, and its stems are usable in the Studio.

From now on, every `git push` to `main` redeploys the site by itself.

### Optional

- **Your own domain**: Settings → Domains.
- **Serve the model yourself** if Hugging Face is slow or blocked for your
  users: put `htdemucs_embedded.onnx` (from
  [huggingface.co/timcsy/demucs-web-onnx](https://huggingface.co/timcsy/demucs-web-onnx))
  somewhere public and set `NEXT_PUBLIC_DEMUCS_MODEL_URL` to it. (It's 172
  MB, so it doesn't fit Blob's free tier comfortably.)
- **Serve ONNX Runtime from a CDN**: set `NEXT_PUBLIC_ORT_BASE_URL` to
  `https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/`. That moves the
  28 MB runtime off Vercel's bandwidth.
- **Cloudflare R2 instead of Blob** (10 GB free, downloads always free;
  Cloudflare may ask for a payment method on file): create a **private**
  bucket (no public access), this CORS policy (bucket → Settings → CORS
  Policy; your site's address as the origin), and an Account API token
  with Object Read & Write on that bucket:

  ```json
  [{ "AllowedOrigins": ["https://<project>.vercel.app"],
     "AllowedMethods": ["GET", "HEAD", "PUT"],
     "AllowedHeaders": ["Content-Type", "Range"],
     "ExposeHeaders": ["Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Content-Type"],
     "MaxAgeSeconds": 3600 }]
  ```

  Then set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and
  `R2_BUCKET`, and redeploy. When `R2_BUCKET` is set, it takes priority
  over Blob. Add lifecycle rules that delete `imports/` and `relay/` after
  a day.

  The bucket stays private: once the app has checked someone may hear a
  stem, it sends their browser a link to it signed for 12 hours, so the
  audio comes straight from Cloudflare, at its speed and at no cost,
  while a private take's address is useless to anyone else a day later.
  (`R2_PUBLIC_URL` instead makes stems plain public URLs on a custom
  domain; Cloudflare says the `r2.dev` address isn't for production.)

  Where Cloudflare can't be reached (Iran filters its addresses from time
  to time), the browser gives up on it within 8 seconds and gets files
  through the app instead, and remembers that for a day. Those downloads
  then count against Vercel's bandwidth (100 GB a month on Hobby).
  Uploads fall back the same way.

  **Moving from Blob to R2 without losing songs:** keep the Blob store
  connected and add the `R2_*` variables. New files go to R2 only; a file
  R2 doesn't have yet is copied over from Blob the first time it's
  played. To move everything at once, put `BLOB_READ_WRITE_TOKEN` and the
  `R2_*` values in `web/.env.migrate` and run
  `node --env-file=.env.migrate scripts/blob-to-r2.mjs` (add `--dry-run`
  first to see what it would copy; it's safe to run again). Once it
  reports every file in R2, disconnect the Blob store. A suspended Blob
  store can't be read at all (not even one file at a time): wait for
  Vercel to lift it, or give the old songs up — Admin → Storage → **Start
  fresh** removes every song whose audio isn't in R2 (it shows what would
  go first), then delete `BLOB_READ_WRITE_TOKEN` from the project and
  redeploy.
- `NEXT_PUBLIC_…` variables are baked in when the site is built, so
  redeploy after changing them.

### Running locally against the same database and storage

In the project folder: `npx vercel link`, then `npx vercel env pull
web/.env.local`, then `npm run dev` in `web/`. With no Blob or R2 variables,
the app stores stems on local disk under `storage/` instead.

---

## Free, all in one place: Oracle Cloud

Oracle's Always Free tier includes an ARM server with up to 4 CPU cores,
24 GB of RAM and 200 GB of disk, free with no time limit. That's far more
than Remixt needs. Everything runs in one container on it: the app,
Postgres, the stems on disk, and Caddy for HTTPS.

What you need: a card for Oracle's identity check (it isn't charged), and
about 45 minutes.

### 1. Create the account

Sign up at [oracle.com/cloud/free](https://www.oracle.com/cloud/free/).
**Pick your home region carefully**: Always Free servers can only be
created there, and you can't change it later. Choose one near your users.

### 2. Create the server

1. **Compute → Instances → Create instance.**
2. **Image**: Canonical Ubuntu 24.04.
3. **Shape → Change shape → Ampere → VM.Standard.A1.Flex**: 2 OCPUs and
   12 GB of memory is plenty (anything up to 4 / 24 stays free).
4. **SSH keys**: *Generate a key pair for me*, and **download the private
   key**. You can't get it again.
5. **Create.** If it says *Out of capacity*, try another availability
   domain in the same form, or try again later. Free ARM capacity is often
   busy.
6. Copy the instance's **Public IP address**.

### 3. Open ports 80 and 443

Two firewalls need opening, Oracle's and Ubuntu's:

1. On the instance page: **Subnet → Security → Default Security List → Add
   Ingress Rules**. Source CIDR `0.0.0.0/0`, TCP, destination port `80`.
   Add a second rule the same way for `443`.
2. SSH in (on Mac/Linux; the key file is the one you downloaded):

   ```bash
   chmod 600 ~/Downloads/ssh-key-*.key
   ssh -i ~/Downloads/ssh-key-*.key ubuntu@<PUBLIC_IP>
   ```

   Then open the ports in Ubuntu's own firewall, which Oracle's images ship
   with everything but SSH blocked:

   ```bash
   sudo iptables -I INPUT 6 -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT 6 -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save
   ```

### 4. Get a free domain name

HTTPS needs a name, not just an IP. Go to [duckdns.org](https://www.duckdns.org),
sign in, create a subdomain (e.g. `myremixt`), and set its IP to the server's
public IP. You get `myremixt.duckdns.org`. (If you own a domain, point an `A`
record at the IP instead.)

### 5. Install Docker and start Remixt

Still on the server:

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu && exit
```

SSH back in (so the group change applies), fetch the code, build, and run:

```bash
git clone https://github.com/<you>/remixt.git && cd remixt
docker build --build-arg PUBLIC_BASE_URL=https://myremixt.duckdns.org -t remixt .
docker run -d --name remixt --restart unless-stopped \
  -p 80:80 -p 443:443 \
  -e DOMAIN=myremixt.duckdns.org \
  -v remixt-data:/data \
  remixt
```

`PUBLIC_BASE_URL` is baked into the prerendered `sitemap.xml` and
`robots.txt`, so pass your real address here; without it those files point
at `localhost` and search engines can't use them.

(For a private GitHub repo, `git clone` asks for a username and a
[personal access token](https://github.com/settings/tokens) as the
password. Or skip GitHub: your Mac is ARM too, so an image built there runs
as-is. Use `docker build -t remixt .` locally, then
`docker save remixt | gzip | ssh -i <key> ubuntu@<IP> 'gunzip | docker load'`.)

Open `https://myremixt.duckdns.org`. The first start takes a few seconds
to set up the database and get the certificate; `docker logs -f remixt`
shows it.

### 6. Keep it running

- **Oracle reclaims idle free servers** (CPU mostly idle for a week). To
  stop that, upgrade the account to **Pay As You Go** (Billing → Upgrade).
  It stays $0 as long as you stay within the Always Free limits. Otherwise,
  just keep an eye on the email Oracle sends first.
- **Updates**: `git pull && docker build -t remixt . && docker rm -f remixt`,
  then the same `docker run` as above. Data lives in the `remixt-data`
  volume and survives.
- **Backups**: see [Updating and backups](#updating-and-backups). Copy them
  off the server. Oracle's free tier also includes 20 GB of Object Storage
  you can use for this.

---

## Your own server (Docker)

`Dockerfile` at the repo root builds one image with the app, Postgres and
Caddy for automatic HTTPS. Everything that must survive an update (the
database, the stems, the session secret, TLS certificates) lives in one
volume at `/data`.

Any small Linux server works now that nothing heavy runs on it: 1 CPU and
1 GB of RAM is plenty. Oracle Cloud's Always Free ARM server is more than
enough, and so is the cheapest VPS anywhere.

```bash
docker build -t remixt .

docker run -d --name remixt --restart unless-stopped \
  -p 80:80 -p 443:443 \
  -e DOMAIN=remix.example.com \
  -v remixt-data:/data \
  remixt
```

Point the domain's `A` record at the server first (in Cloudflare: **DNS
only**, grey cloud, for the first start so Caddy can get its certificate).
No domain? A free [DuckDNS](https://www.duckdns.org) name works:
`-e DOMAIN=yourname.duckdns.org`.

You can also use R2 for the stems here: pass the same `R2_*` variables with
`-e`. Otherwise stems are stored in the volume.

### On a server you share with other apps

`./scripts/server-deploy.sh` from your own machine (needs Docker there). It
builds the app for the server, copies over only what changed and starts it
in `~/remixt` as its own Docker Compose stack: the app, its own Postgres
and a nightly backup. Nothing of the other apps is touched except one file
of its own in the shared Caddy's `sites/` folder. A version that doesn't
answer is rolled back to the one before.

`.env.server` at the repo root (never committed):

```
SERVER_SSH=root@<server-ip>
SERVER_SSH_KEY_FILE=~/.ssh/<key>.pem
SITE_DOMAIN=remixt.app
```

- **Domain:** two `A` records, `remixt.app` and `www`, to the server's
  address, **DNS only** (grey cloud) so Caddy can get its certificate.
  `CLOUDFLARE_API_TOKEN=… ./scripts/server-dns.sh --check` shows what would
  change; without `--check` it does it.
  Or from GitHub, with the repo's own token: **Actions → Point the domain →
  Run workflow**, which also says whether the server answers from abroad.
- **Not GitHub Pages:** it only serves plain files. Remixt needs a running
  server and a database (accounts, library, saved remixes, Live, radio), and
  response headers Pages can't send, which the song splitter needs.
- **Before the domain points there**, look at it with
  `curl --resolve remixt.app:443:<server-ip> https://remixt.app/`.
- **Songs and stems** stay in R2 (free up to 10 GB, no charge for downloads).
  Where Cloudflare is slow for the visitors but not for the server (Iran), put
  `STORAGE_THROUGH_APP=1` in `.env.server`: sound and pictures then come from
  this server, never from `cdn.…`.
- **Backups** are kept on the same server: copy them somewhere else now and
  then.
- **From a server in Iran**, Claude, OpenRouter and YouTube don't answer:
  the built-in assistant works, the AI chat and links from YouTube don't.
- **The Cloudflare workflow** (`.github/workflows/deploy-cloudflare.yml`)
  runs only by hand: it would start the paid container and take the domain
  back.

### Through a Cloudflare Tunnel instead (no open ports)

1. Get your domain onto Cloudflare.
2. **Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared**.
   Copy the token.
3. Run the app on localhost only, with no `DOMAIN`:

   ```bash
   docker run -d --name remixt --restart unless-stopped \
     -p 127.0.0.1:3000:3000 -v remixt-data:/data remixt
   docker run -d --name cloudflared --restart unless-stopped --network host \
     cloudflare/cloudflared:latest tunnel --no-autoupdate run --token <TOKEN>
   ```

   If outbound UDP is blocked, add `--protocol http2` after `run`.
4. In the tunnel, add a **public hostname**: `remix.example.com` → `HTTP` →
   `localhost:3000`.

### Building on a Mac for a different server

Apple Silicon builds `arm64`. For an `amd64` server:

```bash
docker buildx build --platform linux/amd64 -t remixt --load .
docker save remixt | gzip | ssh root@your-server 'gunzip | docker load'
```

### Options

| Variable | Default | Meaning |
| --- | --- | --- |
| `DOMAIN` | *(unset)* | Serve HTTPS on 80/443 for this hostname via Caddy. Unset: plain HTTP on 3000. |
| `DATABASE_URL` | *(embedded)* | Use an external Postgres instead of the built-in one. |
| `SESSION_SECRET` | *(generated)* | Generated once into `/data/session_secret` if unset. |
| `R2_*` | *(unset)* | Store stems in R2 instead of the volume (see the free setup). |
| `COOKIE_SECURE` | `true` | `false` only to try it over plain HTTP. Sign-in fails otherwise. |
| `ADMIN_EMAILS` | *(unset)* | Comma-separated emails of accounts that get the Admin page (`/admin`). |
| `PUBLIC_BASE_URL` | *(unset)* | The site's address, e.g. `https://remix.example.com`, so shared links show their preview image. Not needed on Vercel. |
| `AI_KEY_SECRET` | *(from `SESSION_SECRET`)* | Encrypts the Anthropic API keys people save for the AI co-producer. Set it so changing `SESSION_SECRET` doesn't make saved keys unreadable. |
| `NEXT_PUBLIC_BEAT_MODEL_URL` | *(beat-this-rs on GitHub)* | Where browsers download the ~10 MB beat-tracking model from — host a copy yourself to not depend on GitHub. It needs CORS (`Access-Control-Allow-Origin: *`). |

#### The AI co-producer

The Studio's **Ask AI** tab is an AI working in the person's mix with the
same tools as the AI producer. It runs on **each person's own key** — the
site doesn't pay for it: an Anthropic key
([console.anthropic.com](https://console.anthropic.com/settings/keys)) for
Claude, and/or an OpenRouter key ([openrouter.ai/keys](https://openrouter.ai/keys))
for Claude or any other model OpenRouter carries that can use tools. They
choose to keep each key on their account (encrypted with `AI_KEY_SECRET`,
see `web/src/lib/aiKeys.ts`) or in their browser only. OpenRouter is called
from the server (`web/src/lib/openrouter.ts`), never from the browser. The
table for saved keys is created on first use (and by `node scripts/migrate.mjs`).

Without a key, the tab is **Quick help**: it understands common requests
(in English and Persian) and carries them out with the Studio's own tools,
in the browser — free, nothing to set up.

**Optional: a free AI for everyone.** Set `AI_SHARED_ANTHROPIC_KEY` and
signed-in people with no key of their own can talk to Claude on the site's
key, a number of questions a day each. The site pays for every one of those
calls, so it's off unless set:

| Variable | Default | Meaning |
| --- | --- | --- |
| `AI_SHARED_ANTHROPIC_KEY` | *(unset: off)* | The site's Anthropic key for the free questions. Never sent to browsers. |
| `AI_SHARED_MODEL` | `claude-opus-5-5` | The model the free questions use: `claude-opus-5-5`, `claude-sonnet-5-5` or `claude-haiku-5-5` (cheaper per question). |
| `AI_SHARED_DAILY_QUESTIONS` | `20` | Questions per person per day. A question can take several requests while the co-producer uses its tools; those are capped too (13 a day for every question allowed), so no one can run up a bill. |

Usage is counted per person per day in `ai_shared_usage` (created on first
use, and in `scripts/schema.sql`); a call that fails on Anthropic's side
doesn't use a question up (`web/src/lib/aiShared.ts`).

### Updating and backups

```bash
git pull && docker build -t remixt . && docker rm -f remixt
docker run -d --name remixt ...        # same command as before
```

The schema is applied on every start and is idempotent.

```bash
docker exec remixt pg_dump -h 127.0.0.1 -U postgres remixt | gzip > remixt-db-$(date +%F).sql.gz
docker run --rm -v remixt-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/remixt-storage-$(date +%F).tgz -C /data storage
```

---

## Before you open it to the public

- **Copyright.** People will upload commercial songs and publish remixes.
  Have terms of use and a takedown contact before launch. For a beta,
  consider invite-only sign-up or private remixes by default.
- **Anyone can sign up** and use your storage. There's no per-user quota
  yet.
- **Vercel's free plan is non-commercial.** Move to Pro, or to the Docker
  setup, before charging money.

## Cloudflare: fast and cheap (checked against Cloudflare's pricing, Nov 2026)

What costs money, and what the repo already does about it:

| Piece | Free / included | Paid beyond | What keeps it low |
|---|---|---|---|
| Workers Paid plan | — | $5/month (needed for Containers) | — |
| Container memory | 25 GiB-hours/month | $0.0000025 per GiB-second | **Billed every second it's awake.** `standard-1` (4 GiB) awake all month ≈ $26 extra. The Worker now serves hashed build files, fonts, pictures and sounds from Cloudflare's edge cache, so they don't wake the container, and it sleeps after **20 min** with no request (`sleepAfter` in `cloudflare/src/index.ts`). |
| Container CPU | 375 vCPU-minutes/month | $0.00002 per vCPU-second, *used* CPU only | Splitting happens in visitors' browsers, not here. |
| R2 storage | 10 GB-month | $0.015/GB-month | Stems are VBR MP3 (`mp3Xing.ts`); Admin → Storage → Start fresh / Clean up removes what nothing uses. |
| R2 reads (Class B) | 10 M/month | $0.36/million | Serve stems through a **custom domain** (below): cache hits never reach the bucket. |
| R2 egress | Free | Free | — |

Steps for the owner (dashboard, once):
1. **R2 custom domain** — R2 → the bucket → Settings → Custom domains → `cdn.remixt.app`. Then set `R2_PUBLIC_URL=https://cdn.remixt.app` (`wrangler secret put R2_PUBLIC_URL`). Stems then come from the edge near each listener (faster over VPNs) and repeat plays cost nothing.
2. **Cache rule for the CDN** — Caching → Cache Rules → "hostname equals cdn.remixt.app" → Eligible for cache, Edge TTL 1 month, Browser TTL 1 year (stem files never change at their address).
3. **R2 CORS** — `cloudflare/r2-cors.json` lists the site's origins; `deploy.sh` applies it. Add any new domain there.
4. **Speed** — Speed → Optimization: turn on HTTP/3, 0-RTT, Early Hints and Brotli (all free). Leave Rocket Loader **off** (it breaks the app's scripts).
5. **Smaller container (optional, saves most)** — `instance_type: "basic"` (1 GiB) would cut memory cost by ¾. Try it on a quiet day: link imports (yt-dlp + ffmpeg) are the hungriest part; if the container restarts under load, go back to `standard-1`.
6. **Neon** — use the direct host in `DATABASE_URL` (see `deploy.sh`), and keep Neon's own scale-to-zero on for a small bill.

Keys for the new features (each can also be entered in Admin → Plans instead): `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`, `PAYPAL_MODE`, `RESEND_API_KEY`, `MAIL_FROM`, `OPENROUTER_API_KEY`.
