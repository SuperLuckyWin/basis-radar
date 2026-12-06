# Submission copy — Basis Radar (Solana Perps & Prediction Markets Hackathon)

> DRAFT — Dec 4, 2026. Final submission goes in Dec 8 (main session confirms).
> Submit URL: https://hackathons.solana.com/hackathons/perps-and-prediction-markets/submit
> Deadline: Tue 2026-12-08 16:00 ET = Wed 2026-12-09 05:00 CST.
> Entrant: JUN LIU (solo), Google account yunbarbalichcxc31@gmail.com.
> Profile: https://hackathons.solana.com/u/c4efb96f-ebad-4384-b764-7b73344710a3

## Title

**Basis Radar — Solana Perp Carry & Basis Radar Terminal**

## One-line description

Find where perp funding pays you to wait: a live terminal ranking Solana
perpetual markets by carry — funding and borrow rates, basis, open
interest — with a paper-trading carry estimator and a backtest engine on
real funding history.

## Description (submission form)

Perpetual futures pay you just for holding them — when funding is positive,
longs pay shorts every hour, and a +34% APR market pays a short roughly
$9.45 per $10,000 notional per day. But that edge is scattered across
venues that don't even charge it the same way: GMX uses classic funding,
Jupiter Perps charges borrow fees to both sides, and Drift — the venue most
dashboards still list — has had no live markets since its ~$290M exploit
in April 2026.

Basis Radar is a one-page terminal that reads those venues live and ranks
every Solana perp market by carry. Each market shows its carry rate
(hourly + APR), carry score (0–100 percentile rank of |carry APR|), basis
vs spot, open interest and 24h volume, plus a 24–72h funding-rate sparkline
and a plain-language "carry read" (who pays whom, in dollars per $10,000
per day). A paper-trading estimator prices a carry trade at the snapshot
rate, and a backtest engine runs a simple carry rule over real historical
funding data with return, win rate and drawdown.

What makes it trustworthy: every number traces to a named official public
API (Jupiter Perps, GMX on Solana, Phoenix, CoinGecko spot). The funding
vs borrow mechanism is labelled per market so a borrow cost is never
mistaken for funding income. Gaps are shown as gaps — Phoenix funding/OI
are WebSocket-only and shown as "—", Drift is excluded with the reason
stated — never filled with invented numbers. If the snapshot is ever older
than an hour, the terminal says so and switches to clearly labelled demo
data.

No wallet, no signup, no SOL, no on-chain program: open the demo, sort by
carry score, click a market, estimate a trade.

## Links

- Live demo: https://superluckywin.github.io/basis-radar/
- Live data snapshot: https://superluckywin.github.io/basis-radar/data/snapshot.json
- Source code: https://github.com/SuperLuckyWin/basis-radar
  (NOTE Dec 4: repo not yet created — neither credential in this
  environment can create GitHub repos (PAT scoped to token-radar-01 only;
  GitHub App 403s on create). User to create public repo `basis-radar`
  on github.com; then `git push origin master gh-pages` + enable Pages
  from the gh-pages branch. Exact steps: DEPLOY.md in the repo. Demo URL
  above is the expected Pages URL once that is done.)
- Demo video: _to be recorded Dec 7_ (3-min screen recording; link added then)

## Track

Main track — Perps. (No PREDICT bounty entry.)

## What to try in the demo (judge walkthrough, ~2 min)

1. Open the demo — top 3 carry opportunities are at the top, ranked by
   carry score.
2. Click any row — funding/borrow history sparkline + carry read in plain
   language.
3. Sort by Carry APR or Open interest — nulls sort last, never as zero.
4. Paper-trading panel: pick GMX SOL-PERP, short, $10,000, 24h — see the
   funding you'd receive; switch to a Jupiter market and see borrow cost
   instead (both sides pay — no funding to collect).
5. Check the footer: LIVE feed + snapshot timestamp; open the snapshot JSON
   link to verify the numbers come from a real fetch, not the page.

## Checklist before submit (Dec 8)

- [ ] Demo frozen Dec 6 (snapshot refresh verified LIVE on Dec 6 + Dec 7)
- [ ] Demo video recorded Dec 7, link in this file + submission form
- [ ] Repo link above points at the real `basis-radar` repo (pending user action, see note)
- [ ] Backtest connected to the frontend panel (currently: estimator only;
      engine runs via CLI — decide Dec 6 whether to wire it in or keep the
      panel as estimator-only and say so)
- [ ] README + SUBMISSION.md final pass; no stale numbers (Dec 2 figures
      must not survive into the Dec 8 copy)
