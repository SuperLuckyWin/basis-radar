# Deploy guide — Basis Radar demo on GitHub Pages

## Status (Dec 4, ~17:15 CST)

- ✅ App verified working on the exact Pages layout (local HTTP serve of the
  `gh-pages` branch: index 200, `app.js`/`styles.css` 200, snapshot 18
  markets, 0.6 min old → LIVE, no DEMO banner).
- ✅ `master` (22170e9) and `gh-pages` (6b1a30a) branches ready locally.
- ✅ Hourly refresh + deploy workflow ready
  (`.github/workflows/deploy-pages.yml`, on `master`).
- ❌ **NOT yet live on GitHub Pages — blocked on repo creation.**
  No repo named `basis-radar` exists under SuperLuckyWin, and neither
  credential in this environment can create one:
  - Fine-grained PAT (`custom.github`): scoped to `token-radar-01` only →
    `POST /user/repos` returns 403.
  - GitHub App / MCP (`/opt/hatch/bin/github`): `create_repository` →
    403 "Resource not accessible by integration"; `push_files` to
    `SuperLuckyWin.github.io` → 403 as well (App not installed on that
    repo / no write).
  - `gh` CLI is not logged in; no `GH_TOKEN` in the environment.

## The one user action needed (about 1 minute, in a browser)

**Option A (preferred): create the repo.**
1. Open https://github.com/new — Repository name: `basis-radar`,
   Description: `Basis Radar — Solana perp carry & basis radar terminal`,
   Public, do NOT tick "Add a README" (the repo already has one).
2. Tell the main session it's created. Then, from this workspace:
   ```bash
   cd ~/workspace/hackathons/solana-perps-2026
   git remote add origin https://github.com/SuperLuckyWin/basis-radar.git
   git push -u origin master gh-pages
   ```
   (Push needs a credential with write on the new repo — extend the
   fine-grained PAT's repository access to `basis-radar`, or install the
   Muse GitHub App on it, first.)
3. Enable Pages: repo → Settings → Pages → Build and deployment →
   Source: **Deploy from a branch**, Branch: `gh-pages`, Folder: `/ (root)`.
4. The hourly workflow (already on `master`) then keeps the snapshot fresh
   and redeploys automatically. First run can be triggered manually:
   repo → Actions → "Refresh snapshot and deploy demo" → Run workflow.

**Option B (no new repo): deploy into the user site repo.**
Push the same two branches' content into `SuperLuckyWin.github.io` under
`basis-radar/` (app at `basis-radar/app/`, snapshot at
`basis-radar/data/snapshot.json`). Needs write access to that repo first
— the App currently 403s there, so the user must install the Muse GitHub
App on `SuperLuckyWin.github.io` (or extend the PAT). Demo URL would be
https://superluckywin.github.io/basis-radar/app/ — this is the URL
currently written in README.md/SUBMISSION.md as a placeholder.

## Expected live URLs (Option A)

- Demo: https://superluckywin.github.io/basis-radar/
  (served from the `gh-pages` branch root; `index.html` = app entry)
- Data: https://superluckywin.github.io/basis-radar/data/snapshot.json
- Repo: https://github.com/SuperLuckyWin/basis-radar

**Note:** the `gh-pages` layout puts the app at the branch root, so the
app's `../data/snapshot.json` fetch resolves to `/data/snapshot.json` —
verified locally. The repo-root `index.html` redirect (master only) is for
the case Pages ever serves `master` instead.

## After it goes live — verify

- Demo opens, header shows **LIVE** (green dot), no DEMO banner.
- Top carry opportunity matches the snapshot (currently GMX SOL-PERP,
  +34.5% APR, score 100 — will change as markets move).
- Click a row → sparkline draws; simulator estimates funding PnL.
- An hour later, snapshot `generatedAt` has advanced (workflow working).

## If the workflow fails on GitHub

The demo still works — it falls back to labelled DEMO data after the
snapshot passes 1h old. Fix the workflow run, or re-push a fresh snapshot
manually (`cd data && bash refresh.sh`, then rebuild the `gh-pages`
branch from `master`).
