import { scoreVolumePrice } from '../src/views/b1-volume-price.ts'
import { evaluatePattern } from '../src/views/b1-pattern.ts'
import { readScoredHistory } from '../server/modules/b1/pattern-history.js'
import { loadMarket, iso } from '../server/modules/b1/repository.js'
import { pathToFileURL } from 'node:url'

const mean = values => values.reduce((a, b) => a + b, 0) / values.length
const byShape = (a, b) => b.shape - a.shape || a.code.localeCompare(b.code)

// 按入选日等权。先按当时完整名单排名，缺后续价格只跳过该笔，不拿下一名补位。
function cohorts(days, market, horizon) {
  const dates = market.boards.get('BK0500').map(b => b.date)
  const samples = []
  for (const day of days) {
    const index = dates.findIndex(date => iso(date) === day.date)
    if (index < 0) throw Error('基准日线缺少入选日 ' + day.date)
    const target = horizon === '距今' ? Number(day.asOf.replaceAll('-', '')) : dates[index + horizon]
    if (!target || target <= dates[index]) continue
    const scores = scoreVolumePrice(day.rows)
    const entries = day.rows.flatMap((row, i) => {
      const shape = evaluatePattern(row.pattern?.values ?? {}).total
      if (shape === null || !scores[i]) return []
      const bars = market.stocks.get(row.code)
      const last = bars?.findLast(b => b.date === target)?.close
      const valid = last > 0 && bars.findLast(b => b.date === dates[index])?.close === row.close
      const gain = horizon === '距今' ? row.changePct :
        valid ? (Math.round(last * 100) - Math.round(row.close * 100)) * 100 / Math.round(row.close * 100) : null
      return [{ code: row.code, row, shape, base: scores[i].base, volumeScore: scores[i].total, gain }]
    })
    if (entries.length < 5) continue
    const size = Math.ceil(entries.length / 5)
    const shape = entries.slice().sort(byShape)
    const byScore = (a, b) => b.volumeScore - a.volumeScore || byShape(a, b)
    const ranked = entries.slice().sort(byScore)
    const old = entries.slice().sort((a, b) => b.base - a.base || byShape(a, b)).slice(0, size)
    const half = Math.ceil(size / 2)
    samples.push([entries, shape.slice(-size), shape.slice(0, size), ranked.slice(0, size),
      old, old.slice(0, half), old.slice().sort(byScore).slice(0, half)])
  }
  return samples
}

export function review(days, market, horizon) {
  const samples = []
  for (const groups of cohorts(days, market, horizon)) {
    const gains = groups.map(group => group.map(r => r.gain).filter(Number.isFinite))
    if (gains.every(group => group.length)) samples.push(gains)
  }
  if (!samples.length) return []
  return ['全部', '形态后20%', '形态前20%', '新量价前20%', '旧量价前20%', '旧高分内原前半', '旧高分内重排前半'].map((group, i) => {
    const daily = samples.map(s => s[i])
    const average = fn => Number(mean(daily.map(fn)).toFixed(2))
    const percent = fn => average(a => 100 * a.filter(fn).length / a.length)
    return { 交易日: horizon, 入选日数: daily.length, 分组: group, 有效笔数: daily.flat().length,
      平均涨幅: average(mean), 上涨率: percent(x => x > 0), 涨至少5: percent(x => x >= 5),
      跌至少5: percent(x => x <= -5), 跌至少10: percent(x => x <= -10) }
  })
}

// 旧榜前 20% 内按未来涨跌分组，只比较同日两侧都有样本的日期。未来价格仅供复盘。
export function compareExtremes(days, market, horizon = 5) {
  const pairs = cohorts(days, market, horizon).map(([, , , , old]) => [
    old.filter(r => Number.isFinite(r.gain) && r.gain >= 5),
    old.filter(r => Number.isFinite(r.gain) && r.gain <= -5),
  ]).filter(([up, down]) => up.length && down.length)
  if (!pairs.length) return []
  return ['涨至少5%', '跌至少5%'].map((label, i) => {
    const daily = pairs.map(pair => pair[i])
    const average = fn => Number(mean(daily.map(g => mean(g.map(r => fn(r.row))))).toFixed(2))
    return { 分组: label, 同日配对数: daily.length, 笔数: daily.flat().length,
      先放后缩占比: average(r => r.pattern.volumePrice.paired ? 100 : 0),
      距放量阳线天数: average(r => r.pattern.volumePrice.lastUpAge ?? 10),
      首波高度: average(r => r.pattern.values['首波高度']),
      白黄线偏离: average(r => (r.white / r.yellow - 1) * 100),
      四日最大振幅: average(r => r.pattern.values['最大振幅']),
      顶部相对量: average(r => r.pattern.values['顶部相对量']) }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const days = await readScoredHistory()
  if (!days.length) throw Error('暂无 B1 快照')
  const market = loadMarket(undefined, true)
  console.log(days.at(-1).date, '至', days[0].date, '按入选日等权，单位 %。未复权收盘价，缺价剔除，重复入选分别计数。')
  const results = [3, 5, '距今'].flatMap(n => review(days, market, n))
  if (!results.length) throw Error('缺少可比样本，请检查收盘快照和量价指标')
  console.table(results)
  console.log('旧量价前 20% 内，五日涨跌两组逐日均值对照。近十日无放量阳线时天数按 10 截断。')
  console.table(compareExtremes(days, market))
}
