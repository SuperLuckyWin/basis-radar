# Basis Radar — Solana Perp Carry & Basis Radar Terminal

**Find where perp funding pays you to wait.** A one-page terminal that scans
Solana perpetual markets for carry — the funding (or borrow) you earn or pay
just for holding a position — and ranks them so the best carry stands out.

Built for the **Solana Perps & Prediction Markets Hackathon**
([hackathons.solana.com](https://hackathons.solana.com/hackathons/perps-and-prediction-markets),
main track, $50,000 prize pool). Solo entry.

**Live demo:** https://superluckywin.github.io/basis-radar/
**Data snapshot:** https://superluckywin.github.io/basis-radar/data/snapshot.json
(refreshed hourly while the hackathon runs; the terminal shows a clear
**DEMO DATA** banner if the snapshot is ever missing or older than 1 hour —
sample numbers are never presented as live data.)

## What it does

Per perp market on Solana, the terminal shows:

- **Carry rate** — hourly funding rate and annualised APR (GMX), or the
  long-side borrow rate (Jupiter Perps, where both sides pay borrow to the
  JLP pool and nobody receives funding). The mechanism is labelled per
  market — funding vs borrow — so a borrow cost is never mistaken for
  funding income.
- **Carry score (0–100)** — percentile rank of |carry APR| across all
  tracked markets. The highest score is where carry pays best.
- **Basis (bps)** — mark vs index/spot price, plus open interest and 24h
  volume.
- **Funding-rate history** — sparkline of the last 24–72h per market
  (click any row), with a plain-language "carry read": who pays whom, and
  roughly how many dollars per $10,000 notional per day.
- **Paper-trading carry estimator** — pick a market, direction, notional
  and hold time; it estimates the funding received/paid (GMX) or borrow
  cost (Jupiter) at the snapshot rate. Estimate only: mark price is held
  flat, so this is carry, not total PnL.

A full **backtest engine** (`sim/`) runs a simple carry rule — short the
payer when |funding APR| exceeds a threshold, hold N hours — over real
historical funding data, reporting total return, win rate, max drawdown
and trade count. Zero dependencies, pure functions, unit-tested.

## Live data, honestly labelled

Data comes only from official public APIs — no invented numbers, ever:

| Venue | What we read | Status |
|---|---|---|
| **Jupiter Perps** (primary) | `perps-api.jup.ag/v1` — market stats, pool borrow rates, JLP custody (OI) | Live: 3 markets, borrow rates |
| **GMX on Solana** (secondary) | `solana.gmxapi.io/v1` — `/pairs` (funding, OI, volume) + `/rates` (hourly funding history, ~13 days) | Live: 12 markets, real funding history |
| **Phoenix Perpetuals** | `perp-api.phoenix.trade` — 1h candles (mark + volume) | Partial: mark + volume live; funding/OI are WebSocket-only and unreachable from our sandbox, shown as "—", never guessed |
| Spot (for basis) | CoinGecko free API (SOL/ETH/BTC) | Live |

**Drift is deliberately excluded.** Drift was drained of ~$285–295M in an
April 1, 2026 exploit and its on-chain state has been frozen since; the
team moved to Velocity (private beta, no public market-data API). A "live
Drift radar" would be fake data, so Drift appears only in this note.
Velocity is skipped for the same reason (no public API).

If any venue fails, the snapshot records the error and the terminal keeps
working on the venues that answered. Funding history is real indexer data
(GMX) or accumulated from live snapshots (Jupiter); Phoenix has no reachable
history source, so its history is empty rather than fabricated.

## Repository layout

```
PLAN.md            build plan, timeline, venue research (incl. the Drift pivot)
README.md          this file
SUBMISSION.md      hackathon submission copy (title, description, links)
app/               static frontend — index.html, app.js, styles.css
                   (no build step, no CDN, vanilla JS + canvas)
data/              snapshot.json (live data, regenerated hourly)
                   fetch.mjs (data layer), funding-history.json
sim/               paper-trading / backtest engine (engine.mjs, run.mjs)
                   + unit tests (7/7 pass)
demo/              demo script + video (Dec 7)
```

## Run it locally

```bash
# 1. Serve the repo root (the app reads ../data/snapshot.json)
python3 -m http.server 8000
# 2. Open http://localhost:8000/app/

# Refresh the live snapshot (needs Node 18+; no API keys, no SOL, read-only)
cd data && bash refresh.sh
# or: npm run fetch

# Run the backtest on real history
node sim/run.mjs
# Unit tests
node --test sim/test/engine.test.mjs
```

The snapshot goes stale after 1 hour by design — the terminal then falls
back to clearly labelled demo data instead of showing old numbers as live.

## How carry works (30-second version)

Perpetual futures track spot via funding: when funding is positive, longs
pay shorts every hour. A +34% APR market pays a short roughly $9.45 per
$10,000 notional per day just for holding. Jupiter Perps work differently:
there is no funding — both longs and shorts pay an hourly borrow fee to the
liquidity pool, so holding either side is a cost, and the edge is paying
the lower borrow rate. Basis Radar shows both mechanisms side by side and
never confuses them.

## Hackathon fit

- **Main track (Perps):** a working product on live Solana perp data —
  Jupiter + GMX + Phoenix, the venues with real volume today.
- **Real data, no theatre:** every number traces to a named public API;
  gaps are labelled, not filled.
- **Usable, not a slide deck:** open the demo, sort by carry score, click
  a market, estimate a carry trade — no wallet, no signup, no SOL.
- **No on-chain program, no mainnet deploy, no spend** — by design; the
  value is in reading live markets correctly.

## AI disclosure

Built with AI assistance (Muse) under human direction: the agent wrote the
code and docs, verified venue liveness against primary sources (official
APIs, DefiLlama, on-chain RPC), and made the Drift-exclusion call after
verifying the frozen on-chain state on two independent RPCs. All market
data is fetched live from the venues' own APIs; no prices, rates or history
are generated by AI.

## Status

- Dec 2 — data layer + frontend + simulator integrated end-to-end on live
  data (18 real markets; GMX funding history cross-checked against live
  rates to <0.001 pp/h).
- Dec 4 — live demo deployed on GitHub Pages; README + submission copy.
- Dec 6 — demoable version frozen. Dec 7 — demo video. Dec 8 — submit.

*Not financial advice. Carry estimates exclude price moves, fees and
slippage; funding rates change hourly.*
