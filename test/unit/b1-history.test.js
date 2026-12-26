'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, readFile, writeFile, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { readHistory, updateHistory, rollHistory, atSession } = require('../../server/modules/b1/history')
const { createB1Scheduler } = require('../../server/jobs/b1-snapshots')

function fixture() {
  const dates = [20261218, 20261221, 20261222, 20261223, 20261224, 20261225]
  const bars = Array.from({ length: 160 }, (_, i) => {
    const close = Number((i < 153 ? 10 + i / 10 : 24.6 - (i - 153) * .18).toFixed(2))
    const date = dates[i - 154] ?? Number(new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0,10).replaceAll('-', ''))
    return { date, high: close + .1, low: close - .1, close, vol: 500 }
  })
  const codes = Array.from({ length: 12 }, (_, i) => String(600001 + i))
  const market = {
    stocks: new Map(codes.map(c => [c, bars.slice(0,-1)])),
    capital: new Map(codes.map(c => [c, 300000000])),
    names: new Map(),
    boards: new Map([['BK0500',bars.slice(0,-1)],['BK1234',bars.slice(0,-1)]]),
    industries: new Map([['BK1234',{ name: '行业', members: new Set(codes) }]]),
    byCode: new Map(codes.map(c => [c,'BK1234'])),
    date: 20261224, capitalDate: '2026-12-24', memberDate: '2026-12-24',
  }
  return { market, advance() {
    market.date = 20261225
    market.capitalDate = market.memberDate = '2026-12-25'
    for (const a of market.boards.values()) a.push(bars.at(-1))
    for (const [code,a] of market.stocks) if (code !== codes[0]) a.push(bars.at(-1))
    market.capital.set(codes[1],1)
  } }
}

test('按交易日滚动，保存入选分数，退选仍跟踪，停牌缺值不作零涨幅', async t => {
  const dir = await mkdtemp(join(tmpdir(),'b1-history-'))
  t.after(() => rm(dir, { recursive:true, force:true }))
  const { market, advance } = fixture()
  const now = Date.parse('2026-12-24T16:01:00+08:00')
  assert.deepEqual(await readHistory(dir), [])
  await updateHistory(market, dir, now)
  const prior = await readHistory(dir)
  assert.equal(prior[0].backfilled,false)
  assert.equal(prior[4].backfilled,true)
  assert.equal(prior[4].date,'2026-12-18')
  assert.equal(prior[0].rows[0].changePct,0)
  assert.equal(prior[4].rows[0].close,24.42)
  assert.equal(prior[4].rows[0].latestClose,23.7)
  assert.ok(Math.abs(prior[4].rows[0].changePct - (23.7/24.42-1)*100) < 1e-10)
  const path = join(dir,'snapshots.json')
  const original = await readFile(path,'utf8')
  assert.equal((await updateHistory(market, dir, now)).updated,false)
  assert.equal(await readFile(path,'utf8'),original)
  advance()
  await updateHistory(market, dir, now + 86400000)
  const days = await readHistory(dir)
  assert.equal(prior.length,30)
  assert.equal(days.length,30)
  assert.deepEqual(days.slice(0,6).map(d=>d.date.slice(-2)),['25','24','23','22','21','18'])
  assert.deepEqual(days.slice(1).map(d=>d.date),prior.slice(0,-1).map(d=>d.date))
  assert.ok(!(await readFile(path,'utf8')).includes('"date":"' + prior.at(-1).date + '"'))
  assert.equal(days[0].rows.length,10)
  assert.equal(days[1].rows[0].changePct,null)
  assert.equal(days[1].rows[1].latestClose,23.52)
  assert.equal(days[1].rows[1].total, prior[0].rows[1].total)
  assert.deepEqual(days[1].rows[1].values, prior[0].rows[1].values)
  assert.throws(() => rollHistory(fixture().market, days), /回退/)
  await writeFile(path,'{broken')
  await assert.rejects(updateHistory(market,dir,now))
  assert.equal(await readFile(path,'utf8'),'{broken')
})
test('兼容旧五日快照，补齐 30 个交易日，不重算已有分数，缺交易日时保留原文件', async t => {
  const dir = await mkdtemp(join(tmpdir(),'b1-legacy-'))
  t.after(() => rm(dir, { recursive:true, force:true }))
  const { market } = fixture()
  const path = join(dir,'snapshots.json')
  const now = Date.parse('2026-12-24T16:01:00+08:00')
  const legacy = rollHistory(market, [], now).slice(0,5)
  legacy[0].rows[0].scores = [1,2,3,4,5]
  legacy[0].rows[0].total = 15
  await writeFile(path, JSON.stringify({ version:1, days:legacy }))
  assert.deepEqual(await readHistory(dir),legacy)
  assert.equal((await updateHistory(market,dir,now+1000)).updated,true)
  const days = await readHistory(dir)
  assert.equal(days.length,30)
  assert.deepEqual(days.slice(0,5),legacy)
  assert.ok(days.slice(5).every(day => day.backfilled))
  const original = await readFile(path,'utf8')
  const base = market.boards.get('BK0500')
  base.splice(-3,1)
  await assert.rejects(updateHistory(market,dir,now), /交易日缺失/)
  market.boards.set('BK0500',base.slice(-29))
  await assert.rejects(updateHistory(market,dir,now), /30 个交易日不完整/)
  assert.equal(await readFile(path,'utf8'),original)
})
test('回算不使用之后的日线，窗口至多 300 根', () => {
  const src = new Map([['a', Array.from({length:305},(_,date)=>({date}))]])
  const bars = atSession(src,301).get('a')
  assert.equal(bars.length,300)
  assert.equal(bars[0].date,2)
  assert.equal(bars.at(-1).date,301)
})
test('收盘调度启动补缺，16 点独立检查，延迟重试，成功后停止当日重复运行', async () => {
  let time = Date.parse('2026-12-25T15:55:00+08:00')
  let calls=0
  const job = createB1Scheduler({now:()=>time,logger:{},run:async()=>{
    calls++
    return calls===1 ? {date:'2026-12-24'} : calls===2 ? {error:'未同步'} : {date:'2026-12-25'}
  }})
  await Promise.all([job.tick(),job.tick()])
  assert.equal(calls,1)
  time += 5*60000
  await job.tick()
  await job.tick()
  assert.equal(calls,2)
  time += 10*60000
  await job.tick()
  time += 10*60000
  await job.tick()
  assert.equal(calls,3)
  await job.stop()
  time += 86400000
  await job.tick()
  assert.equal(calls,3)
})
