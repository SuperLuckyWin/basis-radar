'use strict';
/* Basis Radar — static frontend. No CDN, no build step, vanilla JS + canvas.
   Data: fetch data/snapshot.json, fallback ../data/snapshot.json (see PLAN.md contract).
   If the snapshot is missing / unparseable / older than 1h, render clearly
   labelled DEMO data and show the DEMO DATA banner. Demo numbers are never
   presented as live data. */

const SNAPSHOT_URLS = ['data/snapshot.json', '../data/snapshot.json'];
const STALE_MS = 60 * 60 * 1000; // 1 hour

/* ---- Labelled demo data (sample only) ---- */
function demoHistory(base, seed) {
  const pts = [];
  const now = Date.now();
  for (let i = 24; i >= 0; i--) {
    const t = now - i * 60 * 60 * 1000;
    const wobble = Math.sin((i + seed) * 0.9) * 0.35 + Math.cos(i * 0.37 + seed) * 0.18;
    pts.push({ ts: Math.floor(t / 1000), rate: base * (1 + wobble) });
  }
  return pts;
}
const DEMO_SNAPSHOT = {
  generatedAt: new Date().toISOString(),
  source: 'DEMO — sample data for UI demonstration only (not live)',
  markets: [
    { symbol: 'SOL-PERP', venue: 'Jupiter', marketIndex: null, markPrice: 142.31, indexPrice: 142.25, basisBps: 4.2, fundingRateHourly: null, fundingRateApr: null, rateMechanism: 'borrow', borrowRateLongHourly: 0.000015, borrowRateShortHourly: 0.000012, borrowRateLongApr: 13.1, borrowRateShortApr: 10.5, carryRateHourly: 0.000015, carryRateApr: 13.1, openInterestUsd: 42200000, openInterestBase: 296500, volume24hUsd: 83600000, fundingHistory: demoHistory(0.000015, 1), carryScore: 86, carryDirection: 'both-pay-pool' },
    { symbol: 'BTC-PERP', venue: 'Jupiter', marketIndex: null, markPrice: 97420, indexPrice: 97405, basisBps: 1.5, fundingRateHourly: null, fundingRateApr: null, rateMechanism: 'borrow', borrowRateLongHourly: 0.000016, borrowRateShortHourly: 0.000014, borrowRateLongApr: 14.0, borrowRateShortApr: 12.3, carryRateHourly: 0.000016, carryRateApr: 14.0, openInterestUsd: 33700000, openInterestBase: 346, volume24hUsd: 36600000, fundingHistory: demoHistory(0.000016, 4), carryScore: 100, carryDirection: 'both-pay-pool' },
    { symbol: 'SOL-PERP', venue: 'GMX', marketIndex: null, markPrice: 142.28, indexPrice: 142.25, basisBps: 2.1, fundingRateHourly: 0.0000102, fundingRateApr: 9.0, rateMechanism: 'funding', carryRateHourly: 0.0000102, carryRateApr: 9.0, openInterestUsd: 1375000, openInterestBase: 9660, volume24hUsd: 48200000, fundingHistory: demoHistory(0.0000102, 7), carryScore: 64, carryDirection: 'long-pays-short' },
    { symbol: 'ETH-PERP', venue: 'GMX', marketIndex: null, markPrice: 3412.5, indexPrice: 3414.1, basisBps: -4.7, fundingRateHourly: -0.0000096, fundingRateApr: -8.4, rateMechanism: 'funding', carryRateHourly: -0.0000096, carryRateApr: -8.4, openInterestUsd: 1012000, openInterestBase: 297, volume24hUsd: 21500000, fundingHistory: demoHistory(-0.0000096, 2), carryScore: 50, carryDirection: 'short-pays-long' },
    { symbol: 'SOL-PERP', venue: 'Phoenix', marketIndex: null, markPrice: 142.30, indexPrice: 142.25, basisBps: 3.5, fundingRateHourly: null, fundingRateApr: null, rateMechanism: 'funding', carryRateHourly: null, carryRateApr: null, openInterestUsd: null, openInterestBase: null, volume24hUsd: 12400000, fundingHistory: [], carryScore: null, carryDirection: null, note: 'funding/OI need WebSocket, not yet connected' },
    { symbol: 'BTC-PERP', venue: 'Phoenix', marketIndex: null, markPrice: 97410, indexPrice: 97405, basisBps: 0.5, fundingRateHourly: null, fundingRateApr: null, rateMechanism: 'funding', carryRateHourly: null, carryRateApr: null, openInterestUsd: null, openInterestBase: null, volume24hUsd: 9800000, fundingHistory: [], carryScore: null, carryDirection: null, note: 'funding/OI need WebSocket, not yet connected' },
  ],
};

/* ---- State ---- */
let snapshot = null;
let isDemo = true;
let sortKey = 'carryScore';
let sortDir = -1; // -1 = descending
let expandedSymbol = null;

/* ---- Formatting ---- */
const fmtUsd = (n) => {
  if (n == null || !isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (abs >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + n.toFixed(2);
};
const fmtPrice = (n) => {
  if (n == null || !isFinite(n)) return '—';
  if (n === 0) return '0';
  if (Math.abs(n) < 0.01) return n.toPrecision(3);
  if (Math.abs(n) < 10) return n.toFixed(3);
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
};
const fmtHourlyPct = (r) => (r == null || !isFinite(r) ? '—' : (r * 100).toFixed(4) + '%');
const fmtApr = (m) => {
  const apr = aprOf(m);
  return apr == null ? '—' : (apr >= 0 ? '+' : '') + apr.toFixed(1) + '%';
};
/* Unified carry rate: GMX = classic funding, Jupiter = long-side borrow,
   Phoenix = null (WebSocket-only, not yet connected). Never fall back to
   fundingRateHourly for a borrow market — Jupiter has no funding to receive. */
const aprOf = (m) => {
  if (m.carryRateApr != null && isFinite(m.carryRateApr)) return m.carryRateApr;
  if (m.carryRateHourly != null && isFinite(m.carryRateHourly)) return m.carryRateHourly * 24 * 365 * 100;
  if (m.fundingRateApr != null && isFinite(m.fundingRateApr)) return m.fundingRateApr;
  if (m.fundingRateHourly != null && isFinite(m.fundingRateHourly)) return m.fundingRateHourly * 24 * 365 * 100;
  return null;
};
const carryHourlyOf = (m) => {
  if (m.carryRateHourly != null && isFinite(m.carryRateHourly)) return m.carryRateHourly;
  return m.fundingRateHourly != null && isFinite(m.fundingRateHourly) ? m.fundingRateHourly : null;
};
const isBorrow = (m) => m.rateMechanism === 'borrow' || m.carryDirection === 'both-pay-pool';
const isPhoenixNoRate = (m) => m.venue === 'Phoenix' && carryHourlyOf(m) == null;
const rowKey = (m) => (m.venue || '') + ':' + m.symbol; // symbols repeat across venues
const mechBadge = (m) => {
  if (isBorrow(m)) return '<span class="mech-badge mech-borrow" title="Borrow fee: both long and short pay the JLP pool — nobody receives funding">borrow</span>';
  if (isPhoenixNoRate(m)) return '<span class="mech-badge mech-none" title="Funding/OI need WebSocket, not yet connected">no rate yet</span>';
  return '<span class="mech-badge mech-funding" title="Classic funding rate: one side pays the other">funding</span>';
};
const PHOENIX_NOTE = 'funding/OI need WebSocket, not yet connected';
const signed = (n, digits) => (n == null || !isFinite(n) ? '—' : (n >= 0 ? '+' : '') + n.toFixed(digits));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---- Data loading ---- */
/* Try each snapshot location in order; return the first response that is OK. */ async function fetchSnapshot() {   for (const url of SNAPSHOT_URLS) {     const res = await fetch(url, { cache: 'no-store' });     if (res.ok) return res;   }   return null; } async function loadSnapshot() {
  try {
    const res = await fetchSnapshot();
    if (!res) return { snapshot: DEMO_SNAPSHOT, isDemo: true, reason: 'snapshot not found at ' + SNAPSHOT_URLS.join(' / ') };
    const data = await res.json();
    if (!data || !Array.isArray(data.markets) || data.markets.length === 0) {
      return { snapshot: DEMO_SNAPSHOT, isDemo: true, reason: 'snapshot has no markets' };
    }
    const gen = Date.parse(data.generatedAt);
    if (!isFinite(gen)) return { snapshot: DEMO_SNAPSHOT, isDemo: true, reason: 'snapshot has no valid generatedAt' };
    if (Date.now() - gen > STALE_MS) {
      return { snapshot: DEMO_SNAPSHOT, isDemo: true, reason: 'snapshot is stale (' + new Date(gen).toISOString() + ')' };
    }
    return { snapshot: data, isDemo: false, reason: '' };
  } catch (e) {
    return { snapshot: DEMO_SNAPSHOT, isDemo: true, reason: String(e && e.message || e) };
  }
}

function normalise(m) {
  // Fill derived fields the contract may omit, without inventing prices/rates.
  const out = Object.assign({}, m);
  if (out.carryScore == null) {
    const aprs = (snapshot.markets || []).map((x) => aprOf(x)).filter((v) => v != null).map((v) => Math.abs(v)).sort((a, b) => a - b);
    const mineRaw = aprOf(out);
    const mine = mineRaw == null ? null : Math.abs(mineRaw); // Math.abs(null) is 0 — never let a null rate become 0
    if (mine == null || aprs.length < 2) { out.carryScore = null; }
    else {
      const rank = aprs.indexOf(mine);
      out.carryScore = Math.round((rank / (aprs.length - 1)) * 100);
    }
  }
  if (!out.carryDirection) {
    // Borrow markets: both sides pay the pool — never derive a payer direction.
    // Phoenix (no rate): leave null, do not invent a direction.
    if (isBorrow(out)) out.carryDirection = 'both-pay-pool';
    else if (out.fundingRateHourly != null) out.carryDirection = out.fundingRateHourly >= 0 ? 'long-pays-short' : 'short-pays-long';
    else out.carryDirection = null;
  }
  if (out.basisBps == null && out.markPrice != null && out.indexPrice) {
    out.basisBps = ((out.markPrice - out.indexPrice) / out.indexPrice) * 10000;
  }
  return out;
}

/* ---- Rendering: header / banner ---- */
function renderMeta() {
  document.getElementById('updated-at').textContent = snapshot.generatedAt
    ? new Date(snapshot.generatedAt).toLocaleString('en-GB', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '—';
  document.getElementById('data-source').textContent = snapshot.source || '—';
  document.getElementById('market-count').textContent = String((snapshot.markets || []).length);
  const feed = document.getElementById('feed-status');
  feed.innerHTML = isDemo
    ? '<span class="dot dot-amber"></span>DEMO DATA'
    : '<span class="dot dot-green"></span>LIVE';
  document.getElementById('footer-feed').textContent = isDemo
    ? 'Feed: DEMO DATA — live feed unavailable'
    : 'Feed: live snapshot · ' + (snapshot.source || '');
  document.getElementById('demo-banner').style.display = isDemo ? '' : 'none';
}

/* ---- Rendering: opportunities ---- */
function renderOpportunities(markets) {
  const top = [...markets].filter((m) => m.carryScore != null)
    .sort((a, b) => (b.carryScore || 0) - (a.carryScore || 0)).slice(0, 3);
  const el = document.getElementById('opportunities');
  el.innerHTML = top.map((m, i) => {
    const apr = aprOf(m);
    const rate = carryHourlyOf(m);
    const borrow = isBorrow(m);
    const paysShort = m.carryDirection === 'long-pays-short';
    const dirLabel = borrow ? 'Both sides pay borrow to the pool'
      : paysShort ? 'Longs pay shorts' : 'Shorts pay longs';
    const dirCls = borrow ? 'pay-borrow' : (paysShort ? 'pay-short' : 'pay-long');
    return '<article class="opp-card opp-' + (i + 1) + '">' +
      '<div class="opp-rank">#' + (i + 1) + ' carry opportunity</div>' +
      '<div class="opp-symbol">' + esc(m.symbol) + ' ' + mechBadge(m) + '</div>' +
      '<div class="opp-stats">' +
      '<span class="k">Carry score</span><span class="v">' + (m.carryScore ?? '—') + ' / 100</span>' +
      '<span class="k">' + (borrow ? 'Borrow APR' : 'Funding APR') + '</span><span class="v ' + (apr >= 0 ? 'pos' : 'neg') + '">' + fmtApr(m) + '</span>' +
      '<span class="k">' + (borrow ? 'Borrow / hour' : 'Funding / hour') + '</span><span class="v">' + fmtHourlyPct(rate) + '</span>' +
      '<span class="k">Open interest</span><span class="v">' + fmtUsd(m.openInterestUsd) + '</span>' +
      '</div>' +
      '<div class="score-bar"><div class="score-fill' + (m.carryScore >= 80 ? ' high' : '') + '" style="width:' + Math.max(0, Math.min(100, m.carryScore || 0)) + '%"></div></div>' +
      '<span class="opp-direction ' + dirCls + '">' +
      dirLabel + (borrow ? ' · $' + (Math.abs(rate || 0) * 10000 * 24).toFixed(2) + ' / $10k / day (long side)' : (apr != null ? ' · $' + (Math.abs(apr) / 100 * 10000 / 365 / 24).toFixed(2) + ' / $10k / h' : '')) +
      '</span></article>';
  }).join('');
}

/* ---- Rendering: radar table ---- */
/* Nulls always sort last, in either direction — never treated as 0. */
function sortedMarkets(markets) {
  const valOf = (m) => sortKey === 'fundingRateApr' ? aprOf(m) : m[sortKey];
  return [...markets].sort((a, b) => {
    const av = valOf(a), bv = valOf(b);
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    return (av - bv) * sortDir;
  });
}

function paysPill(m) {
  if (isBorrow(m)) return '<span class="pill pay-borrow">both pay pool</span>';
  if (m.carryDirection === 'long-pays-short') return '<span class="pill pay-short">long → short</span>';
  if (m.carryDirection === 'short-pays-long') return '<span class="pill pay-long">short → long</span>';
  return '<span class="pill pay-none" title="' + esc(PHOENIX_NOTE) + '">—</span>';
}

function renderTable(markets) {
  const body = document.getElementById('radar-body');
  document.getElementById('table-empty').hidden = markets.length > 0;
  const rows = sortedMarkets(markets).map((m) => {
    const apr = aprOf(m);
    const rate = carryHourlyOf(m);
    const selected = expandedSymbol === rowKey(m);
    let html = '<tr class="market-row' + (selected ? ' selected' : '') + '" data-symbol="' + esc(rowKey(m)) + '" tabindex="0">' +
      '<td class="symbol">' + esc(m.symbol) + '<small>' + esc(m.venue || '—') + ' · ' + mechBadge(m) + '</small></td>' +
      '<td class="num ' + ((rate || 0) >= 0 ? 'pos' : 'neg') + '">' + fmtHourlyPct(rate) + (isPhoenixNoRate(m) ? '<br><small class="null-note">' + esc(PHOENIX_NOTE) + '</small>' : '') + '</td>' +
      '<td class="num ' + ((apr || 0) >= 0 ? 'pos' : 'neg') + '">' + fmtApr(m) + '</td>' +
      '<td class="num">' + fmtUsd(m.openInterestUsd) + (m.openInterestUsd == null && m.venue === 'Phoenix' ? '<br><small class="null-note">' + esc(PHOENIX_NOTE) + '</small>' : '') + '</td>' +
      '<td class="num">' + fmtPrice(m.markPrice) + '</td>' +
      '<td class="num ' + ((m.basisBps || 0) >= 0 ? 'pos' : 'neg') + '">' + (m.basisBps == null ? '—' : signed(m.basisBps, 1) + ' bps') + '</td>' +
      '<td class="num">' + fmtUsd(m.volume24hUsd) + '</td>' +
      '<td><div class="score-cell"><div class="score-bar"><div class="score-fill' + ((m.carryScore || 0) >= 80 ? ' high' : '') + '" style="width:' + Math.max(0, Math.min(100, m.carryScore || 0)) + '%"></div></div><span class="score-num">' + (m.carryScore ?? '—') + '</span></div></td>' +
      '<td>' + paysPill(m) + '</td>' +
      '</tr>';
    if (selected) html += detailRow(m);
    return html;
  }).join('');
  body.innerHTML = rows;
  document.querySelectorAll('th.sortable').forEach((th) => {
    th.classList.toggle('sorted', th.dataset.sort === sortKey);
    th.querySelector('.sort-hint').textContent = th.dataset.sort === sortKey ? (sortDir === -1 ? '↓' : '↑') : '↕';
  });
  if (expandedSymbol) {
    const m = markets.find((x) => rowKey(x) === expandedSymbol);
    if (m) drawSparkline(m);
  }
}

function carryRead(m) {
  const apr = aprOf(m);
  const rate = carryHourlyOf(m);
  const basisTxt = m.basisBps == null ? 'basis not reported'
    : 'basis ' + signed(m.basisBps, 1) + ' bps (mark ' + (m.basisBps >= 0 ? 'above' : 'below') + ' index)';
  const tail = ' Carry score ' + (m.carryScore ?? '—') +
    '/100, ' + basisTxt + ', OI ' + fmtUsd(m.openInterestUsd) + '.';
  if (isPhoenixNoRate(m)) {
    return '<strong>' + esc(m.symbol) + ' (' + esc(m.venue || '') + '):</strong> no carry rate, funding or OI in this snapshot — ' +
      esc(PHOENIX_NOTE) + '. Mark ' + fmtPrice(m.markPrice) + ', 24h volume ' + fmtUsd(m.volume24hUsd) + ', ' + basisTxt + '. ' +
      'No carry signal can be read from this market until the WebSocket feed is connected.';
  }
  if (isBorrow(m)) {
    // Borrow: BOTH sides pay the pool. There is no funding to receive here.
    const longH = m.borrowRateLongHourly != null ? m.borrowRateLongHourly : rate;
    const shortH = m.borrowRateShortHourly;
    const per10kDayLong = Math.abs(longH || 0) * 10000 * 24;
    const shortTxt = shortH != null
      ? ' Shorts pay their own borrow rate of ' + fmtHourlyPct(shortH) + '/h (about $' + (Math.abs(shortH) * 10000 * 24).toFixed(2) + ' per $10,000 per day).'
      : '';
    return '<strong>' + esc(m.symbol) + ' (' + esc(m.venue || '') + '):</strong> borrow cost ' + fmtHourlyPct(rate) + '/h (' + fmtApr(m) +
      ' APR, long side) — <strong>both longs and shorts pay borrow fees to the JLP pool; nobody receives funding</strong>. ' +
      'A long of $10,000 costs about <strong>$' + per10kDayLong.toFixed(2) + ' per day</strong> in borrow.' + shortTxt + tail +
      ' Holding either side is a cost, not income — the carry edge here is paying the lower borrow rate, not collecting funding.';
  }
  const paysShort = m.carryDirection === 'long-pays-short';
  const per10kDay = Math.abs(rate || 0) * 10000 * 24;
  const receiver = paysShort ? 'short' : 'long';
  const payer = paysShort ? 'long' : 'short';
  return '<strong>' + esc(m.symbol) + ':</strong> funding ' + fmtHourlyPct(rate) + '/h (' + fmtApr(m) +
    ' APR) — ' + payer + 's pay ' + receiver + 's about <strong>$' + per10kDay.toFixed(2) +
    ' per $10,000 notional per day</strong>.' + tail + ' ' +
    (apr != null && Math.abs(apr) >= 50
      ? 'That is a strong carry signal: the ' + receiver + ' side is being paid unusually well to hold the position.'
      : apr != null && Math.abs(apr) >= 15
        ? 'A moderate carry: worth watching, but the edge is thin once fees and mark moves are counted.'
        : 'Carry here is small — funding alone is unlikely to justify a position.');
}

function detailRow(m) {
  const hist = Array.isArray(m.fundingHistory) ? m.fundingHistory : [];
  const spanH = hist.length > 1 ? Math.round((hist[hist.length - 1].ts - hist[0].ts) / 3600) : 0;
  const rateLabel = isBorrow(m) ? 'Borrow rate history' : 'Funding rate history';
  const histNote = isPhoenixNoRate(m)
    ? '<p class="sim-explain">No history in this snapshot — ' + esc(PHOENIX_NOTE) + '.</p>'
    : '';
  return '<tr class="detail-row"><td colspan="9"><div class="detail-grid">' +
    '<div><h3>' + rateLabel + ' — last ' + (spanH || 24) + 'h</h3>' +
    '<div class="spark-wrap"><canvas id="spark-' + esc(rowKey(m)) + '" width="640" height="110" aria-label="' + rateLabel + ' sparkline for ' + esc(m.symbol) + '"></canvas>' +
    '<div class="spark-legend"><span id="spark-min-' + esc(rowKey(m)) + '"></span><span>' + (isBorrow(m) ? 'hourly borrow rate' : 'hourly funding rate') + '</span><span id="spark-max-' + esc(rowKey(m)) + '"></span></div></div>' + histNote + '</div>' +
    '<div><h3>Carry read</h3><p class="carry-read">' + carryRead(m) + '</p>' +
    '<div class="detail-stats">' +
    '<div><div class="k">Mark</div><div class="v">' + fmtPrice(m.markPrice) + '</div></div>' +
    '<div><div class="k">Index</div><div class="v">' + fmtPrice(m.indexPrice) + '</div></div>' +
    '<div><div class="k">OI (base)</div><div class="v">' + (m.openInterestBase != null ? Number(m.openInterestBase).toLocaleString('en-US') : '—') + '</div></div>' +
    '<div><div class="k">24h volume</div><div class="v">' + fmtUsd(m.volume24hUsd) + '</div></div>' +
    '</div></div></div></td></tr>';
}

function drawSparkline(m) {
  const canvas = document.getElementById('spark-' + rowKey(m));
  if (!canvas) return;
  const hist = (Array.isArray(m.fundingHistory) ? m.fundingHistory : []).filter((p) => p && isFinite(p.rate));
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height, pad = 10;
  ctx.clearRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(139,155,180,.18)'; ctx.lineWidth = 1;
  for (let i = 1; i <= 3; i++) { const y = pad + (H - 2 * pad) * i / 4; ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(W - pad, y); ctx.stroke(); }
  if (hist.length < 2) {
    ctx.fillStyle = '#8b9bb4'; ctx.font = '13px sans-serif';
    ctx.fillText(isPhoenixNoRate(m) ? 'No history: funding/OI need WebSocket, not yet connected.' : 'No history in this snapshot yet.', pad + 6, H / 2);
    return;
  }
  const rates = hist.map((p) => p.rate);
  let min = Math.min(...rates), max = Math.max(...rates);
  if (min === max) { min -= Math.abs(min) * 0.1 + 0.00001; max += Math.abs(max) * 0.1 + 0.00001; }
  const lo = Math.min(min, 0), hi = Math.max(max, 0);
  const x = (i) => pad + (W - 2 * pad) * i / (hist.length - 1);
  const y = (r) => pad + (H - 2 * pad) * (1 - (r - lo) / (hi - lo));
  // zero line
  ctx.strokeStyle = 'rgba(226,232,240,.35)'; ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(pad, y(0)); ctx.lineTo(W - pad, y(0)); ctx.stroke(); ctx.setLineDash([]);
  // area + line
  const last = rates[rates.length - 1];
  const colour = last >= 0 ? '#34d399' : '#f87171';
  ctx.beginPath(); hist.forEach((p, i) => i === 0 ? ctx.moveTo(x(i), y(p.rate)) : ctx.lineTo(x(i), y(p.rate)));
  ctx.strokeStyle = colour; ctx.lineWidth = 2; ctx.stroke();
  ctx.lineTo(x(hist.length - 1), y(0)); ctx.lineTo(x(0), y(0)); ctx.closePath();
  ctx.fillStyle = last >= 0 ? 'rgba(52,211,153,.12)' : 'rgba(248,113,113,.12)'; ctx.fill();
  // last point
  ctx.beginPath(); ctx.arc(x(hist.length - 1), y(last), 3.5, 0, Math.PI * 2); ctx.fillStyle = colour; ctx.fill();
  const minEl = document.getElementById('spark-min-' + rowKey(m));
  const maxEl = document.getElementById('spark-max-' + rowKey(m));
  if (minEl) minEl.textContent = 'min ' + (min * 100).toFixed(4) + '%';
  if (maxEl) maxEl.textContent = 'max ' + (max * 100).toFixed(4) + '%';
}

/* ---- Simulator (estimate only — snapshot rate, mark held flat) ---- */
function populateSim(markets) {
  const sel = document.getElementById('sim-market');
  sel.innerHTML = markets.map((m) => {
    const apr = fmtApr(m);
    const tag = isBorrow(m) ? 'borrow' : isPhoenixNoRate(m) ? 'no rate yet' : 'funding';
    return '<option value="' + esc(rowKey(m)) + '">' + esc(m.venue || '') + ' ' + esc(m.symbol) + ' — ' + apr + ' APR · ' + tag + '</option>';
  }).join('');
}

function runSim(e) {
  if (e) e.preventDefault();
  const markets = (snapshot.markets || []).map(normalise);
  const key = document.getElementById('sim-market').value;
  const side = document.getElementById('sim-side').value;
  const notional = parseFloat(document.getElementById('sim-notional').value);
  const hours = parseFloat(document.getElementById('sim-hours').value);
  const out = document.getElementById('sim-result');
  const m = markets.find((x) => rowKey(x) === key);
  if (!m || !isFinite(notional) || notional <= 0 || !isFinite(hours) || hours <= 0) {
    out.innerHTML = '<p class="sim-placeholder">Enter a valid notional and hold time.</p>';
    return;
  }
  // Phoenix / no carry rate: nothing to estimate from — say so, do not use 0.
  if (carryHourlyOf(m) == null) {
    out.innerHTML = '<p class="sim-placeholder">No carry estimate for <strong>' + esc(m.symbol) + ' (' + esc(m.venue || '') + ')</strong> — ' + esc(PHOENIX_NOTE) + '. Pick a Jupiter (borrow) or GMX (funding) market instead.</p>';
    return;
  }
  const borrow = isBorrow(m);
  let fundingPnl, rateLabel, rateTxt, explain;
  if (borrow) {
    // Borrow market: BOTH sides pay the pool. Long pays borrowRateLongHourly,
    // short pays borrowRateShortHourly. Nobody receives funding.
    const rate = side === 'long'
      ? (m.borrowRateLongHourly != null ? m.borrowRateLongHourly : carryHourlyOf(m))
      : (m.borrowRateShortHourly != null ? m.borrowRateShortHourly : carryHourlyOf(m));
    fundingPnl = -notional * rate * hours; // always a cost
    rateLabel = 'Est. borrow cost';
    rateTxt = fmtHourlyPct(rate) + '/h';
    explain = 'a <strong>' + side + ' ' + esc(m.symbol) + ' (' + esc(m.venue || '') + ')</strong> of <code>$' + notional.toLocaleString('en-US') + '</code> held <code>' + hours + 'h</code> at the snapshot ' + side + '-side borrow rate of <code>' + rateTxt + '</code> would pay about <strong>$' + Math.abs(fundingPnl).toFixed(2) + '</strong> in borrow fees to the JLP pool. ' +
      'On Jupiter both sides pay borrow — there is no funding to receive, so this panel shows a cost for either direction. ' +
      'Mark price is assumed unchanged, so this is borrow cost only — a real trade also gains/loses on price moves, fees and slippage.';
  } else {
    const rate = m.fundingRateHourly != null ? m.fundingRateHourly : carryHourlyOf(m);
    // Longs pay `notional * rate` per hour when rate > 0; shorts receive it.
    const hourlyPaymentByLong = notional * rate;
    fundingPnl = side === 'long' ? -hourlyPaymentByLong * hours : hourlyPaymentByLong * hours;
    rateLabel = 'Est. funding PnL';
    rateTxt = fmtHourlyPct(rate) + '/h';
    explain = 'a <strong>' + side + ' ' + esc(m.symbol) + '</strong> of <code>$' + notional.toLocaleString('en-US') + '</code> held <code>' + hours + 'h</code> at the snapshot funding rate of <code>' + rateTxt + '</code> would ' + (fundingPnl >= 0 ? 'receive' : 'pay') + ' about <strong>$' + Math.abs(fundingPnl).toFixed(2) + '</strong> in funding. ' +
      'Mark price is assumed unchanged, so this is funding only — a real trade also gains/loses on price moves, fees and slippage. The full backtest engine (historical funding, fees, drawdown) is not yet connected.';
  }
  const perDay = fundingPnl / Math.max(hours / 24, 1e-9);
  const cls = fundingPnl >= 0 ? 'pos' : 'neg';
  out.innerHTML = '<div class="sim-grid">' +
    '<div><div class="k">' + rateLabel + '</div><div class="v big ' + cls + '">' + (fundingPnl >= 0 ? '+' : '−') + '$' + Math.abs(fundingPnl).toFixed(2) + '</div></div>' +
    '<div><div class="k">Per day</div><div class="v ' + cls + '">' + (perDay >= 0 ? '+' : '−') + '$' + Math.abs(perDay).toFixed(2) + '</div></div>' +
    '<div><div class="k">Per hour</div><div class="v">' + (fundingPnl / hours >= 0 ? '+' : '−') + '$' + Math.abs(fundingPnl / hours).toFixed(2) + '</div></div>' +
    '<div><div class="k">Return on notional</div><div class="v ' + cls + '">' + signed(fundingPnl / notional * 100, 2) + '%</div></div>' +
    '</div>' +
    '<p class="sim-explain">Estimate only — ' + (isDemo ? '<strong>DEMO DATA</strong>, ' : '') + explain + '</p>';
}

/* ---- Init ---- */
async function init() {
  const loaded = await loadSnapshot();
  snapshot = loaded.snapshot;
  isDemo = loaded.isDemo;
  if (isDemo && loaded.reason) console.warn('[Basis Radar] live snapshot unavailable, using DEMO data:', loaded.reason);
  const markets = (snapshot.markets || []).map(normalise);
  renderMeta();
  renderOpportunities(markets);
  renderTable(markets);
  populateSim(markets);

  document.getElementById('radar-body').addEventListener('click', (e) => {
    const row = e.target.closest('tr.market-row');
    if (!row) return;
    expandedSymbol = expandedSymbol === row.dataset.symbol ? null : row.dataset.symbol;
    renderTable(markets);
  });
  document.getElementById('radar-body').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target.closest('tr.market-row');
    if (!row) return;
    e.preventDefault();
    expandedSymbol = expandedSymbol === row.dataset.symbol ? null : row.dataset.symbol;
    renderTable(markets);
  });
  document.querySelectorAll('th.sortable').forEach((th) => {
    const toggle = () => {
      if (sortKey === th.dataset.sort) sortDir = -sortDir;
      else { sortKey = th.dataset.sort; sortDir = -1; }
      renderTable(markets);
    };
    th.addEventListener('click', toggle);
    th.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
  });
  document.getElementById('sim-form').addEventListener('submit', runSim);
  document.getElementById('sim-market').addEventListener('change', () => {
    if (document.getElementById('sim-result').querySelector('.sim-grid')) runSim();
  });
}

document.addEventListener('DOMContentLoaded', init);
