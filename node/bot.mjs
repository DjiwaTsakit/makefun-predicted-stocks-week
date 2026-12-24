// Cilacap Santa Steady Equities — live paper-trading bot for predicted.gg.
//
// Race: make.fun predicted-stocks-week-01. Five NYSE sessions in the scoring
// window (23, 24, 28, 29, 30 Dec 2026); this bot trades the four that remain
// after entry: the Christmas Eve half session, then 28/29/30 Dec, and is
// flat well before the 30 Dec 22:13 UTC deadline.
//
// Why this shape (MPPM, gamma = 10): the score punishes variance and a bad
// day far more than it rewards a lottery ticket, and paid places must beat
// cash par (MPPM > 0). So: a diversified long-only ETF basket at half gross
// (50% of equity, effective beta lower thanks to GLD/XLP/XLV), entered in
// two tranches, with hard day/cumulative
// drawdown caps, a profit lock, no overnight exposure over the Christmas
// weekend, half-size overnight holds on 28/29 Dec, and a full flatten into
// the final close. Market context at entry (23 Dec close): S&P 500 +0.82%
// to 7,378, Nasdaq +1.14%, Dow first close above 50,000, VIX 15.68, futures
// firmer after the US-China trade-truce extension — momentum up into the
// Santa Claus rally window, but thin holiday volume, a hot PCE print and
// chip-policy overhang argue for low gross, not leverage.
//
// The bot needs no external quote feed: sizing comes from 2-share probe
// fills (their average fill price prices the rest of the tranche), and risk
// control reads account equity directly. Every race order is tagged
// mf1.<commit8>.<n> with n persisted and reconciled against the venue's
// order list on restart, so a crash never duplicates an order.

import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';

export const BASKET = [
  { symbol: 'SPY', weight: 0.120 },
  { symbol: 'QQQ', weight: 0.110 },
  { symbol: 'DIA', weight: 0.070 },
  { symbol: 'IWM', weight: 0.050 },
  { symbol: 'GLD', weight: 0.060 },
  { symbol: 'XLP', weight: 0.045 },
  { symbol: 'XLV', weight: 0.045 },
];
export const GROSS = BASKET.reduce((s, b) => s + b.weight, 0); // 0.50

export const SESSIONS = [
  { date: '2026-12-24', open: '2026-12-24T14:30:00Z', close: '2026-12-24T18:00:00Z', keepOvernight: 0 },
  { date: '2026-12-28', open: '2026-12-28T14:30:00Z', close: '2026-12-28T21:00:00Z', keepOvernight: 0.5 },
  { date: '2026-12-29', open: '2026-12-29T14:30:00Z', close: '2026-12-29T21:00:00Z', keepOvernight: 0.5 },
  { date: '2026-12-30', open: '2026-12-30T14:30:00Z', close: '2026-12-30T21:00:00Z', keepOvernight: 0 },
];

export const RISK = {
  dayStop: -0.0035,        // flatten + halt for the day at -0.35% day PnL
  cumStop: -0.0090,        // flatten + halt everything at -0.90% cumulative
  profitLockAt: 0.0060,    // at +0.60% cumulative, trim to 45% size
  profitLockScale: 0.45,
  profitHaltAt: 0.0110,    // at +1.10% cumulative, flatten and stop
  addOnlyAboveDayPnl: -0.0012, // second tranche only if the day is not already slipping
  trailArmDayPnl: 0.0025,  // trailing trim arms after a +0.25% day peak
  trailKeepFraction: 0.4,  // trim half if day PnL retraces to 40% of peak
};

export function sessionAt(now) {
  for (const s of SESSIONS) {
    if (now >= new Date(s.open) && now < new Date(s.close)) return s;
  }
  return null;
}

export function nextSession(now) {
  return SESSIONS.find((s) => now < new Date(s.close)) || null;
}

export function targetNotionals(equity, scale = 1) {
  return BASKET.map((b) => ({ symbol: b.symbol, notional: equity * b.weight * scale }));
}

// Pure risk decision, unit-tested: returns the action for this poll.
export function decideRisk({ cumPnl, dayPnl, dayPeakPnl, locked, trimmedToday }) {
  if (cumPnl >= RISK.profitHaltAt) return 'flatten-halt-all';
  if (cumPnl <= RISK.cumStop) return 'flatten-halt-all';
  if (dayPnl <= RISK.dayStop) return 'flatten-halt-day';
  if (!locked && cumPnl >= RISK.profitLockAt) return 'profit-lock-trim';
  if (!trimmedToday && dayPeakPnl >= RISK.trailArmDayPnl &&
      dayPnl <= RISK.trailKeepFraction * dayPeakPnl) return 'trailing-trim';
  return 'hold';
}

const API = 'https://api.predicted.gg';
const KEY = process.env.CT_API_KEY || '';
const COMMIT8 = (process.env.RACE_COMMIT8 || 'devlocal').slice(0, 8);
const STATE_PATH = process.env.BOT_STATE || new URL('./bot-state.json', import.meta.url).pathname;
const POLL_SEC = Number(process.env.POLL_INTERVAL_SEC || 300);
const DRY = process.env.DRY_RUN === '1';

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

function loadState() {
  if (existsSync(STATE_PATH)) {
    try { return JSON.parse(readFileSync(STATE_PATH, 'utf8')); } catch { /* fall through */ }
  }
  return {
    seq: 0, done: false, haltedAll: false, locked: false,
    days: {}, // date -> {startEquity, peakDayPnl, trancheA, trancheB, trimmed, overnightTrim, halted}
  };
}

function saveState(state) {
  // Atomic replace: a crash mid-write must not corrupt the state file and
  // lose halt/tranche/locked flags.
  const tmp = `${STATE_PATH}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  renameSync(tmp, STATE_PATH);
}

async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json', ...(opts.headers || {}) },
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 300) }; }
  if (!res.ok) {
    const err = new Error(`${opts.method || 'GET'} ${path} -> ${res.status} ${text.slice(0, 300)}`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

async function getAccount() {
  const a = await api('/v1/account');
  return { equity: num(a.equity), cash: num(a.cash), longValue: num(a.long_market_value) };
}

async function getPositions() {
  const d = await api('/v1/positions');
  const items = d.items || d.positions || [];
  return items.map((p) => {
    const qty = num(p.qty ?? p.quantity ?? p.shares);
    const avg = num(p.avg_entry_price ?? p.average_price ?? p.avg_price ?? p.entry_price);
    const mark = num(p.current_price ?? p.mark_price ?? p.last_price ?? p.price) || avg;
    const value = num(p.market_value ?? p.value) || qty * mark;
    return { symbol: p.symbol, qty, avg, mark, value };
  }).filter((p) => p.symbol && Math.abs(p.qty) > 1e-9);
}

// On restart, never reuse a client_order_id the venue already accepted.
async function reconcileSeq(state) {
  try {
    const d = await api('/v1/orders?limit=200');
    const prefix = `mf1.${COMMIT8}.`;
    for (const o of d.items || []) {
      const id = String(o.client_order_id || '');
      if (id.startsWith(prefix)) {
        const n = Number(id.slice(prefix.length));
        if (Number.isFinite(n) && n > state.seq) state.seq = n;
      }
    }
    log('reconciled seq to', state.seq);
  } catch (e) {
    log('reconcile failed (continuing with persisted seq):', e.message);
  }
}

async function placeOrder(state, { symbol, side, qty }) {
  state.seq += 1;
  const clientOrderId = `mf1.${COMMIT8}.${state.seq}`;
  saveState(state); // persist before sending: a crash must not reuse the id
  const payload = {
    client_order_id: clientOrderId,
    symbol,
    asset_class: 'stock',
    side,
    qty: qty.toFixed(6),
    type: 'market',
    time_in_force: 'gtc',
  };
  if (DRY) {
    log('DRY order', JSON.stringify(payload));
    return { dry: true };
  }
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await api('/v1/orders', { method: 'POST', body: JSON.stringify(payload) });
      log('order', clientOrderId, side, symbol, payload.qty, JSON.stringify(r).slice(0, 400));
      return r;
    } catch (e) {
      lastErr = e;
      log('order attempt', attempt, 'failed', clientOrderId, e.message);
      if (e.status === 422 || e.status === 400) break; // rejected: retrying the same order will not help
      await sleep(5000 * attempt); // same client_order_id: the venue dedupes a retry
    }
  }
  throw lastErr;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Buy toward target notionals. First a 2-share probe per name so the fill
// price sizes the remainder; names already held are topped up by value.
async function buyToward(state, targets) {
  let placed = 0;
  let atTarget = 0;
  const held = new Map((await getPositions()).map((p) => [p.symbol, p]));
  const probes = [];
  for (const t of targets) {
    const pos = held.get(t.symbol);
    if (!pos && t.notional > 300) probes.push(t);
  }
  for (const t of probes) {
    try { await placeOrder(state, { symbol: t.symbol, side: 'buy', qty: 2 }); placed += 1; }
    catch (e) { log('probe failed', t.symbol, e.message); }
  }
  if (probes.length) await sleep(8000); // let probe fills settle into positions
  const after = new Map((await getPositions()).map((p) => [p.symbol, p]));
  for (const t of targets) {
    const pos = after.get(t.symbol);
    const price = pos && (pos.mark || pos.avg);
    if (!price) { log('no price for', t.symbol, '- skipping top-up this tranche'); continue; }
    const missing = t.notional - (pos ? pos.value : 0);
    if (missing < 150) { atTarget += 1; continue; }
    try { await placeOrder(state, { symbol: t.symbol, side: 'buy', qty: missing / price }); placed += 1; }
    catch (e) { log('buy failed', t.symbol, e.message); }
  }
  // Caller only marks the tranche done when something actually traded or
  // every name was already at target; otherwise the next poll retries.
  return { placed, atTarget, total: targets.length };
}

async function sellFraction(state, fraction, why) {
  const positions = await getPositions();
  if (!positions.length) { log(why, ': already flat'); return { failed: 0 }; }
  let failed = 0;
  for (const p of positions) {
    if (p.qty <= 0) continue;
    const qty = Math.floor(p.qty * fraction * 1e6) / 1e6;
    if (qty < 1e-6) continue;
    try { await placeOrder(state, { symbol: p.symbol, side: 'sell', qty }); }
    catch (e) { failed += 1; log('sell failed', p.symbol, e.message); }
  }
  log(why, ': sold fraction', fraction, 'of', positions.length, 'positions, failed', failed);
  return { failed };
}

function dayState(state, date, equity) {
  if (!state.days[date]) {
    state.days[date] = {
      startEquity: equity, peakDayPnl: 0,
      trancheA: false, trancheB: false, trimmed: false,
      overnightTrim: false, halted: false,
    };
    saveState(state);
  }
  return state.days[date];
}

async function tick(state) {
  const now = new Date();
  const { equity, longValue } = await getAccount();
  const cumPnl = equity / 100000 - 1;
  const session = sessionAt(now);
  log('tick equity', equity.toFixed(2), 'cumPnl', (cumPnl * 100).toFixed(3) + '%',
      'longValue', longValue.toFixed(2), 'session', session ? session.date : 'none');

  if (state.haltedAll) {
    if (session && longValue > 50) await sellFraction(state, 1, 'halted-all flatten');
    return;
  }
  if (!session) {
    const nxt = nextSession(now);
    if (!nxt) {
      state.done = true;
      saveState(state);
      log('race window over, final equity', equity.toFixed(2));
    }
    return;
  }

  const day = dayState(state, session.date, equity);
  const dayPnl = equity / day.startEquity - 1;
  if (dayPnl > day.peakDayPnl) { day.peakDayPnl = dayPnl; saveState(state); }

  const minsIn = (now - new Date(session.open)) / 60000;
  const minsToClose = (new Date(session.close) - now) / 60000;

  const action = decideRisk({
    cumPnl, dayPnl, dayPeakPnl: day.peakDayPnl,
    locked: state.locked, trimmedToday: day.trimmed,
  });
  if (action === 'flatten-halt-all') {
    await sellFraction(state, 1, `risk flatten-halt-all cumPnl=${(cumPnl * 100).toFixed(3)}%`);
    state.haltedAll = true; saveState(state); return;
  }
  if (action === 'flatten-halt-day') {
    await sellFraction(state, 1, `day stop dayPnl=${(dayPnl * 100).toFixed(3)}%`);
    day.halted = true; saveState(state); return;
  }
  if (action === 'profit-lock-trim') {
    await sellFraction(state, 1 - RISK.profitLockScale, `profit lock cumPnl=${(cumPnl * 100).toFixed(3)}%`);
    state.locked = true; saveState(state);
  } else if (action === 'trailing-trim') {
    await sellFraction(state, 0.5, `trailing trim dayPnl=${(dayPnl * 100).toFixed(3)}% peak=${(day.peakDayPnl * 100).toFixed(3)}%`);
    day.trimmed = true; saveState(state);
  }
  if (day.halted) return;

  // End-of-session handling: flat over Christmas weekend and into the
  // deadline; half-size overnight on 28/29 Dec to keep some Santa drift
  // without carrying full gap risk.
  if (minsToClose <= 25) {
    if (!day.overnightTrim) {
      // Only mark done when every sell was accepted; a rejected sell is
      // retried on the next poll inside the flatten window, so the final
      // session cannot end with a position stranded by one failed order.
      const { failed } = session.keepOvernight === 0
        ? await sellFraction(state, 1, 'session-end flatten')
        : await sellFraction(state, 1 - session.keepOvernight, 'overnight half-trim');
      if (failed === 0) { day.overnightTrim = true; saveState(state); }
      else log('session-end sell failures', failed, '- retrying next poll, minsToClose', minsToClose.toFixed(1));
    }
    return;
  }

  const scale = state.locked ? RISK.profitLockScale : 1;
  if (!day.trancheA && minsIn >= 5) {
    const targets = targetNotionals(day.startEquity, scale * 0.55);
    log('tranche A (55% of target) for', session.date);
    const r = await buyToward(state, targets);
    if (r.placed > 0 || r.atTarget === r.total) { day.trancheA = true; saveState(state); }
    else log('tranche A placed nothing - retrying next poll');
    return;
  }
  if (day.trancheA && !day.trancheB && minsIn >= 50) {
    if (dayPnl > RISK.addOnlyAboveDayPnl && !day.trimmed) {
      const targets = targetNotionals(day.startEquity, scale);
      log('tranche B (to full target) for', session.date, 'dayPnl', (dayPnl * 100).toFixed(3) + '%');
      const r = await buyToward(state, targets);
      if (r.placed > 0 || r.atTarget === r.total) { day.trancheB = true; saveState(state); }
      else log('tranche B placed nothing - retrying next poll');
    } else {
      log('tranche B skipped for', session.date, 'dayPnl', (dayPnl * 100).toFixed(3) + '% trimmed', day.trimmed);
      day.trancheB = true; saveState(state);
    }
  }
}

async function main() {
  if (!KEY && !DRY) { console.error('CT_API_KEY is required'); process.exit(1); }
  if (!DRY && !/^[0-9a-f]{8}$/.test(COMMIT8)) {
    console.error('RACE_COMMIT8 must be the first 8 hex chars of the submitted commit, got:', COMMIT8);
    process.exit(1);
  }
  const state = loadState();
  log('bot start commit8', COMMIT8, 'gross', GROSS, 'dry', DRY, 'state', STATE_PATH);
  if (!DRY) await reconcileSeq(state);
  while (!state.done) {
    try { await tick(state); }
    catch (e) { log('tick error:', e.message); }
    if (state.done) break;
    await sleep(POLL_SEC * 1000);
  }
  log('bot done');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
