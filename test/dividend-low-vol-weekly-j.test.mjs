import { test } from 'node:test'
import assert from 'node:assert/strict'
import { weeklySignals, simulateWeeklyJ } from '../scripts/dividend-low-vol-weekly-j.mjs'

const bars = Array.from({ length: 60 }, (_, i) => {
  const d = new Date('2024-01-05T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + i * 7)
  const close = i < 25 ? 100 - 3 * i : 25 + 4 * (i - 25)
  return { date: d.toISOString().slice(0, 10), open: close, close, h: close + 1, l: close - 1, c: close, o: close }
})
const calendar = bars.map(b => b.date)
test('split and reinvested dividends preserve combined-account wealth', () => {
  for (const close of [50, 90]) {
    const prices = [
      { date: '2024-01-04', open: 100, close: 100, o: 100, c: 100, h: 100, l: 100 },
      { date: '2024-01-05', open: close, close, o: 100, c: 100, h: 100, l: 100 },
    ]
    const dates = prices.map(b => b.date)
    for (const strategy of [true, false]) {
      const result = simulateWeeklyJ(prices, dates, dates[0], dates[1], { strategy, feeBp: 0 })
      assert(Math.abs(result.total) < 1e-12)
    }
  }
})
test('weekly J excludes the unfinished trailing week and signals use only past bars', () => {
  const signals = weeklySignals(bars, calendar)
  assert(!signals.has(calendar.at(-1)))
  assert.equal(signals.size, bars.length - 9)
  const altered = bars.map((b, i) => i > 30 ? { ...b, c: 1000, h: 1001 } : b)
  assert.deepEqual([...signals].filter(([date]) => date <= calendar[30]), [...weeklySignals(altered, calendar)].filter(([date]) => date <= calendar[30]))
})
test('combined account buys low J, sells high J, leaves core intact and defers open fills', () => {
  const run = options => simulateWeeklyJ(bars, calendar, calendar[0], calendar.at(-1), options)
  const result = run({ feeBp: 0 })
  assert(result.trades.length >= 2)
  assert(result.trades.every(t => t.side === '买入' ? t.j <= 0 : t.j >= 100))
  assert.equal(result.trades[0].side, '买入')
  assert.equal(result.trades[1].side, '卖出')
  const buy = result.trades[0].price, sell = result.trades[1].price
  const expected = 0.5 * bars.at(-1).close / bars[0].close + 0.5 * sell / buy
  assert(Math.abs(result.total + 1 - expected) < 1e-12)
  const later = run({ mode: 'open', feeBp: 0 })
  assert.equal(later.trades[0].date, calendar[calendar.indexOf(result.trades[0].date) + 1])
  const hold = run({ strategy: false, feeBp: 0 })
  assert(Math.abs(hold.total + 1 - bars.at(-1).close / bars[0].close) < 1e-12)
  assert(run({ feeBp: 20 }).total < result.total)
})

test('full J account waits in cash, invests all proceeds and exactly explains the half account', () => {
  for (const feeBp of [0, 8, 20]) {
    const run = options => simulateWeeklyJ(bars, calendar, calendar[0], calendar.at(-1), { feeBp, ...options })
    const full = run({ tacticalWeight: 1 })
    const half = run({})
    const hold = run({ strategy: false })
    const firstBuy = full.trades[0]
    assert(full.daily.filter(b => b.date < firstBuy.date).every(b => b.equity === 1))
    assert.deepEqual(full.trades, half.trades)
    assert.equal(full.rounds.length, 1)
    assert(!full.openPosition)
    const expected = full.trades[1].price / firstBuy.price * (1 - feeBp / 10000) / (1 + feeBp / 10000)
    assert(Math.abs(full.total + 1 - expected) < 1e-12)
    for (let i = 0; i < calendar.length; i++) {
      assert(Math.abs(half.daily[i].equity - (full.daily[i].equity + hold.daily[i].equity) / 2) < 1e-12)
    }
    const splitBars = bars.map(b => b.date > firstBuy.date ? { ...b, open: b.open / 2, close: b.close / 2 } : b)
    const split = simulateWeeklyJ(splitBars, calendar, calendar[0], calendar.at(-1), { feeBp, tacticalWeight: 1 })
    assert.deepEqual(split.daily, full.daily)
  }
})
