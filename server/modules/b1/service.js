'use strict'
const { iso } = require('./repository')
const avg = a => a.reduce((s, n) => s + n, 0) / a.length
const smooth = (prev, value, alpha) => prev == null ? value : prev + alpha * (value - prev)
const minimum = (a, key) => Math.min(...a.map(x => x[key]))
const maximum = (a, key) => Math.max(...a.map(x => x[key]))
const cross = (a, b, c, d) => a <= b && c > d
const cents = price => Math.round(price * 100)

function indicators(bars, observe) {
  let k = 50, d = 50, ema, white, fast, slow, v2, v4, v5
  const dif = [], bricks = []
  let j = null
  for (let i = 0; i < bars.length; i++) {
    const close = bars[i].close
    ema = smooth(ema, close, 2 / 11)
    white = smooth(white, ema, 2 / 11)
    fast = smooth(fast, close, 2 / 13)
    slow = smooth(slow, close, 2 / 27)
    dif.push(fast - slow)
    const rsv = n => {
      const a = bars.slice(Math.max(0, i + 1 - n), i + 1)
      const low = minimum(a, 'low'), high = maximum(a, 'high')
      return high === low ? null : (close - low) / (high - low) * 100
    }
    const r = rsv(9)
    j = null
    if (r !== null) {
      k = smooth(k, r, 1 / 3)
      d = smooth(d, k, 1 / 3)
      j = 3 * k - 2 * d
    }
    const x = rsv(4)
    if (x === null) bricks.push(null)
    else {
      v2 = smooth(v2, 10 - x, 1 / 4)
      v4 = smooth(v4, x, 1 / 6)
      v5 = smooth(v5, v4, 1 / 6)
      bricks.push(Math.max(0, v5 - v2 - 4))
    }
    if (observe) observe(i, white, r === null ? null : k, r === null ? null : d, j, dif[i], bricks[i])
  }
  const yellow = offset => avg([14, 28, 57, 114].map(n => avg(bars.slice(-n - offset, offset ? -offset : undefined).map(x => x.close))))
  return { j, white, yellow: yellow(0), previous: yellow(5), dif, bricks }
}

function needleAt(bars, n, end) {
  if (end < n) return null
  const a = bars.slice(end - n, end)
  const low = cents(minimum(a, 'low')), high = cents(maximum(a, 'close'))
  return high === low ? null : 100 * (cents(a.at(-1).close) - low) / (high - low)
}
function needle(bars) {
  const value = (n, end) => needleAt(bars, n, end)
  const [s, m, mid, l] = [3, 10, 20, 21].map(n => value(n, bars.length))
  const [ps, pm, pl] = [3, 10, 21].map(n => value(n, bars.length - 1))
  if ([s, m, mid, l, ps, pm, pl].includes(null)) return null
  if (s <= 20 && l >= 60) return 0
  if ((l < 20 && cross(ps, pl, s, l)) || (m < 30 && cross(ps, pm, s, m))) return 1
  return Math.max(s, m, mid, l) <= 6 ? 2 : 3
}
function brick([a,b,c]) {
  if ([a,b,c].includes(null)) return null
  return c <= b ? 2 : a > b && (c - b) * 3 >= (a - b) * 2 ? 0 : 1
}
function passes({ white, yellow, j }, cap) {
  return white > yellow && Number.isFinite(j) && j < 20 && cap > 35
}

function measure(bars, t, sector) {
  const last = bars.at(-1), n = bars.length
  const peak = maximum(bars.slice(-11, -1), 'high')
  const end = bars.findLastIndex((x,i) => i < n - 1 && x.high === peak)
  const low = minimum(bars.slice(end - 10, end), 'low')
  const start = bars.findLastIndex((x,i) => i < end && x.low === low)
  const wave = bars.slice(start + 1, end + 1), pull = bars.slice(end + 1)
  const stop = minimum(pull, 'low'), close = last.close
  const volume = rows => avg(rows.map(x => x.vol))
  const before = bars.slice(-6, -1)
  const up = wave.filter((x,i) => x.close > bars[start + i].close).length
  const crossed = t.dif.slice(start + 1, end + 1).some((v,i) => v > 0 && t.dif[start + i] <= 0)
  const structure = peak > low && stop > low && peak > close
  const validPlan = structure && close > stop
  const values = {
    '黄白线 · 黄线 5 日涨幅': (t.yellow - t.previous) * 100 / t.previous,
    '黄白线 · 距白线幅度': Math.abs(close - t.white) * 100 / t.white,
    '首波回撤率': structure ? (cents(peak) - cents(stop)) * 100 / (cents(peak) - cents(low)) : null,
    '单针': needle(bars),
    '砖型图': brick(t.bricks.slice(-3)),
    '计划盈亏比': validPlan ? (cents(peak) - cents(close)) / (cents(close) - cents(stop)) : null,
    '当日相对量': last.vol / Math.min(volume(before), volume(bars.slice(-11, -1))),
    '回调相对量': volume(pull) / volume(wave),
    'my_vol · 地量': last.vol < minimum(before, 'vol') ? 0 : 1,
    '首波涨幅': (cents(peak) - cents(low)) * 100 / cents(low),
    '首波放量倍数': volume(wave) / volume(bars.slice(start - 9, start + 1)),
    '首波上涨日占比': up * 100 / wave.length,
    'my_macd · 首波 DIF': t.dif[end] <= 0 ? 2 : crossed ? 0 : 1,
    '行业 5 日超额涨幅': sector?.excess ?? null,
    '行业上涨家数占比': sector?.breadth ?? null,
  }
  return { start: iso(bars[start].date), end: iso(bars[end].date), low, peak, stop, close, values,
    reason: !structure ? '首波或回调结构失效' : !validPlan ? '收盘价触及回调低点' :
      Object.values(values).some(v => !Number.isFinite(v)) ? '行业或指标数据不足' : '' }
}

function scan({ date, stocks, capital, names, industries, byCode, boards, memberDate, capitalDate }) {
  const rows = [], sectors = new Map()
  const base = boards.get('BK0500')
  if (!base || base.length < 6 || base.at(-1).date !== date) throw Error('本地比较基准不足')
  const gain = a => (a.at(-1).close / a.at(-6).close - 1) * 100
  for (const [id, { members, name }] of industries) {
    const series = boards.get(id)
    if (!series || series.length < 6 || series.at(-1).date !== date || series.at(-6).date !== base.at(-6).date) continue
    const traded = [...members].map(c => stocks.get(c)).filter(a => a?.length >= 2 && a.at(-1).date === date)
    if (!traded.length || traded.length < members.size * .9) continue
    const rising = traded.filter(a => a.at(-1).close > a.at(-2).close).length
    sectors.set(id, { name, excess: gain(series) - gain(base), breadth: rising * 100 / traded.length })
  }
  let checked = 0
  for (const [code, bars] of stocks) {
    if (bars.length < 120 || bars.at(-1).date !== date || !capital.has(code)) continue
    const cap = cents(bars.at(-1).close) * capital.get(code) / 1e10
    const t = indicators(bars)
    if (t.j === null) continue
    checked++
    if (!passes(t, cap)) continue
    const sector = sectors.get(byCode.get(code))
    rows.push({ code, name: names.get(code) || code, industry: sector?.name ?? '待核',
      cap, white: t.white, yellow: t.yellow, j: t.j, ...measure(bars, t, sector) })
  }
  if (!checked) throw Error('没有可核验的本地行情')
  return { date: iso(date), memberDate, capitalDate, total: stocks.size, checked, rows }
}
module.exports = { scan, passes, measure, indicators, needle, needleAt, brick }
