'use strict'
const { iso } = require('./repository')
const meanVol = a => a.reduce((s,x) => s + x.vol, 0) / a.length
const high = a => Math.max(...a.map(x => x.high))
const low = a => Math.min(...a.map(x => x.low))
const cents = x => Math.round(x * 100)
const pct = (x,y) => 100 * (cents(x) - cents(y)) / cents(y)

// 只看截至入选日的十根 K 线，每根和紧邻前一交易日比较。缺失开盘不能以前收代替。
function volumePrice(bars) {
  if (bars.length < 11) return null
  let up = 0, down = 0, dry = 0, heavy = 0, paired = false, lastUpAge = null
  for (let i = bars.length - 10; i < bars.length; i++) {
    const b = bars[i], prior = bars[i - 1]
    if (![b.open, b.close, b.high, b.low, b.vol, prior.close, prior.vol].every(x => Number.isFinite(x) && x > 0) ||
        b.open < b.low || b.open > b.high || b.close < b.low || b.close > b.high) return null
    const body = cents(b.close) - cents(b.open)
    if (b.close > prior.close && body * 100 > (cents(b.high) - cents(b.low)) * 45 && b.vol > prior.vol) {
      up++
      lastUpAge = bars.length - 1 - i
    } else if (b.close < prior.close) {
      down++
      if (b.vol < prior.vol) {
        dry++
        if (up) paired = true
      } else if (b.vol > prior.vol) heavy++
    }
  }
  return { up, down, dry, heavy, paired, lastUpAge }
}

// bars 必须截止入选日。白黄线和 J 沿用入选时的原值。
function measurePattern(bars, row) {
  if (bars.length < 56 || bars.at(-1).close !== row.close ||
      ![row.white,row.yellow,row.j].every(Number.isFinite)) return null
  const n = bars.length, last = bars.at(-1)
  const peak = high(bars.slice(-31,-1))
  const top = bars.findLastIndex((b,i) => i < n-1 && b.high === peak)
  const floor = low(bars.slice(top-15,top))
  const start = bars.findLastIndex((b,i) => i < top && b.low === floor)
  const height = pct(peak,floor)
  const relative = i => bars[i].vol / meanVol(bars.slice(i-10,i))
  let launch = -1, multiple = 0
  for (let i = start; i <= top; i++) {
    if (bars[i-1].close > (peak+floor)/2 || pct(bars[i].close,bars[i-1].close) < 2) continue
    const ratio = relative(i)
    if (ratio >= multiple) { launch = i; multiple = ratio }
  }
  const volume = launch < 0 ? 0 : bars[launch].vol
  const risk = new Set()
  let early = -1, missingOpen = false, topVolume = 0
  const nearTop = i => cents(bars[i].high)*100 >= cents(peak)*95
  const heavy = i => relative(i) >= 1.5
  for (let i = start; i < n; i++) {
    const b = bars[i]
    if (i > launch && nearTop(i)) topVolume = Math.max(topVolume,b.vol)
    if (heavy(i)) {
      if (nearTop(i) && i !== launch) risk.add('高位放量')
      // 本机部分旧缓存没有开盘价，不能把前收当作开盘。
      if (b.open == null && b.close < b.high && (!nearTop(i) || i === launch)) missingOpen = true
      if (b.close < b.open) {
        if (nearTop(i)) risk.add('高位放量阴线')
        else if (i === launch) risk.add('启动日放量阴线')
        else early = i
      }
    }
    if (i >= top && pct(b.close,high(bars.slice(Math.max(top,i-3),i+1))) <= -12)
      risk.add('A 杀')
    if (i >= start+4) {
      const window = bars.slice(i-4,i+1)
      const closes = window.map(x => x.close)
      if (window.filter((_,j) => nearTop(i-4+j) && heavy(i-4+j)).length >= 3 &&
          pct(Math.max(...closes),Math.min(...closes)) <= 4) risk.add('高位堆量横盘')
    }
  }
  const required = height >= 30 ? 20 : height >= 15 ? 15 : 10
  const flat = bars.slice(-required).map(b => b.close)
  const distance = line => Math.abs(last.close - line) * 100 / line
  const digest = n-1-Math.max(early,top) >= required &&
    pct(Math.max(...flat),Math.min(...flat)) <= 8 && distance(row.yellow) <= 3
  if (early >= 0 && !digest) risk.add('非顶部放量阴线尚未消化')
  const type = risk.size ? 2 : missingOpen ? null : digest ? 1 : 0

  // 两次缩量和中间两日回升必须按时间顺序。优先最近的有效回升。
  let first = 2, rebound = 0, second = 2, pulse = -1
  if (multiple >= 1.5) {
    for (let i = n-4; i >= top+3; i--) {
      const before = meanVol(bars.slice(i-2,i))
      if (bars[i-1].vol >= bars[i-2].vol || before/volume > 0.75) continue
      if (first === 2) first = before/volume <= 0.5 ? 0 : 1
      if (bars[i].close <= bars[i-1].close || bars[i+1].close <= bars[i].close) continue
      const strength = Math.min(bars[i].vol,bars[i+1].vol)/before
      if (strength <= rebound) continue
      first = before/volume <= 0.5 ? 0 : 1
      rebound = strength
      pulse = i
      if (strength < 1.1) continue
      const ratio = meanVol(bars.slice(-2))/meanVol(bars.slice(i,i+2))
      if (last.vol <= bars[n-2].vol && ratio <= 0.75) second = ratio <= 0.5 ? 0 : 1
      break
    }
  }
  const recent = bars.slice(-4)
  const delta = recent.map((b,i) => Math.abs(pct(b.close,bars[n-5+i].close)))
  const spans = recent.map((b,i) => 100*(cents(b.high)-cents(b.low))/cents(bars[n-5+i].close))
  const [a,b,c,d] = recent.map(x=>cents(x.close))
  const drift = 100*(a+b-c-d)/(a+b)
  if (drift > 1.5 && meanVol(recent.slice(2)) > meanVol(recent.slice(0,2))) risk.add('放量下移')
  const stop = low(bars.slice(top+1))
  const broken = last.close < row.yellow || stop <= floor || last.close >= peak
  const date = i => i < 0 ? null : iso(bars[i].date)
  return {
    start:date(start), end:date(top), launch:date(launch), pulse:date(pulse),
    low:floor, peak, stop, risk:[...risk], missingOpen, required, volumePrice:volumePrice(bars),
    values:{
      '启动量比':multiple, '首波高度':height, '顶部相对量':volume ? topVolume/volume : 1,
      '结构排查':risk.size ? 2 : type,
      '首次缩量':first, '二次放量':rebound, '再次缩量':second,
      '地量比':last.vol/Math.min(...bars.slice(-6,-1).map(b=>b.vol)),
      '距低点':pct(last.close,low(bars.slice(-10))),
      '最大涨跌幅':Math.max(...delta), '最大振幅':Math.max(...spans), '重心下移':drift,
      'KDJ · J':row.j, '距均线':digest ? distance(row.yellow) : Math.min(distance(row.white),distance(row.yellow)),
      '支撑确认':broken ? 2 : last.low < row.yellow ? 0 : 1,
    },
  }
}
module.exports = { measurePattern, volumePrice }
