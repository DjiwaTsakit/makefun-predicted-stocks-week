import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASKET, GROSS, SESSIONS, decideRisk, sessionAt, targetNotionals } from './bot.mjs';

test('basket gross is 50% and every name is a stock ETF', () => {
  assert.ok(Math.abs(GROSS - 0.50) < 1e-9);
  assert.deepEqual(BASKET.map((b) => b.symbol), ['SPY', 'QQQ', 'DIA', 'IWM', 'GLD', 'XLP', 'XLV']);
});

test('sessions match the Christmas-week NYSE calendar', () => {
  assert.equal(SESSIONS.length, 4);
  assert.equal(SESSIONS[0].close, '2026-12-24T18:00:00Z'); // Christmas Eve early close
  assert.equal(SESSIONS[0].keepOvernight, 0); // no gap risk over Christmas weekend
  assert.equal(SESSIONS[3].date, '2026-12-30');
  assert.equal(SESSIONS[3].keepOvernight, 0); // flat into the deadline
  assert.equal(sessionAt(new Date('2026-12-25T15:00:00Z')), null); // Christmas Day shut
  assert.equal(sessionAt(new Date('2026-12-28T15:00:00Z')).date, '2026-12-28');
  assert.equal(sessionAt(new Date('2026-12-30T22:13:00Z')), null); // deadline, already flat
});

test('target notionals scale with equity and the profit-lock scale', () => {
  const full = targetNotionals(100000, 1);
  assert.equal(full[0].notional, 12000);
  const total = full.reduce((s, t) => s + t.notional, 0);
  assert.ok(Math.abs(total - 50000) < 1e-6);
  const locked = targetNotionals(100000, 0.45).reduce((s, t) => s + t.notional, 0);
  assert.ok(Math.abs(locked - 22500) < 1e-6);
});

test('risk decisions: stops, profit lock/halt, trailing trim, hold', () => {
  const base = { cumPnl: 0, dayPnl: 0, dayPeakPnl: 0, locked: false, trimmedToday: false };
  assert.equal(decideRisk(base), 'hold');
  assert.equal(decideRisk({ ...base, dayPnl: -0.0036 }), 'flatten-halt-day');
  assert.equal(decideRisk({ ...base, cumPnl: -0.0091, dayPnl: -0.001 }), 'flatten-halt-all');
  assert.equal(decideRisk({ ...base, cumPnl: 0.0111, dayPnl: 0.004 }), 'flatten-halt-all');
  assert.equal(decideRisk({ ...base, cumPnl: 0.0061, dayPnl: 0.002 }), 'profit-lock-trim');
  assert.equal(decideRisk({ ...base, cumPnl: 0.0061, dayPnl: 0.002, locked: true }), 'hold');
  assert.equal(decideRisk({ ...base, dayPnl: 0.001, dayPeakPnl: 0.003 }), 'trailing-trim');
  assert.equal(decideRisk({ ...base, dayPnl: 0.001, dayPeakPnl: 0.003, trimmedToday: true }), 'hold');
  // A bad day stops even if cumulative is still positive.
  assert.equal(decideRisk({ ...base, cumPnl: 0.004, dayPnl: -0.0035 }), 'flatten-halt-day');
});
