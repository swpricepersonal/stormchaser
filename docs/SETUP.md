# Setup: accounts, deploy and the ingest schedule

This finishes Phase 0 tasks **0.3** (deploy) and **0.6** (cron drift). Everything is free tier. Run the commands in
PowerShell from `C:\dev\Stormchaser` unless a step says otherwise. Allow about 45 minutes.

Values marked 🔑 are secrets. Paste them only into the Cloudflare dashboard, `gh secret set` prompts, or
`workers/api/.dev.vars` (gitignored). Never commit them.

---

## 1. GitHub repository

A **public** repo gets unlimited GitHub Actions minutes, which the 10-minute ingest schedule needs. A private repo is
capped at 2,000 min/month; if you go private, change the cron in `.github/workflows/ingest.yml` to
`'*/30 * * * *'` and `INGEST_CRON_INTERVAL_MIN` to `'30'` first.

```powershell
gh repo create stormchaser --public --source . --remote origin --push
```

Check: the repo's **Actions** tab shows a **CI** run. It should pass.

## 2. Cloudflare account

1. Sign up at https://dash.cloudflare.com/sign-up (free plan).
2. In the dashboard open **R2 Object Storage** and turn it on. Cloudflare may ask for a payment method even for the
   free tier (10 GB storage, no egress fees). This project stays inside the free limits.
3. Open **Workers & Pages** once, so your account gets a `workers.dev` subdomain. Note it: it is shown as
   `<your-subdomain>.workers.dev` on the Workers & Pages overview.

## 3. Log in Wrangler and create the resources

```powershell
cd workers/api
```

```powershell
npx wrangler login
```

```powershell
npx wrangler r2 bucket create stormchaser-data
```

```powershell
npx wrangler d1 create stormchaser
```

```powershell
npx wrangler pages project create stormchaser --production-branch main
```

```powershell
npx wrangler whoami
```

- `wrangler login` opens your browser to approve access.
- `d1 create` prints a `database_id`. Paste it into `workers/api/wrangler.jsonc`, replacing
  `00000000-0000-0000-0000-000000000000`. It is an identifier, not a secret, so it's fine to commit.
- `pages project create` prints the site address. If it isn't exactly `https://stormchaser.pages.dev` (the name
  can be taken, which adds a suffix), put the real address in `ALLOWED_ORIGINS` in `wrangler.jsonc`.
- `whoami` shows your **Account ID**. Note it.

## 4. Two Cloudflare tokens

**a. R2 token, for the ingest job (S3-style keys).** Dashboard → **R2 Object Storage** → **Manage API tokens** →
**Create API token**:
- Permission: **Object Read & Write**
- Apply to: **specific bucket** → `stormchaser-data`
- Copy 🔑 **Access Key ID** and 🔑 **Secret Access Key**. They are shown only once.

**b. Deploy token, for the GitHub deploy workflow.** Dashboard → your profile icon → **My Profile** →
**API Tokens** → **Create Token** → start from the **Edit Cloudflare Workers** template, then make sure these
account permissions are on the list (add any that are missing):
- Workers Scripts: Edit
- Cloudflare Pages: Edit
- D1: Edit
- Workers R2 Storage: Edit

Restrict it to your account, create it and copy 🔑 the token.

## 5. GitHub secrets and variable

Each `gh secret set` command asks you to paste the value, so it never lands in your shell history.

```powershell
gh secret set CLOUDFLARE_API_TOKEN
```

```powershell
gh secret set CLOUDFLARE_ACCOUNT_ID
```

```powershell
gh secret set R2_ACCOUNT_ID
```

```powershell
gh secret set R2_ACCESS_KEY_ID
```

```powershell
gh secret set R2_SECRET_ACCESS_KEY
```

```powershell
gh variable set WORKERS_SUBDOMAIN --body "your-subdomain"
```

- `CLOUDFLARE_API_TOKEN` is the deploy token from 4b.
- `CLOUDFLARE_ACCOUNT_ID` and `R2_ACCOUNT_ID` are both the Account ID from step 3.
- `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` come from 4a.
- For `WORKERS_SUBDOMAIN`, use only the part before `.workers.dev`.

Optional:
- `gh secret set NWS_USER_AGENT_CONTACT`: a contact (email or site) that the National Weather Service API asks
  clients to include in their User-Agent. Without it, requests go out with a generic one.
- `gh secret set VITE_CESIUM_ION_TOKEN`: a free token from https://ion.cesium.com/tokens that turns on 3D terrain.
  For local dev, put the same value in `apps/web/.env.local`.

## 6. Commit the config changes and deploy

```powershell
git add workers/api/wrangler.jsonc
```

```powershell
git commit -m "Configure Cloudflare D1 id and Pages origin"
```

```powershell
git push
```

```powershell
gh workflow run deploy.yml
```

```powershell
gh run watch
```

Check:
- `https://stormchaser-api.<your-subdomain>.workers.dev/health` returns `{"ok":true,...}`.
- The Pages address from step 3 shows the globe.

## 7. Start the ingest schedule

The schedule starts by itself after the push, because scheduled workflows run from the default branch. Trigger one
run now so you don't have to wait:

```powershell
gh workflow run ingest.yml
```

```powershell
gh run watch
```

Check that `https://stormchaser-api.<your-subdomain>.workers.dev/status` shows `"ok": true` and
`"target": "r2://stormchaser-data"`.

You can also replay a past moment from the Actions tab (**Ingest** → **Run workflow** → `valid_time` =
`2013-05-20T20:00Z`). It writes to `replay/20130520T2000Z/warnings.json`.

## 8. After about 24 hours: read the cron drift log

Open `https://stormchaser-api.<your-subdomain>.workers.dev/data/ops/cron-drift.json`. Each entry is one scheduled
run: its slot, when it actually started, and `drift_s`. Share the link or the file with Claude to analyze it and
close spike 0.6 (median and worst delay, and skipped slots).

## Good to know

- **Timed ingest runs come from the API Worker's cron, not GitHub's `schedule:`** (which never fired for this repo).
  Every 10 minutes the Worker dispatches `ingest.yml` through the GitHub API. It needs a token:
  1. GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token.
  2. Repository access: **Only select repositories** → `stormchaser`. Permissions → Repository → **Actions: Read and
     write** (nothing else). Pick the longest expiry offered and note the date: when it expires, ingest stops.
  3. In `workers/api`: `npx wrangler secret put GITHUB_DISPATCH_TOKEN` and paste it.
  Check it works: the Actions tab shows an "Ingest" run every 10 minutes, and `/status` updates.
- **Phase 3 keys:** Windy Webcams API (https://api.windy.com/keys, set) and a YouTube Data API v3
  key (Google Cloud console, not set yet). They go into the Worker with `npx wrangler secret put WINDY_API_KEY` and
  `npx wrangler secret put YOUTUBE_API_KEY`, run in `workers/api`.
- **Local secrets** go in `workers/api/.dev.vars` (copy `.dev.vars.example`). The file is gitignored.
