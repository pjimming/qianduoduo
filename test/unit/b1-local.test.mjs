import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import service from '../../server/modules/b1/service.js'
import repository from '../../server/modules/b1/repository.js'
import routes from '../../server/modules/b1/routes.js'
import { metrics, points } from '../../src/views/b1-scoring.ts'

async function cachedMarket(t) {
  const dir = await mkdtemp(join(tmpdir(), 'b1-eastmoney-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, 'market'))
  const codes = ['600001', '000001', '920001']
  const series = ids => new Map(ids.map(c => [c, [{ date: 20261224, close: 9 }]]))
  const market = {
    dir, boards: series(['BK0500', 'BK0420']), stocks: series(codes),
    byCode: new Map(codes.map(c => [c, 'BK0420'])), before: 20261229, limit: 2,
  }
  async function add(date, previous, skip) {
    const bars = Object.fromEntries([...codes, ...market.boards.keys()]
      .filter(c => c !== skip).map(c => [c, [10, 11, 9, 2000, 20000]]))
    await writeFile(join(dir, date + '.json'), JSON.stringify({ date, closingBrief: { review: { date: previous } } }))
    const opens = date === '2026-12-25' ? { '600001':9.8, '000001':12 } : undefined
    await writeFile(join(dir, 'market', date + '.json'), JSON.stringify({ date, bars, opens }))
  }
  return { market, add }
}

test('B1 使用本机东财缓存补齐盘后日线，遵守截止点，跨周末并且不会重复追加', async t => {
  const {market, add} = await cachedMarket(t)
  assert.equal(repository.appendCachedSessions(market), 20261224)
  await add('2026-12-25','2026-12-24')
  await add('2026-12-28','2026-12-25')
  assert.equal(repository.appendCachedSessions({...market, before:20261225}), 20261224)
  assert.equal(repository.appendCachedSessions(market), 20261228)
  assert.equal(market.stocks.get('600001')[0].open, 9.8)
  assert.equal(market.stocks.get('000001')[0].open, undefined)
  assert.equal(repository.appendCachedSessions(market), 20261228)
  for (const series of [...market.stocks.values(), ...market.boards.values()]) {
    assert.deepEqual(series.map(b => b.date), [20261225, 20261228])
    assert.deepEqual(series[1], { date:20261228, close:10, high:11, low:9, vol:2000 })
  }
})

test('B1 禁止拼接跨缺口、缺少板块或单市场覆盖不足的缓存', async t => {
  const {market, add} = await cachedMarket(t)
  await add('2026-12-28','2026-12-25')
  assert.throws(() => repository.appendCachedSessions(market), /不连续/)
  for (const missing of ['BK0420', '920001']) {
    await add('2026-12-25','2026-12-24',missing)
    assert.throws(() => repository.appendCachedSessions(market), /覆盖不足/)
  }
  assert.equal(market.boards.get('BK0500').at(-1).date,20261224)
})

test('本地 V43 只纳入已收盘日线，拒绝错误的块布局', () => {
  const base = 48 + 20000 * 516
  const buf = Buffer.alloc(base + 16000)
  buf.writeUInt32LE(1, 8)
  buf.writeUInt32LE(1, 12)
  buf.writeUInt32LE(400, 16)
  buf.writeUInt16LE(40, 30)
  buf.write('600001', 48)
  buf.writeUInt32LE(2, 48 + 24)
  for (let i = 0; i < 2; i++) {
    const p = base + i * 40
    buf.writeUInt32LE(20261224 + i, p)
    buf.writeFloatLE(10.71, p + 12)
    buf.writeFloatLE(11, p + 16)
    buf.writeFloatLE(10, p + 20)
    buf.writeBigUInt64LE(10000n, p + 24)
  }
  const read = before => repository.readBars(buf, () => true, before).get('600001')
  assert.deepEqual(read(20261225), [{ date: 20261224, close: 10.71, high: 11, low: 10, vol: 10000 }])
  assert.equal(read(20261226).length, 2)
  buf.writeUInt16LE(41, 30)
  assert.throws(() => read(20261225), /格式不符/)
})

test('股本和成分版本可在日线之后更新，拒绝早于行情日、未来或无效日期', () => {
  const check = value => repository.checkSnapshotDate(value, '2026-12-24', '2026-12-25')
  for (const date of ['2026-12-24', '2026-12-25']) assert.doesNotThrow(() => check(date))
  for (const date of ['2026-12-23', '2026-12-26', '20261225']) assert.throws(() => check(date))
})

test('KDJ 默认平滑、黄白线与单针的区间最高收盘价', () => {
  const bars = Array.from({ length: 120 }, () => ({ low: 8, high: 12, close: 10 }))
  const flat = service.indicators(bars)
  assert.equal(flat.white, 10)
  assert.equal(flat.yellow, 10)
  assert.equal(flat.j, 50)
  bars.at(-1).close = 9
  const change = service.indicators(bars)
  assert.ok(Math.abs(change.j - (50 - 25 * 7 / 9)) < 1e-10)
  assert.ok(Math.abs(change.white - (10 - 4/121)) < 1e-10)
  assert.ok(Math.abs(change.yellow - (10 - (1/14 + 1/28 + 1/57 + 1/114)/4)) < 1e-10)
  bars.at(-10).low = 5
  bars.at(-1).close = 8.4
  assert.equal(service.needle(bars), 0)
})

test('金叉b1 三个条件严格比较，指标不可用时不放行', () => {
  const t = { white: 12, yellow: 11, j: 19.99 }
  assert.ok(service.passes(t, 35.001))
  assert.ok(!service.passes(t, 35))
  for (const changes of [{ white: 11 }, { j: 20 }, { j: null }]) assert.ok(!service.passes({ ...t, ...changes }, 36))
})
test('砖型图反转包含 2/3，平柱不算上升', () => {
  assert.deepEqual([[4,1,3],[4,1,2],[1,1,1],[null,1,2]].map(service.brick), [0,1,2,null])
})
test('本地日线计算共用评分规则，首波、回调与地量分开，失效不出盈亏比', () => {
  const bars = Array.from({length:150}, (_,i) => {
    const close = i < 146 ? 10 + i / 10 : 24 - (i-146)/10
    return { close, low: close-.5, high: close+.5, date: 20260101+i, vol: 100 }
  })
  const t = service.indicators(bars)
  const score = () => service.measure(bars,t,{ excess: 1, breadth: 45 })
  const row = score()
  assert.equal(row.peak, 25)
  assert.equal(row.low, 23)
  assert.equal(row.values['my_vol · 地量'], 1)
  assert.equal(row.values['计划盈亏比'], 2.6)
  assert.deepEqual(Object.keys(row.values), metrics.map(m => m.name))
  for (const m of metrics) assert.notEqual(points(m,row.values[m.name]),null)
  bars.at(-1).vol = 99
  assert.equal(score().values['my_vol · 地量'], 0)
  bars.at(-1).low = 22
  assert.equal(score().values['计划盈亏比'], null)
  assert.ok(score().reason)
})
test('并发请求共享一次本地扫描，失败后刷新可恢复', async () => {
  let count = 0
  const [route] = routes.createB1Routes(async () => {
    if (++count === 1) throw Error('failure')
    return { rows: [] }
  })
  const codes = []
  const read = () => route.handler({}, { writeHead(n) { codes.push(n) }, end() {} })
  await Promise.all([read(),read()])
  await read()
  assert.deepEqual(codes,[503,503,200])
  assert.equal(count,2)
})
