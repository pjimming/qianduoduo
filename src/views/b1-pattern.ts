import { points, sumComplete, type Factor } from './b1-scoring.ts'

// 旧版评分留在原始快照。此处定义形态复评和手动核对的同一套分档。
export const factors: Factor[] = [
  { name: '底部启动', check: '低位放量上涨，首波有空间', metrics: [
    { name: '启动量比', formula: '启动量 ÷ 启动前 10 日均量。未找到低位上涨日记 0。', unit: '倍',
      direction: 'atLeast', tiers: [[2.5,12],[2,9],[1.5,6]], min: 0 },
    { name: '首波高度', formula: '高点相对起点最低价的涨幅。', unit: '%',
      direction: 'atLeast', tiers: [[15,8],[10,6],[6,4]], min: 0 },
  ] },
  { name: '顶部抛压', check: '顶部量小于启动量，剔除放量阴线、A 杀与高位堆量', metrics: [
    { name: '顶部相对量', formula: '启动次日至评分日，最高价达到峰值 95% 的各日最大量 ÷ 启动量。未再进入高区记 0，无启动日记 1。', unit: '倍',
      direction: 'atMost', tiers: [[0.6,9],[0.8,6],[0.95,3]], min: 0 },
    { name: '结构排查', formula: '按第三章排除条件逐条核对。时间换空间只允许消化非顶部的早期放量，任何硬性排除均记 0 分。', unit: '信号',
      options: [['标准型',6],['时间换空间型',4],['触发排除',0]] },
  ] },
  { name: '量价节奏', check: '首次缩量、两日回升、再次缩量，末端地量地价', metrics: [
    { name: '首次缩量', formula: '高点后连续两天均量 ÷ 启动量，且第二天量低于第一天。取二次回升之前紧邻的两天。', unit: '信号',
      options: [['不超过 50%',4],['超过 50% 至 75%',2],['未形成',0]] },
    { name: '二次放量', formula: '连续两天收盘均高于前收，取较小日量 ÷ 首次缩量两日均量。无合格前段或无两连涨记 0。', unit: '倍',
      direction: 'atLeast', tiers: [[1.5,6],[1.25,4],[1.1,2]], min: 0 },
    { name: '再次缩量', formula: '二次回升后至少两日。最近两日均量 ÷ 二次回升两日均量，且今日量不高于昨日。', unit: '信号',
      options: [['不超过 50%',5],['超过 50% 至 75%',3],['未形成',0]] },
    { name: '地量比', formula: '今日量 ÷ 此前 5 日最低量。严格小于 1 才触发 my_vol 半柱标黄，等量只算接近地量。', unit: '倍',
      direction: 'atMost', tiers: [[0.8,9],[0.95,7],[1,5]], positive: true },
    { name: '距低点', formula: '今日收盘相对最近 10 日最低价（含今日）的涨幅。', unit: '%',
      direction: 'atMost', tiers: [[1,6],[2,4],[3,2]], min: 0 },
  ] },
  { name: '末端企稳', check: '近四日涨跌幅、振幅和收盘重心', metrics: [
    { name: '最大涨跌幅', formula: '近 4 日每天收盘相对前收涨跌幅的绝对值，取最大值。', unit: '%',
      direction: 'atMost', tiers: [[1,8],[1.5,6],[2,3]], min: 0 },
    { name: '最大振幅', formula: '近 4 日每天（最高价 − 最低价）÷ 前收 × 100%，取最大值，限制长影线。', unit: '%',
      direction: 'atMost', tiers: [[2,6],[3,4],[4,2]], min: 0 },
    { name: '重心下移', formula: '（前两日均收 − 后两日均收）÷ 前两日均收 × 100%。重心上移为负。', unit: '%',
      direction: 'atMost', tiers: [[0,6],[0.75,4],[1.5,2]] },
  ] },
  { name: '低位支撑', check: 'J 低位，回踩白线或黄线并守住支撑', metrics: [
    { name: 'KDJ · J', formula: '按东财 KDJ（9、3、3）日线 J 值计分，单位为指标点。13 至 14 为容差区。', unit: '点',
      direction: 'atMost', tiers: [[0,8],[5,6],[13,4],[14,2]] },
    { name: '距均线', formula: '收盘与白线、黄线的绝对偏离率取小。时间换空间型只看黄线。', unit: '%',
      direction: 'atMost', tiers: [[1,5],[2,3],[3,1]], min: 0 },
    { name: '支撑确认', formula: '盘中低于黄线而收盘回到黄线及以上，或全天守住黄线。收盘失守黄线或回调跌穿起点均淘汰。', unit: '信号',
      options: [['下破后收回',2],['守住黄线',1],['支撑失效',0]] },
  ] },
]
export const metrics = factors.flatMap(f => f.metrics)

export function evaluatePattern(values: Record<string, unknown>) {
  const scores = factors.map(f => sumComplete(f.metrics.map(m => points(m, values[m.name]))))
  const total = sumComplete(scores)
  const failed = metrics.filter(m => points(m, values[m.name]) === 0).map(m => m.name)
  const status = total === null ? '待核' : failed.length || total < 75 ? '不选'
    : values['结构排查'] === 1 ? '时间换空间型' : '标准型'
  return { scores, total, failed, status, eligible: status === '标准型' || status === '时间换空间型' }
}
