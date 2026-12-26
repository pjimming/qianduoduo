import assert from 'node:assert/strict'
import test from 'node:test'
import { factors, maximum, metrics, points, ranges } from '../../src/views/b1-scoring.ts'

test('B1 五项权重合计 100，15 项指标名称唯一', () => {
  assert.deepEqual(factors.map(maximum), [25, 25, 25, 15, 10])
  assert.equal(new Set(metrics.map(m => m.name)).size, 15)
})

test('东财信号按选项独立计分，未选择和非法选项不等于零分', () => {
  const signals = metrics.filter(m => m.unit === '信号')
  assert.deepEqual(signals.map(m => ranges(m).map((_, i) => points(m, i))),
    [[4, 2, 1, 0], [4, 2, 0], [5, 0], [3, 2, 0]])
  for (const m of signals) {
    for (const v of ['', '0', -1, 0.1, m.options.length]) assert.equal(points(m, v), null)
  }
})

test('B1 指标等于阈值时取本档，越过边界时进入下一档', () => {
  for (const m of metrics) {
    if (m.unit === '信号') continue
    assert.equal(ranges(m).length, m.tiers.length + 1)
    for (const [i, [edge, score]] of m.tiers.entries()) {
      assert.equal(points(m, edge), score, m.name)
      const lowerQuality = edge + (m.direction === 'atLeast' ? -0.001 : 0.001)
      assert.equal(points(m, lowerQuality), m.tiers[i + 1]?.[1] ?? 0, m.name)
    }
  }
})

test('B1 缺失与越界不按零分计，合法的负超额涨幅可得零分', () => {
  for (const m of metrics) {
    for (const missing of [undefined, null, '', NaN, Infinity]) assert.equal(points(m, missing), null)
    if (m.positive) assert.equal(points(m, 0), null)
    if (m.min !== undefined) assert.equal(points(m, m.min - 0.001), null)
    if (m.max !== undefined) assert.equal(points(m, m.max + 0.001), null)
  }
  assert.equal(points(metrics.find(m => m.name === '行业 5 日超额涨幅'), -1), 0)
})
