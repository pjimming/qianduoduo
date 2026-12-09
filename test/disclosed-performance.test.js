'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDisclosedPerformance, readDisclosedPerformance } = require('../server/modules/dashboard/disclosed-performance');
const { createTestContext } = require('./helpers/test-context');

const today = '2026-12-10';
const holdings = [{ product_code: '120056A' }, { product_code: '120056A' }];
const row = (overrides = {}) => ({ mapping: { product_code: '120056A' }, performance_date: '2026-12-09',
  holding_yield_state: 'below', performance: { '1m': '0', '3m': '1.2', '6m': '2.3' }, ...overrides });

test('disclosed ranking uses current verified evidence even below admission; missing windows stay null', () => {
  const result = buildDisclosedPerformance(holdings, { rows: [row()] }, today, 7);
  assert.deepEqual(Object.keys(result), ['120056A']);
  assert.deepEqual(result['120056A'], { status: 'ready', data_date: '2026-12-09',
    return_1m: 0, return_3m: 1.2, return_6m: 2.3, return_1y: null, return_since_inception: null });
});

test('stale, unverified, ambiguous or absent evidence cannot populate ranking from old CSV', () => {
  for (const rows of [[], [row({ performance_date: '2026-11-20' })], [row({ holding_yield_state: 'pending' })], [row(), row()]]) {
    const result = buildDisclosedPerformance(holdings, { rows }, today, 7)['120056A'];
    assert.equal(result.status, 'pending');
    assert.equal(result.return_1m, null);
    assert.equal(result.return_6m, null);
  }
});

test('unavailable public source stays pending without writes to ledger', t => {
  const { repository } = createTestContext(t);
  const before = repository.db.prepare('SELECT total_changes() AS n').get().n;
  const result = readDisclosedPerformance(repository, { executionSnapshot() { throw new Error('offline'); } }, holdings, today);
  assert.equal(result['120056A'].status, 'pending');
  assert.equal(repository.db.prepare('SELECT total_changes() AS n').get().n, before);
});
