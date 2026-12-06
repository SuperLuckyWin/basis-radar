# Basis Radar — paper-trading / backtest engine

Node.js, **zero dependencies**. Pure functions over funding-rate history in the
PLAN.md data-contract format (`[{ ts, rate }]`, `ts` = unix seconds,
`rate` = hourly funding rate as a decimal; positive = longs pay shorts).
No network access, no data fetched or invented here — the caller supplies history.

## Files

- `engine.mjs` — core logic (`backtest`, `paperTrade`, APR helpers)
- `run.mjs` — CLI: default carry-rule backtest + one example paper trade
- `test/engine.test.mjs` — unit tests (`node --test sim/test/engine.test.mjs`)
- `test/fixtures/*.json` — **SYNTHETIC** histories for engine development/testing only.
  Clearly labelled `synthetic: true`. Never real market data; never copy into
  `data/` or show to users as real.

## Rule

**Carry rule** (backtest): when `|funding APR| > thresholdAprPct`, open against
the payer — funding > 0 → **short** (receive funding), funding < 0 → **long**.
Hold `holdHours`, then close. Optional stop-loss (needs a mark-price series):
exit early when the mark moves against the position by `stopLossPct`.

Funding APR (%) = hourly rate × 24 × 365 × 100. Funding per hour =
`± rate × notional` (short receives `+rate`, long receives `−rate`).

Fees: `feeBps` is charged round-trip per trade (default 0 — set it explicitly
when backtesting realistically; venue taker fees are non-zero).

## API

```js
import { backtest, paperTrade } from './engine.mjs';

// Backtest
const r = backtest(
  { thresholdAprPct: 10, holdHours: 24, stopLossPct: null, notionalUsd: 1000, feeBps: 0 },
  history,                       // [{ ts, rate }]
  { marks: marksOrNull, initialCapital: 10000 },  // marks: [{ ts, price }], optional
);
// -> { totalReturnPct, totalPnlUsd, winRate, maxDrawdownPct, numTrades,
//      equityCurve: [{ts, equity}], coverageHours, trades: [...],
//      confidence: 'low'|'medium'|'high', warnings: [...],
//      fundingOnly, pricePnlIncluded, rule, initialCapital }

// Single paper trade (funding accrued hour-by-hour over [entryTs, exitTs))
const t = paperTrade({
  market: 'SOL-PERP', direction: 'short', notionalUsd: 1000,
  entryTs, exitTs, fundingHistory: history, marks: marksOrNull,
});
// -> { fundingAccruedUsd, fundingAprAtEntry, holdingHours, pricePnlUsd,
//      totalPnlUsd, fundingOnly, fundingHoursCounted, warnings, ... }
```

## CLI

```bash
node sim/run.mjs                                            # data/funding-history.json (full
                                                            # history) if present, else SYNTHETIC
                                                            # fixture (labelled). Backtests every
                                                            # funding-mechanism market (GMX SOL/BTC/
                                                            # ETH, ~304 hourly points each); borrow
                                                            # markets (Jupiter) and Phoenix are
                                                            # skipped with the reason printed.
node sim/run.mjs --history data/snapshot.json               # snapshot format: longest-history
                                                            # FUNDING market only; borrow skipped
node sim/run.mjs --history data/funding-history.json        # same as the default
node sim/run.mjs --history path/to/history.json --threshold 20 --hold 12 --notional 1000
node sim/run.mjs --threshold 20 --hold 12 --stop-loss 2 --fee-bps 4
```

A history file is `{ history: [...], marks: [...] }` (or a snapshot
`{ markets: [{ fundingHistory: [...] }] }` — the longest-history funding
market is used — or a funding-history dict `{ "GMX:SOL-PERP": [...] }`,
backtesting every funding market in it). Prints a summary plus a JSON line;
exit code is 0 even on low confidence — read the `Warning:` lines.

**Mechanism rule:** the carry rule only runs on classic-funding markets
(GMX). Jupiter is borrow, not funding — both sides pay a borrow fee to the
JLP pool and nobody receives funding, so there is no funding to collect and
those markets are skipped, never backtested as if they paid funding. Phoenix
has no funding history (WebSocket-only, not yet connected) and is skipped too.
The paper-trade example follows the same rule.

## Confidence / limitations — read before quoting any number

- **Coverage is reported honestly**: `coverageHours` is the span of the supplied
  history. `< 72h` → `confidence: 'low'` + explicit warning; `< 168h` →
  `'medium'`; fewer than 5 trades → `'low'` regardless. A backtest on a few
  days of funding history is indicative only.
- **No mark series → funding-only**: price PnL is then 0 and the result
  overstates carry returns whenever price moves against the trade. This is
  flagged in `warnings` and as `fundingOnly: true`. Always backtest with real
  marks when they exist.
- **Trades that cannot complete are not opened**: if the remaining history is
  shorter than `holdHours`, no trade is opened at that point (no look-ahead).
- **Assumptions**: funding accrues once per history point (hourly cadence
  assumed); entry/exit execute exactly at the signal hour's mark (no slippage,
  no partial fills); stop-loss is checked only at mark-sample times.
- **Not a prediction**: past funding does not imply future funding; funding
  regimes change and a high APR can persist while price moves against you.
  The stop-loss and fee parameters exist for exactly that reason — use them.
- **Synthetic fixtures are not market data**: anything run on
  `sim/test/fixtures/` must be labelled synthetic wherever it is quoted.

## Test

```bash
node --test sim/test/engine.test.mjs
```
