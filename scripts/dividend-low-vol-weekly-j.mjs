import assert from 'node:assert/strict'

const week = date => {
  const d = new Date(date + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7)
  return d.toISOString().slice(0, 10)
}

export function weeklySignals(prices, calendar) {
  const groups = []
  for (const b of prices) {
    if (groups.at(-1)?.week !== week(b.date)) groups.push({ week: week(b.date), date: b.date, h: b.h, l: b.l, c: b.c })
    else Object.assign(groups.at(-1), { date: b.date, h: Math.max(groups.at(-1).h, b.h), l: Math.min(groups.at(-1).l, b.l), c: b.c })
  }
  let k = 50, d = 50
  const signals = new Map()
  groups.forEach((b, i) => {
    if (i < 8) return
    const window = groups.slice(i - 8, i + 1)
    const h = Math.max(...window.map(x => x.h)), l = Math.min(...window.map(x => x.l))
    const rsv = h === l ? 50 : 100 * (b.c - l) / (h - l)
    k = (2 * k + rsv) / 3
    d = (2 * d + k) / 3
    const next = calendar[calendar.indexOf(b.date) + 1]
    // A trailing partial week must never produce a completed-week signal.
    if (next && week(next) !== b.week) signals.set(b.date, { k, d, j: 3 * k - 2 * d })
  })
  return signals
}

export function simulateWeeklyJ(prices, calendar, start, end, { mode = 'close', feeBp = 8, strategy = true, tacticalWeight = 0.5 } = {}) {
  assert(tacticalWeight > 0 && tacticalWeight <= 1, 'tacticalWeight must be in (0, 1]')
  const signals = weeklySignals(prices, calendar)
  const byDate = new Map(prices.map(b => [b.date, b]))
  const dates = calendar.filter(d => d >= start && d <= end)
  assert(byDate.has(start) && byDate.has(end))
  const rate = feeBp / 10000
  const initial = byDate.get(start)
  let core = (strategy ? 1 - tacticalWeight : 1) / (initial.close * (1 + rate))
  let units = 0, cash = strategy ? tacticalWeight : 0, peak = 1, drawdown = 0, exposure = 0
  let previous, pending, lastBuy
  const trades = [], rounds = [], daily = []
  for (const date of dates) {
    const b = byDate.get(date)
    if (!b) {
      assert(date === '2021-10-22')
      const equity = daily.at(-1).equity
      exposure += (equity - cash) / equity
      daily.push({ date, equity })
      continue
    }
    const action = strategy && (mode === 'close' ? signals.get(date) : pending)
    const signalDate = mode === 'close' ? date : pending?.date
    // Prior-close holders receive corporate actions; buyers on the ex-date do not.
    const split = previous ? b.o / b.open / (previous.o / previous.open) : 1
    core *= split
    units *= split
    if (action && ((units === 0 && action.j <= 0) || (units > 0 && action.j >= 100))) {
      const price = mode === 'close' ? b.close : b.open
      const side = units === 0 ? '买入' : '卖出'
      if (units === 0) { lastBuy = { date, value: cash }; units = cash / (price * (1 + rate)); cash = 0 }
      else { cash = units * price * (1 - rate); units = 0; rounds.push({ buy: lastBuy.date, sell: date, return: cash / lastBuy.value - 1 }) }
      trades.push({ date, signalDate, side, price, j: action.j })
    }
    pending = signals.has(date) ? { ...signals.get(date), date } : null
    const equity = cash + (core + units) * b.close
    assert(equity > 0 && cash >= 0 && units >= 0)
    peak = Math.max(peak, equity)
    drawdown = Math.min(drawdown, equity / peak - 1)
    exposure += (core + units) * b.close / equity
    daily.push({ date, equity })
    previous = b
  }
  const equity = daily.at(-1).equity
  const years = (Date.parse(end) - Date.parse(start)) / 86400000 / 365.25
  return { start, end, total: equity - 1, cagr: equity ** (1 / years) - 1, drawdown, exposure: exposure / dates.length, trades, rounds, openPosition: units > 0, daily }
}

export function runWeeklyJ({ series, calendar, end }) {
  const rows = []
  for (const [sampleStart, codes] of [['2021-08-02', ['512890', '515450', '515300', '515100']], ['2025-01-02', ['512890', '563020', '515450', '515300', '515100', '159307']], ['listing', ['515450']], ['2020-01-10', ['512890']]]) {
    for (const code of codes) {
      const prices = series[code].prices
      const start = sampleStart === 'listing' ? prices[0].date : sampleStart
      if (sampleStart === 'listing') assert.equal(start, '2020-02-26', '515450 listing sample must include the verified first trading day')
      const run = options => simulateWeeklyJ(prices, calendar, start, end, options)
      rows.push({
        code, source: series[code].source, sample: sampleStart,
        main: run({}), hold: run({ strategy: false }), nextOpen: run({ mode: 'open' }), cost20: run({ feeBp: 20 }),
        full: run({ tacticalWeight: 1 }), fullNextOpen: run({ tacticalWeight: 1, mode: 'open' }), fullCost20: run({ tacticalWeight: 1, feeBp: 20 }),
        ...(code === '512890' ? { fullCost3: run({ tacticalWeight: 1, feeBp: 3 }), mainCost3: run({ feeBp: 3 }), holdCost3: run({ strategy: false, feeBp: 3 }) } : {}),
      })
    }
  }
  return { cutoff: end, rows }
}
