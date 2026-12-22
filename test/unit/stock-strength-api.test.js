'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, writeFile, rm, mkdir, readFile } = require('node:fs/promises');
const { DatabaseSync } = require('node:sqlite');
const { focusMatches } = require('../../server/modules/stock-strength/eastmoney-focus');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { createRouter } = require('../../server/http/router');
const { handleCaughtError } = require('../../server/http/errors');
const { createStockStrengthRoutes } = require('../../server/modules/stock-strength/routes');
const { createStockStrengthService } = require('../../server/modules/stock-strength/service');

test('主线快照只开放日期和指定交易日，区分空名单、缺失、损坏和基线', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'strength-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const membership = path.join(dir, 'membership.dat');
  const service = createStockStrengthService(dir, membership, dir);
  const router = createRouter();
  for (const route of createStockStrengthRoutes(service)) router.add(route.method, route.path, route.handler);
  const server = http.createServer((req, res) => router.handle(req, res).catch(err => handleCaughtError(res, err)));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const get = suffix => fetch('http://127.0.0.1:' + server.address().port + '/api/stock-strength/' + suffix);
  const date = '2026-12-18';
  const report = {
    date, checked: 2, source: '测试行情', delta: { baseline: true }, stocks: [],
    boards: [1, 2, 3, 4, 5].map(n => ({
      date, name: '板块' + n, code: 'BK100' + n, rank5: n, rank20: n, r1: 1, r5: 5, r20: 20,
      cashRatio: 1, up: 8, trading: 10, size: 10, strong: 0,
    })),
  };
  assert.deepEqual(await (get('dates').then(r => r.json())), { dates: [] });
  const write = (name, data) => writeFile(path.join(dir, name), data);
  await write('2026-12-21.json.123.tmp', '{}');
  await write('2026-02-30.json', '{}');
  await write(date + '.json', JSON.stringify(report));
  const result = await get(date);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await result.json(), { ...report, focusCodes: null });
  assert.equal((await get('2026-02-30')).status, 400);
  await assert.rejects(service.daily('../other'), { statusCode: 400 });
  assert.equal((await get('2026-12-21')).status, 404);
  for (const data of ['{', JSON.stringify(report), JSON.stringify({ ...report, date: '2026-12-21', boards: [] })]) {
    await write('2026-12-21.json', data);
    assert.equal((await get('2026-12-21')).status, 500);
  }
  assert.deepEqual(await service.dates(), { dates: ['2026-12-21', date] });
  const current = {
    ...report, date: '2026-12-21',
    boards: report.boards.map((b, i) => ({ ...b, date: '2026-12-21', strong: i ? 0 : 1 })),
    stocks: [{ date: '2026-12-21', code: '000001', name: '测试', r1: 1, r5: 6, r20: 22, price: 20,
      label: '趋势延续', hits: [{ board: 'BK1001', name: '板块1' }] }],
    delta: { since: date, boards: { added: [], removed: [] }, stocks: { added: ['000001'], removed: [] } },
  };
  await write('2026-12-21.json', JSON.stringify(current));
  await mkdir(path.join(dir, '123'));
  const db = new DatabaseSync(path.join(dir, '123', 'self_stock.db'));
  try {
    db.exec("CREATE TABLE selfstock(group_name TEXT, stock_code_arr TEXT); INSERT INTO selfstock VALUES ('关注','0.000001,1.600012,')");
    assert.deepEqual(await (await get(current.date)).json(), { ...current, focusCodes: ['000001'] });
    db.exec("UPDATE selfstock SET stock_code_arr = ''");
  } finally {
    db.close();
  }
  assert.deepEqual(await (await get(current.date)).json(), { ...current, focusCodes: [] });
  assert.equal(await readFile(path.join(dir, current.date + '.json'), 'utf8'), JSON.stringify(current));
  assert.deepEqual(await service.daily(current.date), current);
  const classified = structuredClone(current);
  classified.boards[0].category = '行业';
  classified.boards[1].name = 'Sample';
  await write(current.date + '.json', JSON.stringify(classified));
  await writeFile(membership, '1;90.BK1002;1;3;123;Sample;\n2;90.BK1003;1;2;123;Mismatch;');
  const view = await service.daily(current.date);
  assert.equal(view.currentCategories, true);
  assert.deepEqual(view.boards.slice(0, 3).map(b => b.category), ['行业', '概念', undefined]);
  await writeFile(membership, '');
  assert.deepEqual(await service.daily(current.date), classified);
  classified.boards[0].category = '风格';
  await write(current.date + '.json', JSON.stringify(classified));
  await assert.rejects(service.daily(current.date), { statusCode: 500 });
  current.boards[0].strong = 0;
  await write('2026-12-21.json', JSON.stringify(current));
  await assert.rejects(service.daily(current.date), { statusCode: 500 });
});

test('东方财富只读匹配关注组和市场代码，异常或多用户时不猜测', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'focus-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const match = () => focusMatches(['600001', '000001', '300001', '600002'].map(code => ({ code })), dir);
  await mkdir(path.join(dir, '123'));
  const file = path.join(dir, '123', 'self_stock.db');
  assert.equal(await match(), null);
  const db = new DatabaseSync(file);
  try {
    db.exec('CREATE TABLE selfstock(group_name TEXT, stock_code_arr TEXT)');
    const insert = db.prepare('INSERT INTO selfstock VALUES (?, ?)');
    insert.run('特别关注', '0.300001,');
    assert.equal(await match(), null);
    insert.run('关注', '1.600001,0.000001,0.000001,0.600002,100.000003,');
    assert.deepEqual(await match(), ['600001', '000001']);
    db.exec("UPDATE selfstock SET stock_code_arr = 'broken' WHERE group_name = '关注'");
    assert.equal(await match(), null);
    db.exec("UPDATE selfstock SET stock_code_arr = ''");
    insert.run('关注', '0.300001');
    assert.equal(await match(), null);
    db.exec("DELETE FROM selfstock WHERE stock_code_arr = ''");
    await mkdir(path.join(dir, '456'));
    assert.equal(await match(), null);
  } finally {
    db.close();
  }
  await writeFile(file, 'invalid');
  await rm(path.join(dir, '456'), { recursive: true });
  assert.equal(await match(), null);
});
