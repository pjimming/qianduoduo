'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { openDatabase } = require('../lib/db');

function openTemp(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-trade-store-'));
  const dbPath = path.join(directory, 'test.sqlite');
  const repository = openDatabase({
    dbPath,
    productCsvPath: null,
    logger: { warn() {} },
  });
  t.after(() => {
    repository.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return { directory, dbPath, repository, store: repository.tradeStore };
}

function buy(store, overrides = {}) {
  return store.createTrade({
    trade_date: '2026-10-01',
    confirm_date: '2026-10-01',
    trade_type: 'buy',
    status: 'confirmed',
    product_code: '120056A',
    product_name: '招银理财90天',
    issuer: '招银理财',
    risk_level: 'R2',
    amount: 10000,
    term_days: 90,
    source: 'manual',
    notes: '',
    ...overrides,
  });
}

test('pending trades stay out of holdings until confirmed', (t) => {
  const { store } = openTemp(t);
  const pending = store.createTrade({
    trade_date: '2026-10-19',
    trade_type: 'buy',
    status: 'pending',
    product_code: '120026A',
    product_name: '14天产品',
    issuer: '招银理财',
    risk_level: 'R2',
    amount: 6000,
    term_days: 14,
    source: 'manual',
    notes: '',
  });
  let overview = store.getOverview('2026-10-19');
  assert.equal(overview.summary.pending_count, 1);
  assert.equal(overview.summary.pending_buy_amount, 6000);
  assert.equal(overview.summary.open_principal, 0);
  assert.equal(overview.holdings.length, 0);

  store.confirmTrade(pending.id, '2026-10-19');
  overview = store.getOverview('2026-10-19');
  assert.equal(overview.summary.pending_count, 0);
  assert.equal(overview.summary.open_principal, 6000);
  assert.equal(overview.holdings.length, 1);
  assert.equal(overview.holdings[0].maturity_date, '2026-11-02');
});

test('confirmation recalibrates maturity from the confirmation date', (t) => {
  const { store } = openTemp(t);
  const pending = store.createTrade({
    trade_date: '2026-10-18',
    trade_type: 'buy',
    status: 'pending',
    product_code: '120026A',
    product_name: '14天产品',
    issuer: '招银理财',
    risk_level: 'R2',
    amount: 6000,
    term_days: 14,
    source: 'manual',
    notes: '',
  });
  assert.equal(pending.maturity_date, '2026-11-01');
  const confirmed = store.confirmTrade(pending.id, '2026-10-19');
  assert.equal(confirmed.confirm_date, '2026-10-19');
  assert.equal(confirmed.maturity_date, '2026-11-02');
  assert.equal(store.getPortfolio()[0].maturity_date, '2026-11-02');
  assert.equal(store.getPortfolio()[0].purchase_date, '2026-10-19');
});

test('partial redemption matches FIFO lots and computes realized pnl', (t) => {
  const { store } = openTemp(t);
  const first = buy(store, { amount: 4000, trade_date: '2026-10-01', confirm_date: '2026-10-01' });
  const second = buy(store, { amount: 6000, trade_date: '2026-10-02', confirm_date: '2026-10-02' });
  const redemption = store.createTrade({
    trade_date: '2026-10-10',
    confirm_date: '2026-10-10',
    trade_type: 'redeem',
    status: 'confirmed',
    product_code: '120056A',
    product_name: '招银理财90天',
    issuer: '招银理财',
    risk_level: 'R2',
    amount: 5000,
    settlement_amount: 5050,
    source: 'manual',
    notes: '',
  });

  const overview = store.getOverview('2026-10-19');
  assert.equal(overview.summary.open_principal, 5000);
  assert.equal(overview.summary.realized_pnl, 50);
  assert.equal(overview.allocations.length, 2);
  assert.deepEqual(
    overview.allocations.map((item) => [item.buy_trade_id, item.principal]),
    [
      [first.id, 4000],
      [second.id, 1000],
    ],
  );
  const remaining = overview.holdings.find((item) => item.source_trade_id === second.id);
  assert.equal(remaining.amount, 5000);
  assert.equal(remaining.realized_pnl, 10);

  store.cancelTrade(redemption.id, '测试撤销');
  const restored = store.getOverview('2026-10-19');
  assert.equal(restored.summary.open_principal, 10000);
  assert.equal(restored.summary.realized_pnl, 0);
  assert.equal(restored.allocations.length, 0);
});

test('portfolio reads do not rewrite persisted trade allocations', (t) => {
  const { repository, store } = openTemp(t);
  buy(store, { amount: 4000 });
  buy(store, {
    amount: 6000,
    trade_date: '2026-10-02',
    confirm_date: '2026-10-02',
  });
  store.createTrade({
    trade_date: '2026-10-10',
    confirm_date: '2026-10-10',
    trade_type: 'redeem',
    status: 'confirmed',
    product_code: '120056A',
    product_name: '招银理财90天',
    issuer: '招银理财',
    risk_level: 'R2',
    amount: 5000,
    settlement_amount: 5050,
    source: 'manual',
    notes: '',
  });
  const selectAllocations = repository.db.prepare(
    'SELECT * FROM trade_allocations ORDER BY id',
  );
  const before = selectAllocations.all();
  assert.equal(before.length, 2);

  store.getPortfolio();
  store.getOverview('2026-10-19');
  store.getPortfolio();

  assert.deepEqual(selectAllocations.all(), before);
});

test('trade reconciliation compares redemption receipts with settlement, preserving real mismatches', async (t) => {
  const cases = [
    { name: 'profit receipt', type: 'redeem', settlement: 10009.82, receipt: 10009.82, mismatch: false },
    { name: 'loss receipt', type: 'redeem', settlement: 9980, receipt: 9980, mismatch: false },
    { name: 'receipt equals cost but differs from settlement', type: 'redeem', settlement: 10009.82, receipt: 10000, mismatch: true },
    { name: 'incorrect receipt', type: 'redeem', settlement: 10009.82, receipt: 10020, mismatch: true },
    { name: 'zero settlement is not treated as missing', type: 'redeem', settlement: 0, receipt: 10000, mismatch: true },
    { name: 'zero receipt still detects settlement mismatch', type: 'redeem', settlement: 10009.82, receipt: 0, mismatch: true },
    { name: 'corrected draft separates cost and proceeds', type: 'redeem', settlement: 10009.82, receipt: 10000, parsedSettlement: 10009.82, mismatch: false },
    { name: 'corrected draft still checks settlement', type: 'redeem', settlement: 10009.82, receipt: 10000, parsedSettlement: 10020, mismatch: true },
    { name: 'corrected draft still checks principal', type: 'redeem', settlement: 10009.82, receipt: 9990, parsedSettlement: 10009.82, mismatch: true, costMismatch: true },
    { name: 'null draft settlement retains raw receipt comparison', type: 'redeem', settlement: 10009.82, receipt: 10009.82, parsedSettlement: null, mismatch: false },
    { name: 'missing settlement keeps cost comparison', type: 'redeem', settlement: null, receipt: 10000, mismatch: false },
    { name: 'buy still compares purchase amount', type: 'buy', settlement: 10009.82, receipt: 10009.82, mismatch: true },
    { name: 'switch still compares source principal', type: 'switch', settlement: 10009.82, receipt: 10000, mismatch: false },
  ];
  for (const entry of cases) {
    await t.test(entry.name, (t) => {
      const { store } = openTemp(t);
      if (entry.type !== 'buy') buy(store);
      const item = store.addInbox({
        stored_name: 'receipt.jpg', mime: 'image/jpeg', sha256: entry.name,
        parsed: { trade_type: entry.type, amount: entry.receipt, settlement_amount: entry.parsedSettlement },
      });
      const trade = buy(store, {
        trade_date: '2026-10-10', confirm_date: '2026-10-10',
        trade_type: entry.type, settlement_amount: entry.settlement,
        screenshot_id: item.id,
        ...(entry.type === 'switch' ? { target_product_code: '13328D', target_product_name: '180天产品' } : {}),
      });
      const issue = store.getOverview('2026-10-19').reconciliation.items.find(
        (item) => item.trade_id === trade.id && item.code === 'amount-mismatch',
      );
      assert.equal(Boolean(issue), entry.mismatch);
      if (entry.type === 'redeem' && entry.mismatch && !entry.costMismatch) {
        assert.ok(issue.text.includes(`到账金额 ¥${entry.settlement.toFixed(2)}`));
      }
      assert.equal(store.getTrade(trade.id).amount, 10000);
      assert.equal(store.getTrade(trade.id).settlement_amount, entry.settlement);
    });
  }
});

for (const correctedDraft of [false, true]) test(`correct ${correctedDraft ? 'corrected draft' : 'raw receipt'} reconciliation removes the old inbox warning without changing financial facts`, (t) => {
  const { repository, store } = openTemp(t);
  buy(store);
  const item = store.addInbox({
    stored_name: 'redemption.jpg', mime: 'image/jpeg', sha256: 'redemption-receipt',
    parsed: correctedDraft
      ? { trade_type: 'redeem', amount: 10000, settlement_amount: 10009.82 }
      : { trade_type: 'redeem', amount: 10009.82 },
  });
  const trade = buy(store, {
    trade_date: '2026-10-10', confirm_date: '2026-10-10', trade_type: 'redeem',
    settlement_amount: 10009.82, screenshot_id: item.id,
  });
  const dashboard = (items) => ({
    meta: { today: '2026-10-19', reporting_date: '2026-10-19', has_reporting_record: true },
    capital: { initialized: false },
    workspace: { trades: { reconciliation: { items } } },
    automation: {},
  });
  const key = `trade-reconciliation:${trade.id}:amount-mismatch`;
  repository.inboxCenter.sync(dashboard([
    { trade_id: trade.id, code: 'amount-mismatch', level: 'warn', text: '旧版将到账金额与本金比较' },
  ]));
  assert.ok(repository.db.prepare('SELECT id FROM inbox_items WHERE dedupe_key=?').get(key));
  const facts = () => ['trade_transactions', 'trade_allocations', 'daily_records'].map(
    (table) => repository.db.prepare(`SELECT * FROM ${table} ORDER BY id`).all(),
  );
  const before = facts();
  for (let repeat = 0; repeat < 2; repeat += 1) {
    repository.inboxCenter.sync(dashboard(store.getOverview('2026-10-19').reconciliation.items));
    assert.equal(repository.db.prepare('SELECT id FROM inbox_items WHERE dedupe_key=?').get(key), undefined);
    assert.deepEqual(facts(), before);
  }
  assert.equal(store.getOverview('2026-10-19').summary.realized_pnl, 9.82);
});

test('switch redeems source lot and creates target lot', (t) => {
  const { store } = openTemp(t);
  buy(store, { amount: 10000 });
  store.createTrade({
    trade_date: '2026-10-18',
    confirm_date: '2026-10-18',
    trade_type: 'switch',
    status: 'confirmed',
    product_code: '120056A',
    product_name: '招银理财90天',
    issuer: '招银理财',
    risk_level: 'R2',
    amount: 10000,
    settlement_amount: 10080,
    target_product_code: '13328D',
    target_product_name: '招银理财180天',
    target_term_days: 180,
    source: 'manual',
    notes: '',
  });
  const overview = store.getOverview('2026-10-19');
  assert.equal(overview.summary.open_principal, 10080);
  assert.equal(overview.summary.realized_pnl, 80);
  assert.equal(overview.holdings[0].product_code, '13328D');
  assert.equal(overview.holdings[0].amount, 10080);
});

test('duplicate business key is rejected', (t) => {
  const { store } = openTemp(t);
  buy(store);
  assert.throws(() => buy(store), /已存在/);
});

test('legacy holdings migrate once as pending buys', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-trade-migrate-'));
  const dbPath = path.join(directory, 'test.sqlite');
  let repository = openDatabase({
    dbPath,
    productCsvPath: null,
    logger: { warn() {} },
  });
  const stamp = new Date().toISOString();
  repository.db
    .prepare(`
      INSERT INTO holdings (
        product_name, product_code, issuer, risk_level, amount, purchase_date,
        term_days, maturity_date, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      '招银理财某14天',
      '120026A',
      '招银理财',
      'R2',
      6000,
      '2026-10-19',
      14,
      '2026-11-02',
      '交易进行中',
      stamp,
      stamp,
    );
  repository.db.exec('DELETE FROM trade_transactions');
  repository.db.exec("DELETE FROM app_meta WHERE key = 'trade_migration_v1'");
  repository.close();

  repository = openDatabase({
    dbPath,
    productCsvPath: null,
    logger: { warn() {} },
  });
  const trades = repository.tradeStore.listTrades();
  assert.equal(trades.length, 1);
  assert.equal(trades[0].status, 'pending');
  assert.equal(trades[0].source, 'migration');
  assert.equal(trades[0].amount, 6000);
  assert.equal(repository.listHoldings().length, 0);
  repository.close();

  repository = openDatabase({
    dbPath,
    productCsvPath: null,
    logger: { warn() {} },
  });
  assert.equal(repository.tradeStore.listTrades().length, 1);
  repository.close();
  fs.rmSync(directory, { recursive: true, force: true });
});

test('inbox confirmed screenshot confirms an existing pending trade instead of duplicating', (t) => {
  const { repository, store } = openTemp(t);
  const pending = store.createTrade({
    trade_date: '2026-10-19',
    trade_type: 'buy',
    status: 'pending',
    product_code: '120026A',
    product_name: '14天产品',
    issuer: '招银理财',
    risk_level: 'R2',
    amount: 6000,
    term_days: 14,
    source: 'migration',
    notes: '',
  });
  const item = store.addInbox({
    original_name: 'trade.png',
    stored_name: 'trade.png',
    mime: 'image/png',
    bytes: 100,
    sha256: 'abc',
    ocr_text: '交易金额 6,000.00',
    parsed: {
      trade_date: '2026-10-19',
      trade_type: 'buy',
      status: 'confirmed',
      confirm_date: '2026-10-19',
      product_code: '120026A',
      product_name: '14天产品',
      amount: 6000,
      term_days: 14,
    },
  });
  const result = store.applyInbox(item.id, {
    amount: 6000,
    status: 'confirmed',
    confirm_date: '2026-10-19',
  });
  assert.equal(result.matched, true);
  assert.equal(result.trade.id, pending.id);
  assert.equal(result.trade.status, 'confirmed');
  assert.equal(result.trade.screenshot_id, item.id);
  assert.equal(store.listTrades().length, 1);
  assert.equal(store.getPortfolio().length, 1);
  assert.equal(repository.tradeStore.listInbox()[0].status, 'applied');
});

test('trade edits keep audit history and old screenshots can be pruned', (t) => {
  const { repository, store } = openTemp(t);
  const trade = buy(store);
  store.updateTrade(trade.id, { ...trade, notes: '补充备注' }, '测试修改');
  const audits = store.getAudits(trade.id);
  assert.equal(audits.length, 2);
  assert.equal(audits[0].action, 'update');
  assert.equal(audits[1].action, 'create');

  const storedName = 'old-trade.png';
  fs.writeFileSync(path.join(store.inboxDir, storedName), Buffer.from('old'));
  const item = store.addInbox({
    original_name: 'old-trade.png',
    stored_name: storedName,
    mime: 'image/png',
    bytes: 3,
    sha256: 'old-hash',
    ocr_text: '',
    parsed: {},
  });
  repository.db
    .prepare(
      "UPDATE trade_inbox SET status = 'applied', received_at = '2026-01-01T00:00:00.000Z', applied_at = '2026-01-01T00:00:00.000Z' WHERE id = ?",
    )
    .run(item.id);
  const result = store.pruneScreenshots({ today: '2026-10-19', olderThanDays: 180 });
  assert.equal(result.removed, 1);
  assert.equal(fs.existsSync(path.join(store.inboxDir, storedName)), false);
  assert.equal(store.getInboxItem(item.id).stored_name, '');
  assert.equal(store.getInboxItem(item.id).status, 'applied');
});

test('newer confirmation screenshot replaces the trade primary without downgrade', (t) => {
  const { store } = openTemp(t);
  const pending = store.createTrade({
    trade_date: '2026-11-02',
    trade_type: 'buy',
    status: 'pending',
    product_code: '120026A',
    product_name: '14天产品',
    issuer: '招银理财',
    risk_level: 'R2',
    amount: 6000,
    term_days: 14,
    source: 'manual',
    notes: '',
  });
  const first = store.addInbox({
    original_name: 'apply.png',
    stored_name: 'apply.png',
    mime: 'image/png',
    bytes: 100,
    sha256: 'first',
    ocr_text: '赎回申请',
    parsed: {
      trade_date: '2026-11-02',
      trade_type: 'buy',
      status: 'pending',
      product_code: '120026A',
      amount: 6000,
    },
  });
  const applied = store.applyInbox(first.id, {});
  assert.equal(applied.trade.id, pending.id);
  assert.equal(applied.trade.screenshot_id, first.id);

  const confirmation = store.addInbox({
    original_name: 'confirmation.png',
    stored_name: 'confirmation.png',
    mime: 'image/png',
    bytes: 100,
    sha256: 'second',
    ocr_text: '确认赎回，赎回资金到账',
    parsed: {
      trade_date: '2026-11-02',
      trade_type: 'buy',
      status: 'confirmed',
      confirm_date: '2026-11-03',
      product_code: '120026A',
      amount: 6000,
    },
  });
  const confirmed = store.applyInbox(confirmation.id, {
    status: 'confirmed',
    confirm_date: '2026-11-03',
  });
  assert.equal(confirmed.trade.id, pending.id);
  assert.equal(confirmed.trade.screenshot_id, confirmation.id);

  const replay = store.applyInbox(first.id, {});
  assert.equal(replay.duplicate, true);
  assert.equal(replay.trade.screenshot_id, confirmation.id);
});
