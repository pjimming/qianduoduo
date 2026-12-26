'use strict'
const { readChartSource } = require('./chart-repository')
const { indicators, needleAt, brick } = require('./service')
const { iso, INDICATOR_BARS } = require('./repository')

// 从图表截止日向过去累计价格变换。除权日当天已是新价格，成交量保留实量。
function forwardAdjust(bars, events) {
  let scale = 1, shift = 0, next = 0
  const result = new Array(bars.length)
  for (let i = bars.length-1; i >= 0; i--) {
    const bar = bars[i]
    while (events[next]?.date > bar.date) {
      const {cash, bonus, rights, price} = events[next++]
      const divisor = 10 + bonus + rights
      shift += scale * (price * rights - cash) / divisor
      scale *= 10 / divisor
    }
    const adjust = x => Math.round((x*scale + shift)*100)/100
    result[i] = {...bar, high:adjust(bar.high), low:adjust(bar.low), close:adjust(bar.close),
      ...(bar.open == null ? {} : {open:adjust(bar.open)})}
  }
  return result
}

function chartPoints(bars) {
  const points = []
  let dea = 0, prevDif = 0, prevBrick = null, olderBrick = null
  indicators(bars,(i, white, k, d, j, dif, value) => {
    const b = bars[i]
    const closeAvg = periods => {
      if (i+1 < periods.at(-1)) return null
      let sum = 0
      for (const n of periods) {
        let total = 0
        for (let t=i+1-n; t<=i; t++) total += bars[t].close
        sum += total/n
      }
      return sum/periods.length
    }
    dea += (dif-dea)*0.2
    const last = bars[i-1]?.close
    points.push({
      ...b, date:iso(b.date), change:last > 0 ? (b.close-last)*100/last : null,
      white, yellow:closeAvg([14,28,57,114]), bbi:closeAvg([3,6,12,24]),
      ground:i >= 5 && bars.slice(i-5,i).every(v => b.vol < v.vol),
      brick:value, prevBrick, reversal:brick([olderBrick,prevBrick,value]) === 0,
      k,d,j, short:needleAt(bars,3,i+1), long:needleAt(bars,21,i+1),
      dif,dea,macd:(dif-dea)*2, cross:prevDif <= 0 && dif > 0 ? 1 : prevDif >= 0 && dif < 0 ? -1 : 0,
    })
    prevDif = dif
    olderBrick = prevBrick
    prevBrick = value
  })
  return points.slice(-INDICATOR_BARS)
}

async function getChart({code,date,mode}, source = readChartSource, now = new Date()) {
  const local = new Date(now.getTime()+8*3600000)
  if (local.getUTCHours()<15) local.setUTCDate(local.getUTCDate()-1)
  if (!/^(60|68|00|30|92)\d{4}$/.test(code) || !/^\d{4}-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date ||
      date > local.toISOString().slice(0,10) || !['raw','qfq'].includes(mode)) {
    return { status:400, body:{error:'请核对股票代码、收盘日期与复权方式'} }
  }
  const {bars,tags,actions} = await source(code,Number(date.replaceAll('-','')),mode === 'qfq')
  if (!bars.length) return { status:404, body:{error:'本地没有这只股票的已收盘日线'} }
  const adjusted = mode === 'qfq' && actions !== null
  const points = chartPoints(adjusted ? forwardAdjust(bars,actions) : bars)
  return { status:200, body:{code, date, mode:adjusted ? 'qfq':'raw', tags, points} }
}

module.exports = { getChart, chartPoints, forwardAdjust }
