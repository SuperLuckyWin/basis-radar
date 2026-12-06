# Deploy guide — Basis Radar demo on GitHub Pages

## Status (Dec 6, 12:24 CST) — LIVE ✅

- ✅ Repo: https://github.com/SuperLuckyWin/basis-radar (public; user created it in their Chrome 10:09 Dec 6; PAT extended to basis-radar, Contents: Read and write).
- ✅ **Pushed 2026-12-06 ~11:00 CST** (egress outage 09:58–10:41, recovered ~10:54): master commit c65d176 (26 files), gh-pages commit 26e1cc2 (5 files). Push route: Contents API per file — git-database tree creation is 403 for this PAT, and empty-repo blob creation 409s, so the repo was seeded via Contents API first. `data/refresh.sh` lost its +x bit (Contents API writes 644); harmless for the demo.
- ✅ **Pages on, demo LIVE (verified 2026-12-06 12:23 CST)**: https://superluckywin.github.io/basis-radar/ — no DEMO banner, FEED green LIVE dot, MARKETS 18, UPDATED 6 Dec 12:23, snapshot generatedAt 2026-12-06T04:23:05Z (about 1 minute old, real data: WLD-PERP -90.0%, ZEC-PERP +88.8%, DOGE-PERP -73.2%).
- ✅ Workflow file built on master (8306b3e, 12:03) and main (1bf6f78, 12:04), checkout pinned to `ref: master`; manually triggered three times, all green: #1 12:04 (21s), #2 12:14 (22s), #3 12:22 (18s). Only note is a Node.js 20 deprecation warning, no impact.
- ✅ Two app.js fixes (master only, app/app.js): (a) fetchSnapshot() tries data/snapshot.json first, falls back to ../data/snapshot.json (c04dfcd, 12:13 — fixes the Pages-root 404); (b) DEMO banner hidden via style.display = isDemo ? '' : 'none' (25f0943, 12:22 — styles.css display:flex was overriding the hidden attribute).
- ✅ Local clone re-synced to remote (2026-12-06 12:28, after user approval): local master had diverged (Contents API pushes built a separate history, no common ancestor), so local was reset --hard to origin/master 95fe962 and gh-pages to 1f21ebb. The discarded local commits (6051f14 etc.) only held file content already on remote; demo verified unaffected.
- ⏳ Next: record video 12-07, submit 12-08; deadline 2026-12-09 05:00 CST.

## Done — no user action needed

Repo created, Pages on, demo LIVE (see Status above). The hourly workflow keeps the snapshot fresh and redeploys automatically; its first runs were triggered manually and all passed.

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
