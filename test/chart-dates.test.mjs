import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

const source = fs.readFileSync(new URL('../src/composables/useChartDates.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText
const { chartDatePositions } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
const positions = (dates) => chartDatePositions(dates.map(date => ({ date })))
const DAY = 86400000

test('charts remove empty Saturday and Sunday slots between Friday and Monday', () => {
  const values = positions(['2026-12-03', '2026-12-04', '2026-12-07'])
  assert.deepEqual(values.map(v => (v - values[0]) / DAY), [0, 1, 2])
})

test('actual weekend records retain slots regardless of income amount', () => {
  const values = chartDatePositions([
    { date: '2026-12-04', daily_pnl: 1 },
    { date: '2026-12-05', daily_pnl: 0 },
    { date: '2026-12-07', daily_pnl: 2 },
  ])
  assert.deepEqual(values.map(v => (v - values[0]) / DAY), [0, 1, 2])
})

test('missing weekdays remain visible and actual Sunday records are retained', () => {
  const values = positions(['2026-12-04', '2026-12-06', '2026-12-09'])
  assert.deepEqual(values.map(v => (v - values[0]) / DAY), [0, 1, 4])
  assert.deepEqual(positions([]), [])
  assert.equal(positions(['2026-12-05']).length, 1)
})
