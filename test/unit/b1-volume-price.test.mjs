import assert from 'node:assert/strict'
import test from 'node:test'
import { scoreVolumePrice, volumePoints } from '../../src/views/b1-volume-price.ts'
import { volumePrice } from '../../server/modules/b1/pattern.js'
import { metrics } from '../../src/views/b1-pattern.ts'
import { review, compareExtremes } from '../../scripts/b1-score-review.mjs'

const base = Object.fromEntries(metrics.map(m => [m.name, m.unit === '信号' ? 0 : m.tiers[0][0]]))
const make = (cap, close = 10, values = {}) => ({
  close, cap, code: String(cap), yellow: 10, white: 11,
  pattern: { values: { ...base, ...values }, volumePrice: { up: 1, down: 3, dry: 3, heavy: 0, paired: true, lastUpAge: 4 } },
})

test('实体严格超过 45%，排除高开收阴、低开假阳、等量上涨和缺开盘价', () => {
  const bars = Array.from({length:11}, () => ({open:10,close:10,high:10.2,low:10,vol:100}))
  const last = bars.at(-1)
  Object.assign(last, {close:10.09,vol:101})
  assert.equal(volumePrice(bars).up, 0)
  last.close = 10.1
  assert.equal(volumePrice(bars).up, 1)
  assert.equal(volumePrice(bars).lastUpAge, 0)
  last.vol = 100
  assert.equal(volumePrice(bars).up, 0)
  Object.assign(last, {open:10.15,vol:101})
  assert.equal(volumePrice(bars).up, 0)
  Object.assign(last, {low:9.7,open:9.7,close:9.99})
  assert.equal(volumePrice(bars).up, 0)
  last.open = null
  assert.equal(volumePrice(bars), null)
  assert.equal(volumePrice(bars.slice(0,10)), null)
})

test('先放后缩有时序和过半要求，放量下跌扣分，平量及无下跌日不冒充缩量', () => {
  const bars = Array.from({length:11}, () => ({open:10,close:10,high:11,low:9,vol:100}))
  Object.assign(bars[7], {close:9.8,vol:80})
  Object.assign(bars[8], {open:9.8,close:10.9,vol:120})
  Object.assign(bars[9], {close:10.6,vol:130})
  Object.assign(bars[10], {close:10.3,vol:130})
  assert.deepEqual(volumePrice(bars), {up:1,down:3,dry:1,heavy:1,paired:false,lastUpAge:2})
  bars[10].vol = 110
  assert.deepEqual(volumePoints(volumePrice(bars)), [20,10,20/3,15])
  bars[7].close = 10
  assert.deepEqual(volumePoints(volumePrice(bars)), [20,7.5,5,0])
  assert.deepEqual(volumePoints({up:3,down:0,dry:0,heavy:0,paired:false}), [20,0,0,0])
  assert.equal(volumePoints({up:1,down:1,dry:1,heavy:1,paired:true}), null)
})

test('同日四项方向正确、并列居中，不受行序和后续涨跌影响', () => {
  const high = make(90, 11, { 最大振幅: 4, 重心下移: -2, 地量比: .6 })
  const low = make(40, 9, { 最大振幅: 1, 重心下移: 1, 地量比: 1.5 })
  const mid = make(50)
  const ranked = scoreVolumePrice([low, mid, mid, high])
  assert.deepEqual(ranked.map(x => x.base), [60, 80, 80, 100])
  assert.deepEqual(ranked.map(x => x.total), [60, 80, 80, 97])
  assert.deepEqual(ranked[1].points, [20,15,10,15,5,5,5,5])
  assert.deepEqual(scoreVolumePrice([{ ...high, changePct: -99, latestClose: .11 }, mid, mid, low]), ranked.reverse())
  assert.deepEqual(scoreVolumePrice([mid, make(90)]).map(x => x.total), [75, 85])
})

test('扣分在分位 75% 开始，满额 19 分，放量后第 4 天不再扣观察期分', () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({
    ...make(100 + i, 11, { 首波高度: 10 + i, 最大振幅: 2 + i, 顶部相对量: 1 + i / 4 }),
    white: 11 + i,
  }))
  rows[4].pattern.volumePrice = { up: 2, down: 3, dry: 3, heavy: 0, paired: true, lastUpAge: 0 }
  rows[3].pattern.volumePrice.lastUpAge = 1
  const scores = scoreVolumePrice(rows)
  assert.deepEqual(scores[0].deductions, [0, 0, 0, 0, 0])
  assert.deepEqual(scores[3].deductions, [4.5, 3, 0, 0, 0])
  assert.deepEqual(scores[4].deductions, [6, 4, 3, 3, 3])
  assert.equal(scores[4].base - scores[4].total, 19)
  delete rows[4].pattern.volumePrice.lastUpAge
  assert.equal(scoreVolumePrice(rows)[4], null)
  rows[4].pattern.volumePrice = {up:0,down:3,dry:3,heavy:0,paired:false,lastUpAge:null}
  assert.equal(scoreVolumePrice(rows)[4].deductions[0], 0)
})

test('旧榜内重排不引入榜外股票，日内极端组必须成对，缺价不补位', () => {
  const rows = Array.from({length:10}, (_, i) => make(i + 1))
  rows[9].pattern.volumePrice = {up:2,down:3,dry:3,heavy:0,paired:true,lastUpAge:0}
  const days = [{ date:'2026-01-08', rows }]
  const dates = [20260108, 20260109]
  const stocks = new Map(rows.map(r => [r.code, [
    {date:dates[0],close:10}, {date:dates[1],close:r.cap === 10 ? 9.5 : 10.5},
  ]]))
  const market = { boards:new Map([['BK0500',dates.map(date=>({date}))]]),stocks }
  const result = review(days, market, 1)
  assert.equal(result[5].平均涨幅, -5)
  assert.equal(result[6].平均涨幅, 5)
  assert.deepEqual(compareExtremes(days,market,1).map(r=>r.笔数),[1,1])
  stocks.get('9').pop()
  assert.deepEqual(compareExtremes(days,market,1), [])
})

test('黄线和重心以振幅归一化，缺失、无效分母及单只样本不评分', () => {
  const high = make(90, 11, { 最大振幅: 8, 重心下移: 2 })
  const low = make(40, 10.5, { 最大振幅: 2, 重心下移: 1 })
  assert.deepEqual(scoreVolumePrice([high, low])[0].points.slice(4), [0, 10, 10, 10])
  const invalid = [{ ...high, pattern: null }, make(1, 10, { 最大振幅: 0 }), { ...low, yellow: 0 },
    make(NaN), make(70, 10, { 重心下移: null }), { ...high, pattern: { values: base } }]
  assert.ok(scoreVolumePrice([high, ...invalid]).every(v => v === null))
  assert.deepEqual(scoreVolumePrice([high, ...invalid, low]).filter(Boolean), scoreVolumePrice([high, low]))
})

test('固定窗口按市场交易日取价，停牌不顺延、不用以后价格补位，逐日等权', () => {
  const dates = [20260108, 20260109, 20260112, 20260113, 20260114]
  const rows = [1, 2, 3, 4, 5].map(i => make(i))
  const stocks = new Map(rows.map(r => [r.code, dates.map((date, i) => ({
    date, close: i < 3 ? 10 : i === 3 ? 10.5 : 9.5,
  }))]))
  const market = { boards: new Map([['BK0500', dates.map(date => ({ date }))]]), stocks }
  const days = ['2026-01-08','2026-01-09','2026-01-12'].map(date => ({ date, rows }))
  stocks.get('3').splice(3, 1)
  const result = review(days, market, 3)
  assert.equal(result[0].有效笔数, 9)
  assert.equal(result[0].平均涨幅, 0)
  assert.equal(result[3].涨至少5, 50)
  assert.equal(result[3].跌至少5, 50)
  stocks.get('5').splice(3, 1)
  assert.equal(review(days, market, 3)[3].有效笔数, 1)
})
