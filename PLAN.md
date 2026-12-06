# Solana Perp Carry & Basis Radar — Build Plan

**Event:** Solana Perps and Prediction Markets Hackathon (Solana Foundation, hackathons.solana.com)
**Deadline:** Tue 2026-12-08 16:00 ET = Wed 2026-12-09 05:00 CST
**Prize:** Main track $50,000, 6 places (1st $9,900 … 6th $7,100). Total pool $51,000.
**Registration:** ✅ DONE (2026-12-02, by main session). Account: user's Google email yunbarbalichcxc31@gmail.com; entrant name JUN LIU; solo, no team. Profile: https://hackathons.solana.com/u/c4efb96f-ebad-4384-b764-7b73344710a3. Hackathon page: https://hackathons.solana.com/hackathons/perps-and-prediction-markets. Submit: https://hackathons.solana.com/hackathons/perps-and-prediction-markets/submit. Username/wallet show "Not set" — not needed for solo entry. **Confirm with main session before submitting; never submit on your own.**
**Competition snapshot at registration:** 33 projects submitted, 1,200 registered. Judging through Dec 15.

**TARGET (user 2026-12-02 14:23): FIGHT FOR 1st PLACE ($9,900).** No longer "aim for 4th–6th". First-place standard: product complete and usable, data real and live, UI polished and professional, demo smooth, docs and submission materials complete and convincing. Quality over features — cut scope rather than ship anything half-finished. Flag blockers to the main session immediately; never silently drag.
**Timeline (moved up):** Dec 6 — demoable version (leaves polish time); Dec 7 — polish + demo video done; Dec 8 — submit. Daily progress report to main session.
**Hard rules:** Main track only. NO PREDICT bounty. No new on-chain program, no SOL, no mainnet deploy. No money spent. Data must be real — never fabricate prices/rates; if a source is unreachable, say so and fall back, never invent numbers. Disclose AI assistance honestly in repo/README.

## Product

**"Basis Radar" — Solana perp carry & basis radar terminal + paper-trading simulator.**
One-page web terminal (static, no build step required) that, per perp market on Solana (Drift first, Phoenix second):
- funding rate (hourly + annualised APR), open interest (USD + base), mark vs index price, basis in bps, 24h volume, long/short lean where available
- a **carry score** (0–100): percentile rank of |funding APR| across tracked markets; direction = who pays whom (longs pay shorts when funding > 0)
- funding-rate history sparkline (last 24–72h) per market
- **Paper-trading simulator:** pick a market + direction + size, simulate a funding-carry trade over historical funding data (entry/exit, funding accrued, PnL, fees estimate); plus a one-click backtest of a simple carry rule (e.g. short the top-funding market when APR > X, hold N hours) on historical funding data, reporting total return, win rate, max drawdown, # trades.

## Milestones (CST) — updated 2026-12-02 14:23, target = 1st place

- Dec 2 (today): data contract frozen; data layer + frontend shell + sim engine start in parallel. Frontend + sim DONE and verified. **14:43 PIVOT: Drift dead — data layer re-tasked to live venues (Jupiter Perps primary, GMX secondary).**
- Dec 2 (evening): ✅ **Integration DONE and verified (commit b5c0a44): end-to-end LIVE — 18 real markets, sim on real 304h history (synthetic: false).** Frontend shows LIVE, no DEMO banner; mechanism badges funding/borrow; Phoenix null-safe.
- Dec 3: first end-to-end LIVE run ✅ (done Dec 2). Next: live demo deployment (GitHub Pages), README + submission copy, polish.
- Dec 4: ✅ **snapshot refreshed live (18 markets, 0 venue errors, top carry GMX SOL-PERP +34.5% APR)**; ✅ **README.md + SUBMISSION.md drafted**; ✅ **Pages deploy package ready and verified locally** (gh-pages branch: app at root, fresh snapshot, serves 200/LIVE); ✅ **hourly refresh+deploy workflow written** (.github/workflows/deploy-pages.yml). ❌ **NOT live on GitHub Pages yet — repo creation blocked**: no `basis-radar` repo exists; fine-grained PAT scoped to token-radar-01 only (403 on create) and GitHub App 403s on create_repository and on push to SuperLuckyWin.github.io. **Needs user: create public repo `basis-radar` on github.com** (or grant token/App write on it) — exact steps in DEPLOY.md. After that: `git push origin master gh-pages` + enable Pages from gh-pages branch. README/SUBMISSION demo URLs are placeholders until the real Pages URL is confirmed.
- Dec 4–5: simulator integrated on real history ✅; polish; README + submission copy draft; live demo deployment (GitHub Pages).
- Dec 4–5: simulator integrated on real history; polish; README + submission copy draft; live demo deployment (GitHub Pages).
- Dec 6: **demoable version frozen** (leaves polish time).
- Dec 7: polish + 3-min screen-recorded demo video done.
- Dec 8: submission materials to main session; submit (main session confirms registration + entry).

## Data contract — `data/snapshot.json` (written by data layer, read by frontend)

```json
{
  "generatedAt": "2026-12-03T00:00:00Z",
  "source": "Drift (+Phoenix) on-chain state via public Solana RPC; spot via Jupiter/CoinGecko",
  "markets": [
    {
      "symbol": "SOL-PERP", "venue": "Drift", "marketIndex": 0,
      "markPrice": 123.45, "indexPrice": 123.40, "basisBps": 4.1,
      "fundingRateHourly": 0.00012, "fundingRateApr": 10.5,
      "openInterestUsd": 123456789, "openInterestBase": 1000000,
      "volume24hUsd": 12345678,
      "fundingHistory": [ {"ts": 1796000000, "rate": 0.0001} ],
      "carryScore": 87, "carryDirection": "long-pays-short"
    }
  ]
}
```

## ⚠️ PIVOT (2026-12-02 14:43, coordinator decision, verified by 3+ sources)

**Drift is DEAD — do not use it as a live source.** April 1, 2026 exploit: attackers took admin control via pre-signed Security Council transactions (durable nonces) and drained ~$285–295M in ~12 minutes; attributed to North Korea (Mandiant/TRM Labs/Elliptic). Drift rebranded to Velocity (July 1, 2026), private beta only, no public relaunch. On-chain Drift state frozen at 2026-04-01T18:00Z (verified on two independent RPCs: oracle SOL $83.945 = April 1 price, vs live ~$72.3). DefiLlama: Drift 24h volume $13.6k, TVL $0.64M (was $304.7M). A "live Drift radar" would be fake data — rejected.
**New venue mix (live Solana perps, DefiLlama Dec 2, 2026 — total Solana perp 24h $381.71M):**
1. **Jupiter Perps — PRIMARY** ($137.28M 24h, 3 markets, no KYC). Borrow/funding-rate semantics to be verified by data layer.
2. **GMX on Solana — SECONDARY** ($197.85M 24h, largest). Classic funding rates; verify Solana deployment + public API/history endpoints.
3. Phoenix ($28.33M) — verify it actually offers perps (it is historically a spot orderbook); include only if verified.
4. Velocity — stretch only (OI ~$95k, private beta; likely skip).
5. Drift — EXCLUDED from live radar; may be noted in README as "excluded: no live markets since the April 2026 exploit" (shows real research).
**Concept unchanged:** cross-venue Solana perp carry & basis radar + paper-trade simulator. Carry score, basis, funding/borrow APR, OI — same contract, `venue` now Jupiter/GMX/(Phoenix). Where a venue charges borrow fees instead of classic funding, use the borrow APR as the carry rate and label the mechanism honestly per venue.
**Funding history:** no generic history source exists; prefer a venue whose API exposes funding history (GMX likely) so the backtest runs on real history from day one; otherwise accumulate snapshots and label coverage honestly.

- Public Solana RPC `https://api.mainnet-beta.solana.com` IS reachable from this VM via egress proxy `hatch-egress-proxy:3128` (getSlot returned a slot). → On-chain reads via RPC are the robust data path (Drift/Phoenix program accounts via SDK).
- `mainnet-beta.api.drift.trade/markets` and `api.jup.ag/price/v2` returned EMPTY via the same proxy — REST data APIs may be blocked; do not rely on them without verification. Fallback spot sources: CoinGecko free API, Drift oracle price on-chain.
- All outbound traffic must go via proxy `hatch-egress-proxy:3128` (direct curl fails). Browser access: subagents have no live browser; fetch page text only.

## Workspace layout

```
~/workspace/hackathons/solana-perps-2026/
  PLAN.md            (this file)
  README.md          (submission-facing: what it is, how to run, data sources, AI disclosure)
  data/              (snapshot.json + fetch scripts)
  app/               (static frontend: index.html, app.js, styles.css)
  sim/               (paper-trading / backtest engine)
  demo/              (demo script + video)
  SUBMISSION.md      (submission copy: title, description, links)
```

## Roles

- Coordinator (this session): plan, contracts, acceptance, integration, reporting to main session.
- Data-layer agent: Drift (+Phoenix) on-chain data, snapshot.json, refresh script.
- Frontend agent: terminal UI, polished, real data only, mock data only as clearly-labelled dev fallback.
- Simulator agent: carry backtest + paper-trade sim engine on historical funding data.
