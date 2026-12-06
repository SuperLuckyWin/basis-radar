// Basis Radar sim engine tests — run with: node --test sim/test/engine.test.mjs
// All fixtures are SYNTHETIC (see sim/test/fixtures/*.json); they test the engine,
// never real market data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backtest, paperTrade, hourlyRateToAprPct } from '../engine.mjs';

const dir = dirname(fileURLToPath(import.meta.url));
const load = (name) => JSON.parse(readFileSync(join(dir, 'fixtures', name), 'utf8'));

// 1. Positive funding -> short earns funding (flat mark price, so price PnL = 0).
test('positive funding: shorting earns funding', () => {
  const f = load('positive-funding.json');
  assert.equal(f.synthetic, true);
  const r = backtest({ thresholdAprPct: 10, holdHours: 24, notionalUsd: 1000 }, f.history, { marks: f.marks, initialCapital: 10000 });
  assert.equal(r.numTrades, 3); // 72h / 24h holds
  assert.equal(r.coverageHours, 72);
  // 24h * 0.0002 * $1000 = $4.80 per trade, 3 trades = $14.40
  assert.ok(Math.abs(r.totalPnlUsd - 14.4) < 1e-9, `expected $14.40, got $${r.totalPnlUsd}`);
  assert.equal(r.winRate, 1);
  assert.equal(r.maxDrawdownPct, 0);
  assert.equal(r.confidence, 'low'); // < 168h and < 5 trades
  assert.ok(r.warnings.some((w) => w.includes('Only 3 trade')));
});

test('positive funding: paperTrade short accrues funding hourly', () => {
  const f = load('positive-funding.json');
  const pt = paperTrade({
    market: 'SOL-PERP', direction: 'short', notionalUsd: 1000,
    entryTs: f.history[0].ts, exitTs: f.history[0].ts + 24 * 3600,
    fundingHistory: f.history, marks: f.marks,
  });
  assert.ok(Math.abs(pt.fundingAccruedUsd - 4.8) < 1e-9);
  assert.ok(Math.abs(pt.fundingAprAtEntry - 175.2) < 1e-9); // 0.0002 * 8760 * 100
  assert.equal(pt.holdingHours, 24);
  assert.equal(pt.pricePnlUsd, 0); // flat marks
  assert.equal(pt.fundingOnly, false);
});

// 2. Negative funding -> long earns funding (short would pay it).
test('negative funding: longing earns funding, shorting loses it', () => {
  const f = load('negative-funding.json');
  const r = backtest({ thresholdAprPct: 10, holdHours: 24, notionalUsd: 1000 }, f.history, { marks: f.marks, initialCapital: 10000 });
  assert.equal(r.numTrades, 3);
  assert.ok(Math.abs(r.totalPnlUsd - 14.4) < 1e-9);
  assert.ok(r.trades.every((t) => t.direction === 'long'));
  const ptShort = paperTrade({
    market: 'SOL-PERP', direction: 'short', notionalUsd: 1000,
    entryTs: f.history[0].ts, exitTs: f.history[0].ts + 24 * 3600,
    fundingHistory: f.history,
  });
  assert.ok(Math.abs(ptShort.fundingAccruedUsd - (-4.8)) < 1e-9);
  assert.equal(ptShort.fundingOnly, true); // no marks supplied
  assert.ok(ptShort.warnings.some((w) => w.includes('funding-only')));
});

// 3. Short history -> explicit low-confidence warning.
test('short history: backtest warns low confidence', () => {
  const f = load('short-history.json');
  const r = backtest({ thresholdAprPct: 10, holdHours: 24, notionalUsd: 1000 }, f.history, { marks: f.marks, initialCapital: 10000 });
  assert.equal(r.coverageHours, 6);
  assert.equal(r.numTrades, 0); // not enough history left to complete a 24h hold
  assert.equal(r.confidence, 'low');
  assert.ok(r.warnings.some((w) => w.includes('Low confidence') && w.includes('6.0h')));
  assert.ok(r.warnings.some((w) => w.includes('No trades triggered')));
});

// 4. Guardrails: bad inputs throw instead of silently producing numbers.
test('validation: empty history and bad direction throw', () => {
  assert.throws(() => backtest({}, []), /at least 2 points/);
  const f = load('positive-funding.json');
  assert.throws(() => paperTrade({
    market: 'SOL-PERP', direction: 'sideways', notionalUsd: 1000,
    entryTs: f.history[0].ts, exitTs: f.history[0].ts + 3600, fundingHistory: f.history,
  }), /direction must be/);
  assert.throws(() => paperTrade({
    market: 'SOL-PERP', direction: 'long', notionalUsd: 1000,
    entryTs: f.history[0].ts, exitTs: f.history[0].ts, fundingHistory: f.history,
  }), /exitTs must be after entryTs/);
});

// 5. Stop-loss exits early when price moves against the trade (synthetic marks).
test('stop-loss: adverse price move exits early', () => {
  const f = load('positive-funding.json');
  // Short at 100; price jumps to 110 at hour 6 (+10% against a short).
  const marks = f.marks.map((m, i) => ({ ts: m.ts, price: i < 6 ? 100 : 110 }));
  const r = backtest(
    { thresholdAprPct: 10, holdHours: 24, stopLossPct: 5, notionalUsd: 1000 },
    f.history, { marks, initialCapital: 10000 },
  );
  assert.ok(r.trades.length > 0);
  // First trade stops out at hour 6; later trades re-enter at the new (flat)
  // price 110 and run to hold-expiry, so only the first is a stop-loss.
  assert.equal(r.trades[0].exitReason, 'stop-loss');
  assert.ok(r.trades[0].holdingHours <= 6);
  assert.ok(r.totalPnlUsd < 0, 'price loss should dominate the small funding gain');
});

test('apr helper', () => {
  assert.ok(Math.abs(hourlyRateToAprPct(0.0001) - 87.6) < 1e-9);
});
