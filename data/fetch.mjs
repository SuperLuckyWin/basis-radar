#!/usr/bin/env node
/**
 * Basis Radar — data layer fetcher (v2: live venues, Drift EXCLUDED).
 *
 * Venues (all verified live 2026-12-02 from this sandbox via egress proxy):
 *  - Jupiter Perps (PRIMARY): official API https://perps-api.jup.ag/v1
 *      market-stats (mark price, 24h volume), pool-info (hourly borrow
 *      rates + utilization per side), jlp-info (custody locked/short sizes
 *      -> open interest). Jupiter has NO classic funding rate: both sides
 *      pay an hourly BORROW fee to the JLP pool, priced off a per-asset
 *      utilization curve (jumpRateState). fundingRateHourly is therefore
 *      null for Jupiter; the carry rate is the long-side borrow rate.
 *  - GMX on Solana (SECONDARY): official API https://solana.gmxapi.io/v1
 *      /pairs (mark price, OI in USD, 24h volume, funding rate in percent
 *      per hour, positive = longs pay) and /rates?period=30d (hourly
 *      funding+borrowing snapshots from the Squid indexer, max ~13 days).
 *      Classic peer-to-peer funding. 95 perp rows; deduped by base asset,
 *      top 12 by 24h volume kept.
 *  - Phoenix Perpetuals (TERTIARY): public REST https://perp-api.phoenix.trade
 *      /exchange/markets + /candles. Live mark price + 24h volume come from
 *      1h candles (markClose, volumeQuote). Funding rate + OI are
 *      WebSocket-only (market/fundingRate channels) and NOT reachable from
 *      this sandbox (Node WebSocket does not go through the egress proxy),
 *      so those fields are null for Phoenix — never fabricated.
 *  - Drift: EXCLUDED. Dead since the 2026-04-01 exploit (~$285-295M
 *    drained); on-chain state frozen, team moved to Velocity.
 *  - Velocity: SKIPPED. Private beta, OI ~$95k, no public market-data API.
 *
 * Spot prices: CoinGecko free API (SOL/ETH/BTC). Basis = (mark-spot)/spot.
 *
 * Funding history: GMX real history from /rates (up to ~13 days; last 72h
 * embedded per market in the snapshot, full series in funding-history.json).
 * Jupiter borrow-rate history is accumulated locally from snapshots
 * (starts 2026-12-02). Phoenix: no history source reachable. NOTHING is
 * fabricated: history fields are empty until real points exist.
 *
 * Network: all outbound traffic in this sandbox must go via the egress
 * proxy hatch-egress-proxy:3128. Run via `npm run fetch` (sets the env
 * proxy + Node's --use-env-proxy) or `bash refresh.sh`.
 *
 * No SOL, no signing, no on-chain program, no paid service. Read-only.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_PATH = join(__dirname, 'snapshot.json');
const HISTORY_PATH = join(__dirname, 'funding-history.json');

const JUP_API = 'https://perps-api.jup.ag/v1';
const GMX_API = 'https://solana.gmxapi.io/v1';
const PHX_API = 'https://perp-api.phoenix.trade';
const COINGECKO_URL = 'https://api.coingecko.com/api/v3/simple/price';

// Jupiter JLP markets: mint -> { symbol, decimals }. Borrow fees and OI are
// per custody (one custody per asset). Decimals verified against jlp-info
// aumTokenAmount (SOL 1e9, ETH 1e8, wBTC 1e8).
const JUP_MARKETS = [
  { symbol: 'SOL', mint: 'So11111111111111111111111111111111111111112', decimals: 9, cgId: 'solana' },
  { symbol: 'ETH', mint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs', decimals: 8, cgId: 'ethereum' },
  { symbol: 'BTC', mint: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh', decimals: 8, cgId: 'bitcoin' },
];
const PHX_SYMBOLS = ['SOL', 'ETH', 'BTC']; // Phoenix symbols are bare base names
const GMX_TOP_N = 12; // distinct base assets by 24h volume
const HISTORY_KEEP_S = 72 * 3600; // 72h of history embedded per market in snapshot
const GMX_HISTORY_KEEP_S = 14 * 24 * 3600; // full GMX /rates series kept in funding-history.json

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

async function fetchJson(url, { timeoutMs = 30000, retries = 1 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      const res = await fetch(url, { headers: { accept: 'application/json' }, signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      lastErr = e;
      if (attempt < retries) log(`retry ${url}: ${e.message}`);
    }
  }
  throw lastErr;
}

function loadHistory() {
  if (!existsSync(HISTORY_PATH)) return {};
  try {
    const h = JSON.parse(readFileSync(HISTORY_PATH, 'utf8'));
    return h && typeof h === 'object' ? h : {};
  } catch {
    log('WARN: funding-history.json unreadable, starting fresh');
    return {};
  }
}

function pushHistoryPoint(history, key, ts, rate) {
  if (!history[key]) history[key] = [];
  const pts = history[key];
  const last = pts[pts.length - 1];
  if (!last || ts - last.ts >= 3600) pts.push({ ts, rate });
  else { last.rate = rate; last.ts = ts; }
}

async function fetchSpotPrices() {
  const ids = [...new Set(JUP_MARKETS.map((m) => m.cgId))];
  const url = `${COINGECKO_URL}?ids=${ids.join(',')}&vs_currencies=usd`;
  const json = await fetchJson(url);
  const out = {};
  for (const m of JUP_MARKETS) if (json[m.cgId]?.usd != null) out[m.symbol] = json[m.cgId].usd;
  return out;
}

// ---- Jupiter ---------------------------------------------------------------
async function fetchJupiter(spot, history, nowSec) {
  const jlp = await fetchJson(`${JUP_API}/jlp-info`);
  const custodyByMint = {};
  for (const c of jlp.custodies || []) custodyByMint[c.mint] = c;
  const markets = [];
  for (const m of JUP_MARKETS) {
    const [stats, pool] = await Promise.all([
      fetchJson(`${JUP_API}/market-stats?mint=${m.mint}`),
      fetchJson(`${JUP_API}/pool-info?mint=${m.mint}`),
    ]);
    const custody = custodyByMint[m.mint];
    if (!custody) throw new Error(`Jupiter: no custody for ${m.symbol}`);
    const markPrice = parseFloat(stats.price);
    const volume24hUsd = parseFloat(stats.volume);
    // Long OI = tokens locked for longs x mark price; locked is in base
    // units (decimals above). Short OI = globalShortSizes, USD with 6 dp.
    const longOiUsd = (parseFloat(custody.locked) / 10 ** m.decimals) * markPrice;
    const shortOiUsd = parseFloat(custody.globalShortSizes) / 1e6;
    const oiUsd = longOiUsd + shortOiUsd;
    // Borrow rates are percent per hour, charged by BOTH sides to the pool.
    const borrowLongPctH = parseFloat(pool.longBorrowRatePercent);
    const borrowShortPctH = parseFloat(pool.shortBorrowRatePercent);
    const borrowLongH = borrowLongPctH / 100; // fraction per hour
    const borrowShortH = borrowShortPctH / 100;
    const spotPrice = spot[m.symbol] ?? null;
    const basisBps = spotPrice ? ((markPrice - spotPrice) / spotPrice) * 10000 : null;
    const key = `Jupiter:${m.symbol}-PERP`;
    pushHistoryPoint(history, key, nowSec, borrowLongH); // long-side borrow, fraction/h
    const fundingHistory = (history[key] || []).filter((p) => nowSec - p.ts <= HISTORY_KEEP_S);
    markets.push({
      symbol: `${m.symbol}-PERP`,
      venue: 'Jupiter',
      marketIndex: null,
      mint: m.mint,
      markPrice,
      indexPrice: spotPrice,
      spotPrice,
      spotSource: spotPrice ? 'coingecko' : null,
      basisBps: basisBps == null ? null : Math.round(basisBps * 100) / 100,
      // NO classic funding on Jupiter — both sides pay borrow to the pool.
      fundingRateHourly: null,
      fundingRateApr: null,
      rateMechanism: 'borrow',
      borrowRateLongHourly: borrowLongH,
      borrowRateShortHourly: borrowShortH,
      borrowRateLongApr: Math.round(borrowLongPctH * 24 * 365 * 100) / 100,
      borrowRateShortApr: Math.round(borrowShortPctH * 24 * 365 * 100) / 100,
      borrowUtilizationLongPct: parseFloat(pool.longUtilizationPercent),
      borrowUtilizationShortPct: parseFloat(pool.shortUtilizationPercent),
      // Unified carry cost: what a long pays per hour to hold the position.
      carryRateHourly: borrowLongH,
      carryRateApr: Math.round(borrowLongPctH * 24 * 365 * 100) / 100,
      carryDirection: 'both-pay-pool',
      openInterestUsd: Math.round(oiUsd * 100) / 100,
      openInterestLongUsd: Math.round(longOiUsd * 100) / 100,
      openInterestShortUsd: Math.round(shortOiUsd * 100) / 100,
      openInterestBase: Math.round(((oiUsd / markPrice) || 0) * 1e6) / 1e6,
      volume24hUsd: Math.round(volume24hUsd * 100) / 100,
      priceChange24hPct: parseFloat(stats.priceChange24H),
      fundingHistory,
      carryScore: null,
    });
  }
  return markets;
}

// ---- GMX on Solana ---------------------------------------------------------
// /pairs funding_rate: percent per hour, positive = longs pay.
// /rates snapshots: per-second funding/borrowing factors scaled by 1e30.
//   hourly percent = value / 1e30 * 3600 * 100. Verified 2026-12-02: the
//   paying-side rate derived from /rates matches live /pairs funding_rate
//   exactly (XLM, AAVE) or to <0.001 pp (TAO, SUI — different sample times).
//   Paying-side rule per snapshot: fundingRateLong < 0 -> longs pay
//   -fundingRateLong; else shorts pay fundingRateShort (negative = shorts pay).
function gmxFundingPctH(snap) {
  const fl = BigInt(snap.fundingRateLong);
  const fs = BigInt(snap.fundingRateShort);
  const v = fl < 0n ? -fl : fs; // signed percent/hour x1e30 -> see below
  return Number(v) / 1e30 * 3600 * 100; // percent per hour, + = longs pay
}

async function fetchGmx(spot, history, nowSec) {
  const pairs = await fetchJson(`${GMX_API}/pairs`);
  const perps = pairs.filter((r) => r.product_type === 'Perpetual');
  // Dedupe by base asset: same market exists under several collateral pools
  // ([USDC-USDC], [WSOL-USDC], ...); keep the highest-volume row.
  const best = new Map();
  for (const r of perps) {
    const cur = best.get(r.base_currency);
    if (!cur || r.target_volume > cur.target_volume) best.set(r.base_currency, r);
  }
  const top = [...best.values()].sort((a, b) => b.target_volume - a.target_volume).slice(0, GMX_TOP_N);

  // Real funding history (hourly, max ~13 days from the indexer).
  let ratesByMarket = {};
  try {
    const rates = await fetchJson(`${GMX_API}/rates?period=30d`, { timeoutMs: 60000 });
    for (const m of rates) ratesByMarket[m.marketAddress] = m.ratesSnapshots || [];
    log(`GMX /rates: ${rates.length} markets, ${rates[0]?.ratesSnapshots?.length ?? 0} hourly points each`);
  } catch (e) {
    log('WARN: GMX /rates failed, history will accumulate from snapshots only:', e.message);
  }

  const markets = [];
  let maxHistDiff = 0;
  for (const r of top) {
    const fundingPctH = r.funding_rate; // percent/hour, + = longs pay
    const fundingH = fundingPctH / 100; // fraction/hour
    const spotPrice = spot[r.base_currency] ?? null;
    const basisBps = spotPrice ? ((r.last_price - spotPrice) / spotPrice) * 10000 : null;
    const key = `GMX:${r.base_currency}-PERP`;
    // History from /rates (real indexer history, not accumulated).
    const snaps = (ratesByMarket[r.pool_id] || []).slice().sort((a, b) => a.timestamp - b.timestamp);
    const histFromRates = snaps
      .filter((s) => nowSec - s.timestamp <= GMX_HISTORY_KEEP_S)
      .map((s) => ({ ts: s.timestamp, rate: gmxFundingPctH(s) / 100 }));
    if (histFromRates.length) {
      history[key] = histFromRates;
      // Cross-check: latest history point vs live /pairs funding.
      const latest = histFromRates[histFromRates.length - 1];
      const diff = Math.abs(latest.rate * 100 - fundingPctH);
      maxHistDiff = Math.max(maxHistDiff, diff);
    } else {
      pushHistoryPoint(history, key, nowSec, fundingH);
    }
    const fundingHistory = (history[key] || []).filter((p) => nowSec - p.ts <= HISTORY_KEEP_S);
    // Net carry incl. borrowing (per-side, percent/hour -> fraction/hour).
    const snap0 = snaps.length ? snaps[snaps.length - 1] : null;
    const netLongH = snap0 ? Number(BigInt(snap0.netRateLong)) / 1e30 * 3600 : null;
    const netShortH = snap0 ? Number(BigInt(snap0.netRateShort)) / 1e30 * 3600 : null;
    markets.push({
      symbol: `${r.base_currency}-PERP`,
      venue: 'GMX',
      marketIndex: null,
      poolId: r.pool_id,
      tickerId: r.ticker_id,
      markPrice: r.last_price,
      indexPrice: spotPrice,
      spotPrice,
      spotSource: spotPrice ? 'coingecko' : null,
      basisBps: basisBps == null ? null : Math.round(basisBps * 100) / 100,
      fundingRateHourly: fundingH,
      fundingRateApr: Math.round(fundingPctH * 24 * 365 * 100) / 100,
      fundingIntervalMin: r.funding_interval_minutes,
      rateMechanism: 'funding',
      // Net hourly carry per side (funding + borrowing), fraction/hour.
      // Negative net = that side RECEIVES. /rates values are per-second
      // factors x1e30, converted to per-hour fractions here.
      netRateLongHourly: netLongH,
      netRateShortHourly: netShortH,
      carryRateHourly: fundingH,
      carryRateApr: Math.round(fundingPctH * 24 * 365 * 100) / 100,
      carryDirection:
        fundingH > 0 ? 'long-pays-short' : fundingH < 0 ? 'short-pays-long' : 'neutral',
      openInterestUsd: Math.round(r.open_interest * 100) / 100,
      openInterestLongUsd: Math.round(r.long_open_interest * 100) / 100,
      openInterestShortUsd: Math.round(r.short_open_interest * 100) / 100,
      openInterestBase: Math.round(((r.open_interest / r.last_price) || 0) * 1e6) / 1e6,
      volume24hUsd: Math.round(r.target_volume * 100) / 100,
      fundingHistory,
      carryScore: null,
    });
  }
  log(`GMX history cross-check vs live /pairs funding: max |diff| ${maxHistDiff.toFixed(6)} pp/h`);
  return markets;
}

// ---- Phoenix ---------------------------------------------------------------
// REST gives market metadata + candles only. Live OI/funding are
// WebSocket-only (market/fundingRate channels) and unreachable from this
// sandbox, so they stay null. Mark = latest 1h candle markClose;
// 24h volume = sum of the last 24 1h candles' volumeQuote.
async function fetchPhoenix(spot, history, nowSec) {
  const markets = [];
  for (const sym of PHX_SYMBOLS) {
    const candles = await fetchJson(
      `${PHX_API}/candles?symbol=${sym}&timeframe=1h&limit=24`,
    );
    if (!Array.isArray(candles) || !candles.length) throw new Error(`Phoenix: no candles for ${sym}`);
    const last = candles[candles.length - 1];
    const markPrice = last.markClose;
    const volume24hUsd = candles.reduce((s, c) => s + (c.volumeQuote || 0), 0);
    const spotPrice = spot[sym] ?? null;
    const basisBps = spotPrice ? ((markPrice - spotPrice) / spotPrice) * 10000 : null;
    markets.push({
      symbol: `${sym}-PERP`,
      venue: 'Phoenix',
      marketIndex: null,
      markPrice,
      indexPrice: spotPrice,
      spotPrice,
      spotSource: spotPrice ? 'coingecko' : null,
      basisBps: basisBps == null ? null : Math.round(basisBps * 100) / 100,
      fundingRateHourly: null,
      fundingRateApr: null,
      rateMechanism: 'funding',
      carryRateHourly: null,
      carryRateApr: null,
      carryDirection: null,
      openInterestUsd: null,
      openInterestLongUsd: null,
      openInterestShortUsd: null,
      openInterestBase: null,
      volume24hUsd: Math.round(volume24hUsd * 100) / 100,
      fundingHistory: [],
      carryScore: null,
      note: 'funding/OI are WebSocket-only on Phoenix and unreachable from this sandbox; mark+volume from 1h candles',
    });
  }
  return markets;
}

// ---- main ------------------------------------------------------------------
async function main() {
  const startedAt = Date.now();
  mkdirSync(__dirname, { recursive: true });
  const nowSec = Math.floor(Date.now() / 1000);
  const history = loadHistory();
  const venueErrors = {};

  let spot = {};
  try {
    spot = await fetchSpotPrices();
    log(`CoinGecko spot: ${JSON.stringify(spot)}`);
  } catch (e) {
    log('WARN: CoinGecko failed, spot/basis will be null:', e.message);
    venueErrors.coingecko = e.message;
  }

  const allMarkets = [];
  for (const [name, fn] of [
    ['Jupiter', fetchJupiter],
    ['GMX', fetchGmx],
    ['Phoenix', fetchPhoenix],
  ]) {
    try {
      const ms = await fn(spot, history, nowSec);
      log(`${name}: ${ms.length} markets`);
      allMarkets.push(...ms);
    } catch (e) {
      log(`ERROR: ${name} failed:`, e.message);
      venueErrors[name] = e.message;
    }
  }
  if (!allMarkets.length) throw new Error('no markets from any venue');

  // Carry score: percentile rank of |carry APR| across markets that have one.
  const scored = allMarkets.filter((m) => m.carryRateApr != null);
  const sorted = [...scored].sort((a, b) => Math.abs(a.carryRateApr) - Math.abs(b.carryRateApr));
  const n = sorted.length;
  sorted.forEach((m, i) => { m.carryScore = n <= 1 ? 100 : Math.round((i / (n - 1)) * 100); });
  allMarkets.sort((a, b) => Math.abs(b.carryRateApr ?? -1) - Math.abs(a.carryRateApr ?? -1));

  const venueSummary = {};
  for (const m of allMarkets) {
    const v = (venueSummary[m.venue] ||= { markets: 0, volume24hUsd: 0, openInterestUsd: 0 });
    v.markets += 1;
    v.volume24hUsd += m.volume24hUsd || 0;
    v.openInterestUsd += m.openInterestUsd || 0;
  }
  for (const v of Object.values(venueSummary)) {
    v.volume24hUsd = Math.round(v.volume24hUsd * 100) / 100;
    v.openInterestUsd = Math.round(v.openInterestUsd * 100) / 100;
  }

  const gmxHistLen = allMarkets.find((m) => m.venue === 'GMX')?.fundingHistory.length ?? 0;
  const snapshot = {
    generatedAt: new Date().toISOString(),
    generatedAtUnix: nowSec,
    source:
      'Jupiter Perps official API (perps-api.jup.ag/v1); GMX on Solana official API (solana.gmxapi.io/v1 pairs + rates); Phoenix public REST (perp-api.phoenix.trade candles); spot via CoinGecko free API',
    marketCount: allMarkets.length,
    venueSummary,
    venueErrors,
    fundingHistoryCoverageHours: 72,
    fundingHistoryNote:
      `GMX funding history is real hourly data from the GMX indexer (/rates, up to ~13 days; last 72h embedded per market, full series in funding-history.json). ` +
      `/rates covers 67 crypto markets only — FX/metal/RWA pairs have no indexer history and accumulate from snapshots. ` +
      `Jupiter borrow-rate history is accumulated from live snapshots starting 2026-12-02 (only ${(history['Jupiter:SOL-PERP']?.length ?? 0)} point(s) so far). ` +
      `Phoenix has no reachable funding-history source from this sandbox. No historical values are fabricated.`,
    excluded: {
      Drift: 'EXCLUDED — dead since the 2026-04-01 exploit (~$285-295M drained); on-chain state frozen, team moved to Velocity.',
      Velocity: 'SKIPPED — private beta, OI ~$95k, no public market-data API.',
    },
    markets: allMarkets,
  };

  writeFileSync(SNAPSHOT_PATH, JSON.stringify(snapshot, null, 2));
  writeFileSync(HISTORY_PATH, JSON.stringify(history, null, 2));
  log(`wrote ${SNAPSHOT_PATH} (${allMarkets.length} markets, GMX hist ${gmxHistLen} pts, ${((Date.now() - startedAt) / 1000).toFixed(1)}s)`);
  process.exit(0);
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
