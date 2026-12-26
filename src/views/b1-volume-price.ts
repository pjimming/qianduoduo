export interface VolumePrice {
  up: number
  down: number
  dry: number
  heavy: number
  paired: boolean
  lastUpAge?: number | null
}

interface Entry {
  close: number
  yellow: number
  white: number
  cap: number
  pattern?: { values: Record<string, number | null>, volumePrice?: VolumePrice | null } | null
}

export const volumeFactors = [
  { name: '实体阳线放量', formula: '近 10 日出现至少一次记 20 分。收盘高于前收和开盘，阳线实体超过当日高低差的 45%，成交量高于前一交易日。多次出现不叠加' },
  { name: '下跌缩量', formula: '15 分 × 缩量下跌日数 ÷ 下跌日数。下跌指收盘低于前收，缩量指成交量低于前一交易日' },
  { name: '放量下跌扣后得分', formula: '从 10 分中扣除 10 分 × 放量下跌日数 ÷ 下跌日数。平量下跌不扣分，也不算缩量。没有下跌日时，两个下跌指标都记 0 分' },
  { name: '先放后缩', formula: '放量实体阳线之后出现缩量下跌，且 10 日内超过一半的下跌日缩量，记 15 分' },
]
export const relativeFactors = [
  { name: '相对黄线', formula: '（收盘价 ÷ 黄线 − 1）× 100 ÷ 四日最大振幅，越高得分越多' },
  { name: '重心稳定', formula: '四日重心下移幅度 ÷ 四日最大振幅，越小得分越多' },
  { name: '波动空间', formula: '近四日最大振幅，越大得分越多，也可能放大跌幅' },
  { name: '市值规模', formula: '按入选日收盘价与快照股本估算的总市值，越大得分越多' },
]

export const riskFactors = [
  { name: '放量后观察期', formula: '距最近一根放量实体阳线不足 4 个交易日，每少一天扣 1.5 分，当天扣 6 分。近 10 日没有该阳线时不重复扣分' },
  { name: '顶部放量', formula: '顶部相对量超过 1 倍后，每多 0.25 倍扣 1 分，按比例计算，最多扣 4 分' },
  { name: '均线偏离', formula: '白线相对黄线的涨幅，即（白线 ÷ 黄线 − 1）× 100%，按同日分位扣分' },
  { name: '首波过高', formula: '首波高度按同日分位扣分' },
  { name: '振幅过大', formula: '四日最大振幅按同日分位扣分，抵消部分波动空间得分' },
]

export function volumePoints(v: VolumePrice) {
  const { up, down, dry, heavy, paired } = v
  if (![up, down, dry, heavy].every(n => Number.isInteger(n) && n >= 0) ||
      up + down > 10 || dry + heavy > down || typeof paired !== 'boolean' || (paired && (!up || !dry))) return null
  return [up ? 20 : 0, down ? 15 * dry / down : 0, down ? 10 * (down - heavy) / down : 0,
    paired && dry * 2 > down ? 15 : 0]
}

function inputs(row: Entry) {
  const v = row.pattern?.values
  const span = v?.['最大振幅'], drift = v?.['重心下移'], height = v?.['首波高度'], top = v?.['顶部相对量']
  const volume = row.pattern?.volumePrice
  if (!volume || span == null || span <= 0 || drift == null || height == null || height < 0 ||
      top == null || top < 0 || row.cap <= 0 || row.close <= 0 || row.yellow <= 0 || row.white <= 0 ||
      ![row.cap, row.close, row.yellow, row.white, span, drift, height, top].every(Number.isFinite)) return null
  const age = volume.lastUpAge
  if (volume.up ? (age == null || !Number.isInteger(age) || age < 0 || age > 10 - volume.up) : age !== null) return null
  const values = [(row.close / row.yellow - 1) * 100 / span, -drift / span, span, row.cap,
    (row.white / row.yellow - 1) * 100, height]
  if (!values.every(Number.isFinite)) return null
  return { values, age, top }
}

// 仅在同日第 75 百分位以上线性扣分，单项最多扣 3 分。
const tail = (rank: number) => Math.max(0, rank - 0.75) * 12
const round = (value: number) => Number(value.toFixed(1))
const sum = (items: number[]) => items.reduce((a, b) => a + b, 0)
interface VolumeScore {
  total: number
  base: number
  points: number[]
  deductions: number[]
}

// 先按入选日全组计算，再筛选、翻页。后续收盘和涨幅不参与评分。
export function scoreVolumePrice(rows: readonly Entry[]) {
  const results: (VolumeScore | null)[] = rows.map(() => null)
  const pool = rows.flatMap((row, index) => {
    const data = inputs(row)
    const points = row.pattern?.volumePrice && volumePoints(row.pattern.volumePrice)
    return data && points ? [{ index, ...data, points, ranks: [] as number[] }] : []
  })
  if (pool.length < 2) return results
  for (let i = 0; i < pool[0].values.length; i++) {
    pool.sort((a, b) => a.values[i] - b.values[i])
    for (let first = 0; first < pool.length;) {
      let end = first + 1
      while (end < pool.length && pool[end].values[i] === pool[first].values[i]) end++
      // 并列取平均名次，全组同值则各得 5 分。
      const rank = ((first + end - 1) / 2) / (pool.length - 1)
      for (let k = first; k < end; k++) pool[k].ranks.push(rank)
      first = end
    }
  }
  for (const { index, points, ranks, top, age } of pool) {
    points.push(...ranks.slice(0, relativeFactors.length).map(rank => rank * 10))
    const [, , span, , spread, height] = ranks
    const deductions = [
      age == null ? 0 : Math.max(0, 4 - age) * 1.5,
      Math.min(4, Math.max(0, top - 1) * 4),
      tail(spread), tail(height), tail(span),
    ]
    const base = sum(points)
    results[index] = { total: round(Math.max(0, base - sum(deductions))), base: round(base), points, deductions }
  }
  return results
}
