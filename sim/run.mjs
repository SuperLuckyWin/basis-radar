// Basis Radar sim CLI — runs the default carry-rule backtest and prints a summary.
// Default input (no --history): data/funding-history.json — the FULL history
// series (GMX SOL/BTC/ETH: ~304 hourly points each, ~13 days), NOT the 72h
// window embedded in snapshot.json. The snapshot is read only for the
// per-market rate mechanism (funding vs borrow).
//
// Mechanism rule (see data/README.md — borrow vs funding):
//   - FUNDING markets (GMX): classic peer-to-peer funding; the carry rule
//     (short when funding > 0, long when < 0) applies — backtested.
//   - BORROW markets (Jupiter): both sides pay a borrow fee to the JLP pool;
//     nobody receives funding, so there is no funding to collect and the
//     carry rule cannot run — skipped, with the reason printed.
//   - Phoenix: no funding history (funding/OI are WebSocket-only, not yet
//     connected) — skipped, with the reason printed.
// Usage:
//   node sim/run.mjs                                   # funding-history.json (real)
//   node sim/run.mjs --history <file.json>             # history file: {history, marks?}
//                                                      # or a snapshot.json ({markets: [...]})
//                                                      # or a funding-history.json ({venue:symbol: [...]})
//   node sim/run.mjs --history <file> --threshold 20 --hold 12 --notional 1000
// Flags: --threshold <APR %> (default 10), --hold <hours> (default 24),
//        --notional <USD> (default 1000), --capital <USD> (default 10000),
//        --stop-loss <pct>, --fee-bps <bps> (default 0).
// Exit code 0 even when confidence is low — the warnings in the output are the signal.

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { backtest, paperTrade } from './engine.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

function parseArgs(argv) {
  const args = { threshold: 10, hold: 24, notional: 1000, capital: 10000, feeBps: 0, stopLoss: null, history: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--threshold') args.threshold = Number(next());
    else if (a === '--hold') args.hold = Number(next());
    else if (a === '--notional') args.notional = Number(next());
    else if (a === '--capital') args.capital = Number(next());
    else if (a === '--fee-bps') args.feeBps = Number(next());
    else if (a === '--stop-loss') args.stopLoss = Number(next());
    else if (a === '--history') args.history = next();
    else if (a === '--help' || a === '-h') { console.log(HELP); process.exit(0); }
    else { console.error(`Unknown argument: ${a}\n${HELP}`); process.exit(2); }
  }
  return args;
}

const HELP = `Usage: node sim/run.mjs [--history <file.json>] [--threshold <APR%>] [--hold <hours>]
       [--notional <USD>] [--capital <USD>] [--stop-loss <pct>] [--fee-bps <bps>]
Default: backtests every funding-mechanism market in data/funding-history.json
(GMX SOL/BTC/ETH, ~304 hourly points each). Borrow markets (Jupiter) are
skipped — both sides pay borrow to the pool, no funding to receive.`;

const BORROW_SKIP_REASON = 'borrow market: both sides pay a borrow fee to the JLP pool, nobody receives funding — no funding-carry backtest possible';
const PHOENIX_SKIP_REASON = 'no funding history: funding/OI are WebSocket-only, not yet connected';

// venue:symbol -> rateMechanism ('funding' | 'borrow'), from the snapshot.
function loadMechanisms() {
  const snapshotPath = join(root, 'data', 'snapshot.json');
  const mech = new Map();
  const snapshotMarkets = [];
  if (!existsSync(snapshotPath)) return { mech, snapshotMarkets };
  try {
    const raw = JSON.parse(readFileSync(snapshotPath, 'utf8'));
    for (const m of raw.markets || []) {
      snapshotMarkets.push(m);
      mech.set(`${m.venue}:${m.symbol}`, m.rateMechanism || (m.fundingRateHourly != null ? 'funding' : null));
    }
  } catch { /* snapshot unreadable: mechanisms unknown, caller decides */ }
  return { mech, snapshotMarkets };
}

function spanHours(history) {
  if (!history || history.length < 2) return 0;
  return (history[history.length - 1].ts - history[0].ts) / 3600;
}

// Full-history file: { "GMX:SOL-PERP": [{ts, rate}, ...], ... }.
// Returns { runs: [{key, market, history}], skipped: [{key, market, reason}] }.
function loadFullHistory(path) {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const { mech, snapshotMarkets } = loadMechanisms();
  const runs = [];
  const skipped = [];
  const seen = new Set();
  for (const [key, history] of Object.entries(raw)) {
    if (!Array.isArray(history)) continue;
    seen.add(key);
    const mechanism = mech.get(key);
    const market = key.split(':').slice(1).join(':') || key;
    if (mechanism === 'borrow') {
      skipped.push({ key, market, mechanism, reason: BORROW_SKIP_REASON });
    } else if (mechanism !== 'funding') {
      skipped.push({ key, market, mechanism: mechanism ?? 'unknown', reason: 'rate mechanism is not classic funding — backtest skipped' });
    } else if (history.length < 2) {
      skipped.push({ key, market, mechanism, reason: `insufficient history: only ${history.length} point(s), need at least 2` });
    } else {
      runs.push({ key, market, history, mechanism });
    }
  }
  // Snapshot markets with no history entry at all (Phoenix: no history source).
  for (const m of snapshotMarkets) {
    const key = `${m.venue}:${m.symbol}`;
    if (seen.has(key)) continue;
    if (m.venue === 'Phoenix') {
      skipped.push({ key, market: m.symbol, mechanism: m.rateMechanism || 'funding', reason: PHOENIX_SKIP_REASON });
    } else if (m.rateMechanism === 'borrow') {
      skipped.push({ key, market: m.symbol, mechanism: 'borrow', reason: BORROW_SKIP_REASON });
    } else {
      skipped.push({ key, market: m.symbol, mechanism: m.rateMechanism ?? 'unknown', reason: 'no funding history in funding-history.json' });
    }
  }
  runs.sort((a, b) => b.history.length - a.history.length);
  skipped.sort((a, b) => a.key.localeCompare(b.key));
  return { runs, skipped, source: path };
}

function loadInput(path) {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  // Full-history dict format: { "GMX:SOL-PERP": [...] }.
  if (!Array.isArray(raw) && typeof raw === 'object' && raw !== null
    && !Array.isArray(raw.markets) && !Array.isArray(raw.history)
    && Object.values(raw).some((v) => Array.isArray(v))) {
    return { full: loadFullHistory(path), synthetic: false };
  }
  // Snapshot format: pick the longest-history FUNDING market; borrow skipped.
  if (Array.isArray(raw.markets)) {
    const { mech } = loadMechanisms();
    const skipped = [];
    const funding = [...raw.markets]
      .filter((m) => Array.isArray(m.fundingHistory) && m.fundingHistory.length > 0)
      .filter((m) => {
        const mechanism = m.rateMechanism || mech.get(`${m.venue}:${m.symbol}`);
        if (mechanism === 'borrow') {
          skipped.push({ key: `${m.venue}:${m.symbol}`, market: m.symbol, mechanism, reason: BORROW_SKIP_REASON });
          return false;
        }
        return true;
      })
      .sort((a, b) => b.fundingHistory.length - a.fundingHistory.length);
    if (!funding.length) {
      return { full: { runs: [], skipped, source: path }, synthetic: false };
    }
    const market = funding[0];
    return {
      single: { market: `${market.venue}:${market.symbol}`, history: market.fundingHistory, marks: null, synthetic: false, source: raw.source ?? path },
      skipped,
    };
  }
  // Plain history file: { history, marks? } — mechanism unknown (legacy /
  // synthetic fixtures); treated as a funding series, labelled as supplied.
  if (Array.isArray(raw.history)) {
    return { single: { market: raw.market ?? 'UNKNOWN', history: raw.history, marks: raw.marks ?? null, synthetic: !!raw.synthetic, source: path }, skipped: [] };
  }
  throw new Error('Unrecognised input file: expected funding-history {venue:symbol: [...]}, snapshot {markets:[...]} or {history:[...]}');
}

function runBacktest(args, market, history, marks) {
  const result = backtest(
    { thresholdAprPct: args.threshold, holdHours: args.hold, stopLossPct: args.stopLoss, notionalUsd: args.notional, feeBps: args.feeBps },
    history,
    { marks: marks ?? null, initialCapital: args.capital },
  );
  let pt = null;
  if (history.length >= 2) {
    const entryTs = history[0].ts;
    const exitTs = entryTs + 24 * 3600;
    const dir = history[0].rate > 0 ? 'short' : 'long';
    pt = paperTrade({ market, direction: dir, notionalUsd: args.notional, entryTs, exitTs, fundingHistory: history, marks: marks ?? null });
  }
  return { result, paperTrade: pt };
}

function printMarket(args, market, history, result, pt, synthetic, source) {
  console.log(`--- ${market} ---`);
  console.log(`Source:        ${source}${synthetic ? '  [SYNTHETIC DATA — engine test only, NOT real market data]' : ''}`);
  console.log(`Rule:          |funding APR| > ${args.threshold}% -> ${'short if funding > 0, long if < 0'}; hold ${args.hold}h` +
    (args.stopLoss !== null ? `; stop-loss ${args.stopLoss}%` : '') +
    `; notional $${args.notional}; fee ${args.feeBps} bps`);
  console.log(`Coverage:      ${history.length} hourly points, ${result.coverageHours.toFixed(1)}h span`);
  console.log(`Trades:        ${result.numTrades}`);
  console.log(`Total return:  ${result.totalReturnPct.toFixed(2)}%  ($${result.totalPnlUsd.toFixed(2)} on $${args.capital})`);
  console.log(`Win rate:      ${result.winRate === null ? 'n/a (no trades)' : (result.winRate * 100).toFixed(1) + '%'}`);
  console.log(`Max drawdown:  ${result.maxDrawdownPct.toFixed(2)}%`);
  console.log(`Confidence:    ${result.confidence}${result.fundingOnly ? ' (funding-only: no mark-price series, price PnL excluded)' : ''}`);
  for (const w of result.warnings) console.log(`Warning:       ${w}`);
  if (pt) {
    console.log('--- Example paper trade (first 24h, same history) ---');
    console.log(`Direction:     ${pt.direction} $${args.notional} | holding ${pt.holdingHours}h | funding APR at entry ${pt.fundingAprAtEntry.toFixed(2)}%`);
    console.log(`Funding:       $${pt.fundingAccruedUsd.toFixed(2)}${pt.pricePnlUsd !== null ? ` | price PnL $${pt.pricePnlUsd.toFixed(2)} | total $${pt.totalPnlUsd.toFixed(2)}` : ' (funding-only)'}`);
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  let inputPath = args.history;
  if (!inputPath) {
    const fullPath = join(root, 'data', 'funding-history.json');
    inputPath = existsSync(fullPath)
      ? fullPath
      : join(__dirname, 'test', 'fixtures', 'positive-funding.json');
  }
  const input = loadInput(resolve(inputPath));

  console.log('=== Basis Radar — carry backtest ===');
  const summary = { synthetic: false, markets: {}, skipped: [] };

  if (input.full) {
    const { runs, skipped, source } = input.full;
    summary.synthetic = false;
    summary.skipped = skipped;
    if (!runs.length) {
      console.log('No funding-mechanism market with usable history found.');
    }
    for (const run of runs) {
      const { result, paperTrade: pt } = runBacktest(args, run.market, run.history, null);
      printMarket(args, `${run.key}`, run.history, result, pt, false, source);
      summary.markets[run.key] = {
        totalReturnPct: result.totalReturnPct, totalPnlUsd: result.totalPnlUsd,
        winRate: result.winRate, maxDrawdownPct: result.maxDrawdownPct,
        numTrades: result.numTrades, points: run.history.length,
        coverageHours: result.coverageHours, confidence: result.confidence,
        synthetic: false,
      };
    }
    // Primary market (longest history) also at top level, for compat.
    const primary = runs[0];
    if (primary) Object.assign(summary, summary.markets[primary.key]);
  } else {
    const { single, skipped } = input;
    summary.synthetic = single.synthetic;
    summary.skipped = skipped;
    const { result, paperTrade: pt } = runBacktest(args, single.market, single.history, single.marks);
    printMarket(args, single.market, single.history, result, pt, single.synthetic, single.source);
    summary.markets[single.market] = {
      totalReturnPct: result.totalReturnPct, totalPnlUsd: result.totalPnlUsd,
      winRate: result.winRate, maxDrawdownPct: result.maxDrawdownPct,
      numTrades: result.numTrades, points: single.history.length,
      coverageHours: result.coverageHours, confidence: result.confidence,
      synthetic: single.synthetic,
    };
    Object.assign(summary, summary.markets[single.market]);
  }

  if (summary.skipped.length) {
    console.log('--- Skipped (not backtested) ---');
    for (const s of summary.skipped) console.log(`Skipped:       ${s.key} — ${s.reason}`);
  }
  console.log(JSON.stringify(summary, null, 2));
}

main();
