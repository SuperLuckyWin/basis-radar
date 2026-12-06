// Basis Radar — paper-trading / backtest engine (Node.js, zero dependencies).
// Pure functions over funding-rate history in the PLAN.md data-contract format:
//   history: [{ ts, rate }]  ts = unix seconds, rate = hourly funding rate
//   (decimal, e.g. 0.0001 = 0.01% per hour). Positive rate => longs pay shorts.
//   marks (optional): [{ ts, price }] — mark-price series for price PnL / stop-loss.
// Funding APR (%) = hourly rate * 24 * 365 * 100 = rate * 876000.
// No network, no real data is fetched or invented here: callers supply history.

export const HOURS_PER_YEAR = 24 * 365; // 8760

export function hourlyRateToAprPct(rate) {
  return rate * HOURS_PER_YEAR * 100;
}

export function aprPctToHourlyRate(aprPct) {
  return aprPct / 100 / HOURS_PER_YEAR;
}

function sortHistory(history) {
  if (!Array.isArray(history)) throw new TypeError('history must be an array of {ts, rate}');
  const sorted = [...history]
    .filter((p) => p && Number.isFinite(p.ts) && Number.isFinite(p.rate))
    .sort((a, b) => a.ts - b.ts);
  if (sorted.length < 2) throw new Error('history needs at least 2 points (got ' + sorted.length + ')');
  return sorted;
}

function coverageHoursOf(sorted) {
  return (sorted[sorted.length - 1].ts - sorted[0].ts) / 3600;
}

// Nearest mark price at or before ts; falls back to the first mark at/after ts.
function priceAt(marks, ts) {
  if (!marks || marks.length === 0) return null;
  let best = null;
  for (const m of marks) {
    if (m.ts <= ts) best = m.price;
    else break;
  }
  if (best !== null) return best;
  return marks[0].price;
}

// Funding accrued (USD) for one holding window, per hourly history point.
// direction 'short' receives +rate*notional per hour; 'long' receives -rate*notional.
function fundingForWindow(sorted, entryTs, exitTs, direction, notionalUsd) {
  const sign = direction === 'short' ? 1 : -1;
  let accrued = 0;
  let hoursCounted = 0;
  for (const p of sorted) {
    if (p.ts >= entryTs && p.ts < exitTs) {
      accrued += sign * p.rate * notionalUsd;
      hoursCounted++;
    }
  }
  return { accrued, hoursCounted };
}

/**
 * paperTrade({ market, direction, notionalUsd, entryTs, exitTs, fundingHistory, marks? })
 * Accumulates funding hour-by-hour over [entryTs, exitTs).
 * Price PnL is computed ONLY if a real mark series is supplied; otherwise the
 * result is funding-only and says so (fundingOnly: true).
 */
export function paperTrade({
  market = 'UNKNOWN',
  direction,
  notionalUsd,
  entryTs,
  exitTs,
  fundingHistory,
  marks = null,
} = {}) {
  if (direction !== 'long' && direction !== 'short') {
    throw new Error("direction must be 'long' or 'short'");
  }
  if (!Number.isFinite(notionalUsd) || notionalUsd <= 0) {
    throw new Error('notionalUsd must be a positive number');
  }
  if (!Number.isFinite(entryTs) || !Number.isFinite(exitTs) || exitTs <= entryTs) {
    throw new Error('exitTs must be after entryTs');
  }
  const sorted = sortHistory(fundingHistory);
  const holdingHours = (exitTs - entryTs) / 3600;

  // Funding rate at entry: last point at/before entry, else first point after.
  let entryPoint = null;
  for (const p of sorted) {
    if (p.ts <= entryTs) entryPoint = p;
    else break;
  }
  if (!entryPoint) entryPoint = sorted[0];
  const fundingAprAtEntry = hourlyRateToAprPct(entryPoint.rate);

  const { accrued, hoursCounted } = fundingForWindow(sorted, entryTs, exitTs, direction, notionalUsd);

  let pricePnlUsd = null;
  let entryPrice = null;
  let exitPrice = null;
  const sortedMarks = marks ? [...marks].sort((a, b) => a.ts - b.ts) : null;
  if (sortedMarks && sortedMarks.length > 0) {
    entryPrice = priceAt(sortedMarks, entryTs);
    exitPrice = priceAt(sortedMarks, exitTs);
    if (entryPrice && exitPrice) {
      const ret = direction === 'long'
        ? (exitPrice - entryPrice) / entryPrice
        : (entryPrice - exitPrice) / entryPrice;
      pricePnlUsd = ret * notionalUsd;
    }
  }

  const totalPnlUsd = accrued + (pricePnlUsd ?? 0);
  const warnings = [];
  if (hoursCounted < holdingHours) {
    warnings.push(
      `Funding history covers only ${hoursCounted} of ${holdingHours} holding hours; ` +
      'fundingAccruedUsd is understated.',
    );
  }
  if (pricePnlUsd === null) {
    warnings.push('No mark-price series supplied: result is funding-only, price PnL excluded.');
  }

  return {
    market,
    direction,
    notionalUsd,
    entryTs,
    exitTs,
    holdingHours,
    fundingAprAtEntry,
    fundingAccruedUsd: accrued,
    pricePnlUsd,
    totalPnlUsd,
    fundingOnly: pricePnlUsd === null,
    fundingHoursCounted: hoursCounted,
    entryPrice,
    exitPrice,
    warnings,
  };
}

/**
 * backtest(rule, history, opts?)
 * rule: { thresholdAprPct = 10, holdHours = 24, stopLossPct = null,
 *         notionalUsd = 1000, feeBps = 0 }
 *   Open when |funding APR| > thresholdAprPct: funding > 0 => short (receive
 *   funding), funding < 0 => long. Hold `holdHours`, or exit early on stop-loss
 *   (needs marks; adverse mark move >= stopLossPct).
 * opts: { marks?, initialCapital = 10000 }
 * Returns { totalReturnPct, totalPnlUsd, winRate, maxDrawdownPct, numTrades,
 *   equityCurve, coverageHours, trades, confidence, warnings, fundingOnly,
 *   pricePnlIncluded }.
 */
export function backtest(rule = {}, history, opts = {}) {
  const {
    thresholdAprPct = 10,
    holdHours = 24,
    stopLossPct = null,
    notionalUsd = 1000,
    feeBps = 0,
  } = rule;
  const { marks = null, initialCapital = 10000 } = opts;
  if (!Number.isFinite(thresholdAprPct) || thresholdAprPct < 0) {
    throw new Error('thresholdAprPct must be a non-negative number');
  }
  if (!Number.isFinite(holdHours) || holdHours <= 0) throw new Error('holdHours must be > 0');
  if (!Number.isFinite(notionalUsd) || notionalUsd <= 0) throw new Error('notionalUsd must be > 0');
  if (!Number.isFinite(initialCapital) || initialCapital <= 0) {
    throw new Error('initialCapital must be > 0');
  }

  const sorted = sortHistory(history);
  const coverageHours = coverageHoursOf(sorted);
  const sortedMarks = marks ? [...marks].sort((a, b) => a.ts - b.ts) : null;
  const pricePnlIncluded = !!(sortedMarks && sortedMarks.length > 0);
  const feePerTradeUsd = (feeBps / 10000) * notionalUsd * 2; // round-trip

  const trades = [];
  let equity = initialCapital;
  const equityCurve = [{ ts: sorted[0].ts, equity }];

  let i = 0;
  while (i < sorted.length) {
    const point = sorted[i];
    const apr = hourlyRateToAprPct(point.rate);
    if (Math.abs(apr) <= thresholdAprPct) { i++; continue; }

    const direction = point.rate > 0 ? 'short' : 'long';
    const entryTs = point.ts;
    const plannedExitTs = entryTs + holdHours * 3600;

    // Stop-loss scan (marks only): first mark at/after entry whose adverse
    // move from entry price reaches stopLossPct.
    let exitTs = plannedExitTs;
    let exitReason = 'hold-expired';
    let exitPrice = null;
    let entryPrice = pricePnlIncluded ? priceAt(sortedMarks, entryTs) : null;
    if (pricePnlIncluded && stopLossPct !== null && entryPrice) {
      for (const m of sortedMarks) {
        if (m.ts < entryTs || m.ts >= plannedExitTs) continue;
        const adverse = direction === 'long'
          ? (entryPrice - m.price) / entryPrice
          : (m.price - entryPrice) / entryPrice;
        if (adverse >= stopLossPct / 100) {
          exitTs = m.ts;
          exitReason = 'stop-loss';
          exitPrice = m.price;
          break;
        }
      }
    }
    if (exitTs > sorted[sorted.length - 1].ts) {
      // Not enough history left to complete this trade: do not open it.
      break;
    }
    if (pricePnlIncluded) exitPrice = exitPrice ?? priceAt(sortedMarks, exitTs);

    const { accrued } = fundingForWindow(sorted, entryTs, exitTs, direction, notionalUsd);
    let pricePnlUsd = 0;
    if (pricePnlIncluded && entryPrice && exitPrice) {
      const ret = direction === 'long'
        ? (exitPrice - entryPrice) / entryPrice
        : (entryPrice - exitPrice) / entryPrice;
      pricePnlUsd = ret * notionalUsd;
    }
    const pnlUsd = accrued + pricePnlUsd - feePerTradeUsd;
    equity += pnlUsd;
    trades.push({
      entryTs, exitTs, direction, entryAprPct: apr,
      fundingAccruedUsd: accrued, pricePnlUsd: pricePnlIncluded ? pricePnlUsd : null,
      feeUsd: feePerTradeUsd, pnlUsd, exitReason,
      holdingHours: (exitTs - entryTs) / 3600,
    });
    equityCurve.push({ ts: exitTs, equity });

    // Resume scanning at the first history point at/after exit.
    i = sorted.findIndex((p) => p.ts >= exitTs);
    if (i === -1) break;
  }

  const numTrades = trades.length;
  const totalPnlUsd = equity - initialCapital;
  const totalReturnPct = (totalPnlUsd / initialCapital) * 100;
  const wins = trades.filter((t) => t.pnlUsd > 0).length;
  const winRate = numTrades > 0 ? wins / numTrades : null;

  let maxDrawdownPct = 0;
  let peak = equityCurve[0].equity;
  for (const pt of equityCurve) {
    if (pt.equity > peak) peak = pt.equity;
    const dd = ((peak - pt.equity) / peak) * 100;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;
  }

  const warnings = [];
  if (coverageHours < 72) {
    warnings.push(
      `Low confidence: only ${coverageHours.toFixed(1)}h of funding history ` +
      '(< 72h). Backtest result is indicative only — do not treat it as reliable.',
    );
  } else if (coverageHours < 168) {
    warnings.push(`Limited history: ${coverageHours.toFixed(1)}h (< 1 week); treat results with caution.`);
  }
  if (numTrades === 0) warnings.push('No trades triggered: |funding APR| never exceeded the threshold in this history.');
  else if (numTrades < 5) warnings.push(`Only ${numTrades} trade(s) — win rate / drawdown are not statistically meaningful.`);
  if (!pricePnlIncluded) {
    warnings.push('No mark-price series supplied: returns are funding-only (price PnL = 0) and will overstate carry returns when price moves against the trade.');
  }

  const confidence = coverageHours < 72 || numTrades < 5 ? 'low'
    : coverageHours < 168 ? 'medium' : 'high';

  return {
    totalReturnPct,
    totalPnlUsd,
    winRate,
    maxDrawdownPct,
    numTrades,
    equityCurve,
    coverageHours,
    trades,
    confidence,
    warnings,
    fundingOnly: !pricePnlIncluded,
    pricePnlIncluded,
    rule: { thresholdAprPct, holdHours, stopLossPct, notionalUsd, feeBps },
    initialCapital,
  };
}

export default { backtest, paperTrade, hourlyRateToAprPct, aprPctToHourlyRate };
