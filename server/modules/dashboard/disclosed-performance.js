'use strict';

const { adaptSnapshot } = require('../r2-strategy/evidence');
const { combineHoldingEvidence } = require('../r2-strategy/holding-evidence');
const { readPolicy } = require('../r2-strategy/policy-settings');
const { readHoldingSupplements } = require('../../jobs/r2-holding-monitor-artifact');
const { fresh } = require('../r2-screening/policy');

const periods = { return_1m: '1m', return_3m: '3m', return_6m: '6m', return_1y: '1y', return_since_inception: 'since_inception' };
const number = value => value === null || value === undefined || String(value).trim() === '' || !Number.isFinite(Number(value)) ? null : Number(value);

function buildDisclosedPerformance(holdings, context, today, maxAge) {
  return Object.fromEntries([...new Set(holdings.map(row => row.product_code).filter(Boolean))].map(code => {
    const rows = (context?.rows ?? []).filter(row => row.mapping?.product_code === code);
    // A sales code shared by multiple channels is ambiguous: never pick one by order.
    const row = rows.length === 1 ? rows[0] : null;
    const valid = row && ['pass', 'below'].includes(row.holding_yield_state) && fresh(row.performance_date, today, maxAge);
    return [code, {
      status: valid ? 'ready' : 'pending',
      data_date: row?.performance_date ?? '',
      ...Object.fromEntries(Object.entries(periods).map(([field, key]) => [field, valid ? number(row.performance?.[key]) : null])),
    }];
  }));
}

function readDisclosedPerformance(repository, screening, holdings, today) {
  try {
    const policy = readPolicy(repository.db, repository.getAllocationSettings()).settings;
    const context = adaptSnapshot(screening?.executionSnapshot() ?? null, today, policy, { holdingOnly: true });
    const evidence = combineHoldingEvidence({ context, supplements: readHoldingSupplements(repository.dbPath, today), date: today, policy });
    return buildDisclosedPerformance(holdings, evidence, today, policy.screening.max_data_age_days);
  } catch {
    return buildDisclosedPerformance(holdings, null, today);
  }
}

module.exports = { buildDisclosedPerformance, readDisclosedPerformance };
