interface BaseMetric {
  name: string
  formula: string
}

export type Metric = BaseMetric & ({
  unit: '%' | '倍' | '百分点' | '点'
  // 优先匹配最高分，未命中任何一档时记 0 分。
  direction: 'atLeast' | 'atMost'
  tiers: [threshold: number, points: number][]
  min?: number
  max?: number
  positive?: boolean
} | {
  unit: '信号'
  options: [label: string, score: number][]
})

export interface Factor {
  name: string
  check: string
  metrics: Metric[]
}

export const factors: Factor[] = [
  {
    name: '趋势结构', check: '黄白线、首波回撤、单针与砖型图',
    metrics: [
      { name: '黄白线 · 黄线 5 日涨幅', formula: '（今日知行多空线 ÷ 5 个交易日前知行多空线 − 1）× 100%', unit: '%',
        direction: 'atLeast', tiers: [[2, 6], [0, 3]], min: -100 },
      { name: '黄白线 · 距白线幅度', formula: '|收盘价 − 知行短期趋势线| ÷ 知行短期趋势线 × 100%', unit: '%',
        direction: 'atMost', tiers: [[2, 6], [5, 3]], min: 0 },
      { name: '首波回撤率', formula: '（首波高点 − 回调最低价）÷（首波高点 − 起点低价）× 100%', unit: '%',
        direction: 'atMost', tiers: [[40, 5], [60, 3]], min: 0 },
      { name: '单针', unit: '信号',
        formula: '今日按顺序取首个命中项。白线下20买要求短期 ≤ 20 且长期 ≥ 60。低位上穿指短期上穿长期且长期 < 20，或短期上穿 10 日值且该值 < 30。四线归零指 3、10、20、21 日值均 ≤ 6。',
        options: [['白线下20买', 4], ['低位上穿', 2], ['四线归零', 1], ['均未触发', 0]] },
      { name: '砖型图', unit: '信号',
        formula: '今日砖值上升为红柱。若昨日下降，且今日升幅 ≥ 昨日降幅的 2/3，按品红柱计。其余上升按普通红柱计。',
        options: [['品红柱', 4], ['普通红柱', 2], ['持平或下降', 0]] },
    ],
  },
  {
    name: '回调盈亏比', check: '到目标价的空间与到止损位的距离之比',
    metrics: [
      { name: '计划盈亏比', formula: '（目标价 − 计划买价）÷（计划买价 − 止损价）', unit: '倍',
        direction: 'atLeast', tiers: [[3, 25], [2.5, 20], [2, 15], [1.5, 10], [1, 5]], positive: true },
    ],
  },
  {
    name: '缩量情况', check: '当日相对量、回调均量与 my_vol 地量',
    metrics: [
      { name: '当日相对量', formula: '今日成交量 ÷ 前 5 日和前 10 日均量中较小的一个（均不含今日）', unit: '倍',
        direction: 'atMost', tiers: [[0.6, 10], [0.8, 7], [1, 3]], positive: true },
      { name: '回调相对量', formula: '回调期日均量 ÷ 首波日均量', unit: '倍',
        direction: 'atMost', tiers: [[0.6, 10], [0.8, 6], [1, 2]], positive: true },
      { name: 'my_vol · 地量', unit: '信号',
        formula: '今日成交量严格低于此前 5 个交易日的最小成交量，量柱下半段标黄。等于前低计 0 分。',
        options: [['半柱标黄', 5], ['未标黄', 0]] },
    ],
  },
  {
    name: '第一波启动', check: '首波涨幅、量能、上涨日占比与 my_macd 零轴状态',
    metrics: [
      { name: '首波涨幅', formula: '（首波高点 ÷ 起点低价 − 1）× 100%', unit: '%',
        direction: 'atLeast', tiers: [[15, 5], [8, 3]], positive: true },
      { name: '首波放量倍数', formula: '首波日均量 ÷ 起点日及此前 9 个交易日的日均量', unit: '倍',
        direction: 'atLeast', tiers: [[1.5, 5], [1.1, 3]], positive: true },
      { name: '首波上涨日占比', formula: '首波内收盘高于前收的天数 ÷ 首波交易日数 × 100%', unit: '%',
        direction: 'atLeast', tiers: [[70, 2], [50, 1]], min: 0, max: 100 },
      { name: 'my_macd · 首波 DIF', unit: '信号',
        formula: '只看起点次日至首波高点日。高点日 DIF > 0 时，区间内有上穿零轴的加粗红柱计 3 分，无上穿计 2 分。高点日 DIF ≤ 0 一律计 0 分。忽略后续回调。',
        options: [['正值且有上穿', 3], ['正值无上穿', 2], ['零或负值', 0]] },
    ],
  },
  {
    name: '板块风险', check: '行业相对大盘强弱与板块上涨广度',
    metrics: [
      { name: '行业 5 日超额涨幅', formula: '行业近 5 日涨幅减去同期基准涨幅，按百分点计。自动用东财 HS300_，手动可用沪深 300。', unit: '百分点',
        direction: 'atLeast', tiers: [[2, 5], [0, 3]] },
      { name: '行业上涨家数占比', formula: '今日收涨家数 ÷ 行业内正常交易家数 × 100%，平盘计入分母', unit: '%',
        direction: 'atLeast', tiers: [[60, 5], [40, 3]], min: 0, max: 100 },
    ],
  },
]

export const metrics = factors.flatMap(factor => factor.metrics)

export function maximum(factor: Factor) {
  return factor.metrics.reduce((sum, metric) => sum + ranges(metric)[0].score, 0)
}

export function validValue(metric: Metric, value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false
  if (metric.unit === '信号') return Number.isInteger(value) && value >= 0 && value < metric.options.length
  return (!metric.positive || value > 0)
    && (metric.min === undefined || value >= metric.min)
    && (metric.max === undefined || value <= metric.max)
}

export function points(metric: Metric, value: unknown): number | null {
  if (!validValue(metric, value)) return null
  if (metric.unit === '信号') return metric.options[value][1]
  return metric.tiers.find(([edge]) => metric.direction === 'atLeast' ? value >= edge : value <= edge)?.[1] ?? 0
}

export function sumComplete(scores: (number | null)[]) {
  return scores.includes(null) ? null : scores.reduce<number>((sum, n) => sum + Number(n), 0)
}

export function factorScores(values: Record<string, unknown>) {
  return factors.map(factor => sumComplete(factor.metrics.map(m => points(m, values[m.name]))))
}

export function ranges(metric: Metric) {
  if (metric.unit === '信号') return metric.options.map(([text, score]) => ({ text, score }))
  const up = metric.direction === 'atLeast'
  const rows = metric.tiers.map(([edge, score], i) => {
    const previous = metric.tiers[i - 1]?.[0]
    const text = i === 0
      ? (edge === metric.min && !up ? '＝' : up ? '≥' : '≤') + edge
      : up ? edge + ' ≤ x < ' + previous : previous + ' < x ≤ ' + edge
    return { text, score }
  })
  return [...rows, { text: (up ? '<' : '>') + metric.tiers.at(-1)![0], score: 0 }]
}

export const bands = [
  { min: 90, label: '90～100', b1: '20%～25%', b2: '10%～15%', b3: '5%～8%' },
  { min: 85, label: '85～89', b1: '15%～20%', b2: '8%～12%', b3: '3%～5%' },
  { min: 80, label: '80～84', b1: '10%～15%', b2: '5%～8%', b3: '2%～3%' },
  { min: 75, label: '75～79', b1: '5%～10%', b2: '3%～5%', b3: '放弃' },
  { min: 0, label: '低于 75', b1: '放弃', b2: '放弃', b3: '放弃' },
]

export const checks = [
  '已汇总这只股票的全部持仓，并核对账户总仓位。',
  '已写下判断失效的位置，算出加仓后距离止损位还有多远。',
  '已估算按止损价退出时，账户会损失多少元、占总资金多少。',
  '预计损失在事先设定的单笔风险预算内。',
  '加仓后没有超过单只股票和账户整体的仓位上限。',
  '风险预算仍有余量。若预算已用尽，即使出现新买点也不加仓。',
]
