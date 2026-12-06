# Basis Radar — data layer

Fetches **real, live** Solana perpetual-market data from the venues that are
actually trading, and writes `snapshot.json` (the contract in `../PLAN.md`)
plus `funding-history.json` (longer funding series for the simulator).

## Refresh

```bash
bash refresh.sh        # or: npm run fetch   (from this directory)
```

All traffic goes via the sandbox egress proxy `hatch-egress-proxy:3128`
(required in this VM; direct outbound is blocked). No API key, no SOL, no
signing, no paid service. Read-only.

## Venues — what works, what each field means

### Jupiter Perps — PRIMARY (3 markets: SOL, ETH, BTC/wBTC)
- **Source:** official API `https://perps-api.jup.ag/v1` — `market-stats`,
  `pool-info`, `jlp-info`. Verified live 2026-12-02.
- **Rate semantics — BORROW, not funding.** Jupiter positions borrow from
  the JLP pool; **both sides pay an hourly borrow fee to the pool** (nobody
  receives it), priced off a per-asset utilization curve (`jumpRateState` in
  the custody account). There is no peer-to-peer funding rate on Jupiter.
  - `fundingRateHourly` / `fundingRateApr` are **null** for Jupiter.
  - `borrowRateLongHourly` / `borrowRateShortHourly` are fractions per hour
    (e.g. SOL long 0.0015%/h = 0.000015/h ≈ 13.1%/yr).
  - `carryRateHourly` / `carryRateApr` = the **long-side borrow rate** (the
    cost of holding a long); `carryDirection` = `both-pay-pool`.
  - `borrowUtilizationLongPct` / `ShortPct` are the pool utilizations.
- **Mark price:** `market-stats.price` (oracle price). **24h volume:**
  `market-stats.volume` (USD). Cross-check 2026-12-02: SOL $83.6M + ETH
  $17.3M + BTC $36.6M = $137.5M ≈ DefiLlama's $137M.
- **Open interest:** long OI = custody `locked` (base units) × mark price;
  short OI = custody `globalShortSizes` / 1e6 (USD, 6 dp). Total Jupiter OI
  ≈ $81M at first fetch.
- **History:** borrow-rate history is accumulated locally from snapshots
  (one point/hour/market in `funding-history.json`, starting 2026-12-02).
  Coverage is honestly short at first — nothing is backfilled.

### GMX on Solana — SECONDARY (top 12 of 95 perp rows by 24h volume)
- **Source:** official API `https://solana.gmxapi.io/v1` — `/pairs` (live)
  and `/rates?period=30d` (hourly history from the Squid indexer).
  Verified live 2026-12-02. GMX on Solana is real: 95 perpetual rows
  (crypto, FX, metals, stocks), 24h volume ≈ $187M (DefiLlama: $197.85M).
- **Rate semantics — CLASSIC FUNDING.** `/pairs.funding_rate` is percent
  per hour, **positive = longs pay shorts**; `funding_interval_minutes` =
  60. `fundingRateHourly` = that value / 100 (fraction/hour);
  `fundingRateApr` = %/h × 24 × 365.
- **Dedup:** the same base trades under several collateral pools
  (`SOL/USD[USDC-USDC]`, `[WSOL-USDC]`, …); only the highest-volume row
  per base is kept, so each base appears once.
- **OI / volume:** `/pairs.open_interest`, `long/short_open_interest` are
  USD; `target_volume` is 24h volume in USD (per GMX docs; Solana OI is
  valued at entry prices and volume can lag the indexer up to 6h).
- **History — REAL, up to ~13 days (crypto markets only).** `/rates` returns hourly
  funding+borrowing snapshots (per-second factors scaled by 1e30;
  hourly % = value / 1e30 × 3600 × 100), but it only covers **67 of the 95**
  GMX Solana markets — the crypto ones. The FX/metal/RWA pairs (USD/JPY,
  XAU, …) have **no indexer history** (verified: their pool IDs are absent
  from `/rates`; the 4 unmatched `/rates` markets are all-zero dead
  markets). Those pairs accumulate history from live snapshots instead
  (1 point at first run). The paying-side funding rate is
  derived per snapshot (`fundingRateLong < 0` → longs pay `-fundingRateLong`,
  else shorts pay `fundingRateShort`) and **cross-checked against live
  `/pairs` funding** on every run (max |diff| is logged; it was 0.000000 pp/h
  on 2026-12-02). Last 72h are
  embedded per market in `snapshot.json`; the full ~13-day series lives in
  `funding-history.json` for the simulator/backtest. **Backtest universe from
  day one: GMX SOL/BTC/ETH (304 hourly points each).**
- **Net carry:** `netRateLongHourly` / `netRateShortHourly` (fraction/hour,
  funding + borrowing combined, from the latest `/rates` snapshot) are the
  true per-side holding costs; negative = that side receives.

### Phoenix Perpetuals — TERTIARY (SOL, ETH, BTC)
- **Verified real:** Phoenix Perpetuals (Ellipsis Labs) is live — 115 active
  markets, ~$31.8M 24h volume, ~$16.5M OI at the 2026-11-11 Decrypt launch.
  It is a real perps venue, not just the old spot orderbook.
- **Source:** public REST `https://perp-api.phoenix.trade` (no key):
  `/exchange/markets` (metadata) and `/candles?symbol=X&timeframe=1h`
  (mark prices + volume). Verified live 2026-12-02.
- **Limits (honest):** live funding rate and OI are **WebSocket-only**
  (`market` / `fundingRate` channels on `wss://perp-api.phoenix.trade/v1/ws`)
  and the WebSocket is **not reachable from this sandbox** (Node's WebSocket
  does not go through the egress proxy; 15 s probe got nothing). No REST
  market-stats endpoint exists (all `/v1/…` and `/market-stats` paths 404).
  So for Phoenix: `markPrice` = latest 1h candle `markClose`,
  `volume24hUsd` = sum of the last 24 1h candles' `volumeQuote`,
  `fundingRateHourly` / `openInterestUsd` / `carryRate*` are **null**, and
  `fundingHistory` is empty. No values are invented; if the frontend/sim
  runs somewhere with WebSocket access, subscribe to the `market` +
  `fundingRate` channels per the QuickNode Phoenix guide.

### Excluded
- **Drift — EXCLUDED.** Dead since the 2026-04-01 exploit (~$285–295M
  drained via pre-signed Security Council transactions); on-chain state
  frozen at 2026-04-01T18:00Z (verified on two independent RPCs), team
  rebranded to Velocity. A "live Drift radar" would be fake data.
- **Velocity — SKIPPED.** Private beta only, OI ~$95k, no public
  market-data API. Not worth integration time.

## Spot / basis
- Spot prices from the **CoinGecko free API** (SOL/ETH/BTC only). `basisBps`
  = (mark − spot) / spot × 10,000. GMX FX/metal/stock markets have no
  CoinGecko spot, so their `indexPrice`/`basisBps` are null.

## Output contract (`snapshot.json`)
Per market (superset of `PLAN.md` — the extra fields are the honest
borrow-vs-funding split):
`symbol, venue, marketIndex (null — no Drift), markPrice, indexPrice,
spotPrice, spotSource, basisBps, fundingRateHourly, fundingRateApr,
rateMechanism ('funding' | 'borrow'), borrowRate* (Jupiter only),
netRate*Hourly (GMX only), carryRateHourly, carryRateApr, carryDirection,
openInterestUsd, openInterestLongUsd, openInterestShortUsd,
openInterestBase, volume24hUsd, fundingHistory [{ts, rate}], carryScore,
note?`
- `carryRateHourly` is the **unified carry cost**: GMX = funding rate,
  Jupiter = long-side borrow rate, Phoenix = null. `carryScore` (0–100) is
  the percentile rank of |carry APR| across markets that have one.
- `fundingHistory[].rate` is a fraction/hour with the same sign convention
  as `fundingRateHourly` (positive = longs pay) — for Jupiter it is the
  long-side borrow rate instead (see `rateMechanism`).
- `fundingHistoryCoverageHours` = 72 (embedded window). GMX real history
  actually reaches ~13 days in `funding-history.json`.

## Known limitations
1. Jupiter borrow history starts 2026-12-02 (accumulated, ~0h at first run).
2. Phoenix funding/OI/history unavailable from this sandbox (WebSocket-only).
3. GMX `/rates` history caps at ~13 days (indexer limit); older history
   does not exist via the public API.
4. GMX Solana OI is valued at entry prices; 24h volume can lag ≤6h (GMX docs).
5. CoinGecko free API is rate-limited; if it fails, spot/basis are null but
   the venue data still lands (the run does not fail).
6. A venue failing outright is recorded in `snapshot.venueErrors` and the
   other venues still publish — never silent, never fabricated.
