import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { evaluatePattern, factors, metrics } from '../../src/views/b1-pattern.ts'
import { maximum, points } from '../../src/views/b1-scoring.ts'
import { measurePattern } from '../../server/modules/b1/pattern.js'
import { updatePatterns, readScoredHistory } from '../../server/modules/b1/pattern-history.js'

const row = { code:'600001', close:11.05, white:11.12, yellow:11, j:-1.5 }
function fixture(extra = 4) {
  const samples = [
    [10,100],[10.4,300],[10.9,125],[11.4,110],[11.5,100],
    ...Array.from({length:extra},()=>[11,100]),
    [11,90],[10.99,70],[11.04,126],[11.10,125],[11.06,70],[11.05,49],
  ]
  return [...Array.from({length:60},()=>[10.5,100]),...samples].map(([close,vol],i) => ({
    date:20260101+i-45,close,open:close,vol,high:close+.06,low:i===60?9.9:close-.06,
  }))
}
const score = bars => evaluatePattern(measurePattern(bars,row).values)

test('量价复评五项上限、每档临界值、J 容差与缺项否决', () => {
  assert.deepEqual(factors.map(maximum),[20,15,30,20,15])
  assert.equal(new Set(metrics.map(m=>m.name)).size,15)
  const values = Object.fromEntries(metrics.map(m=>[m.name,m.unit==='信号'?0:m.tiers[0][0]]))
  assert.equal(evaluatePattern(values).total,100)
  for (const m of metrics) {
    if (m.unit !== '信号') for (const [limit,value] of m.tiers) assert.equal(points(m,limit),value)
    assert.equal(evaluatePattern({...values,[m.name]:null}).status,'待核')
    const failure = m.unit==='信号'?m.options.length-1:m.tiers.at(-1)[0]+(m.direction==='atLeast'?-0.01:0.01)
    assert.equal(evaluatePattern({...values,[m.name]:failure}).status,'不选',m.name)
  }
  const j = metrics.find(m=>m.name==='KDJ · J')
  assert.deepEqual([-1.5,0,5,11,13,13.72,14,14.1].map(x=>points(j,x)),[8,8,6,4,4,2,2,0])
})

test('标准型必须两次放量缩量、地量地价和支撑齐备', () => {
  const bars = fixture()
  const p = measurePattern(bars,row)
  assert.deepEqual(Object.keys(p.values),metrics.map(m=>m.name))
  assert.equal(score(bars).status,'标准型')
  assert.equal(p.values['支撑确认'],0)
  assert.equal(p.values['启动量比'],3)
  assert.equal(p.values['二次放量'],125/80)
  bars.at(-4).vol = 70
  assert.equal(score(bars).status,'不选')
  bars.at(-3).vol = 70
  assert.ok(score(bars).failed.includes('二次放量'))
  bars[61].vol = 100
  assert.ok(score(bars).failed.includes('启动量比'))
})

test('横盘消化仅适用于非顶部阴线，A 杀、堆量、失守黄线不通过', () => {
  const bars = fixture(16)
  Object.assign(bars[65],{vol:250,open:10.95,close:10.90,high:10.96,low:10.89})
  assert.equal(score(bars).status,'时间换空间型')
  Object.assign(bars[64],{vol:250,open:11.55})
  assert.ok(measurePattern(bars,row).risk.includes('高位放量阴线'))
  assert.equal(score(bars).status,'不选')
  const dump = fixture()
  dump[65].close = 10
  assert.ok(measurePattern(dump,row).risk.includes('A 杀'))
  const churn = fixture(5)
  for (let i=64;i<=68;i++) Object.assign(churn[i],{open:11.5,close:11.5,high:11.52,low:11.45,vol:500})
  assert.ok(measurePattern(churn,row).risk.includes('高位堆量横盘'))
  assert.equal(measurePattern(fixture(),{...row,yellow:11.06}).values['支撑确认'],2)
})

test('复评按快照日截断行情，原文件不变，缺失行情不借用未来数据', async t => {
  const dir = await mkdtemp(join(tmpdir(),'b1-pattern-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const bars = fixture()
  const days = Array.from({length:5},(_,i)=>({
    asOf:'2026-01-30',date:'2026-01-'+(30-i),savedAt:String(i),
    rows:[{...row,values:{},scores:[1,2,3,4,5],total:15}],
  }))
  const path = join(dir,'snapshots.json')
  const original = JSON.stringify({version:1,days})
  await writeFile(path,original)
  const market = {stocks:new Map([[row.code,bars]])}
  await updatePatterns(market,dir)
  const first = (await readScoredHistory(dir))[0].rows[0]
  assert.equal(evaluatePattern(first.pattern.values).status,'标准型')
  bars.push({date:20260131,close:100,high:101,low:90,vol:9000})
  await updatePatterns(market,dir)
  assert.deepEqual((await readScoredHistory(dir))[0].rows[0],first)
  market.stocks.clear()
  await updatePatterns(market,dir)
  assert.equal((await readScoredHistory(dir))[0].rows[0].pattern,null)
  assert.equal(await readFile(path,'utf8'),original)
})
