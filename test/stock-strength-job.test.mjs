import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStockStrengthScheduler, readJob } from '../server/jobs/stock-strength.js'
import { waitForEvidence } from '../scripts/stock-strength-analysis.mjs'
import { comparePools } from '../server/modules/stock-strength/analysis.mjs'

const date = '2026-12-23'
const atClose = Date.parse(date + 'T08:00:00Z')
async function setup(t, options) {
  const dir = await mkdtemp(join(tmpdir(), 'stock-job-'))
  const create = () => createStockStrengthScheduler({
    dir, now: () => atClose, logger: { log() {}, warn() {} }, ...options,
  })
  const job = create()
  t.after(async () => {
    await job.stop()
    await rm(dir, { recursive: true, force: true })
  })
  return { dir, job, create }
}

test('Shanghai 16:00, no overlapping ticks, catch-up and restart are idempotent', async t => {
  let time = atClose - 1, calls = 0
  const { dir, job, create } = await setup(t, {
    now: () => time, run: async () => { calls++; return 'READY' }, prepare: async date => ({ date }),
  })
  await job.tick()
  assert.equal(calls, 0)
  time++
  await Promise.all([job.tick(), job.tick()])
  assert.deepEqual(await waitForEvidence(dir, date, 0), { date })
  await job.tick()
  await create().tick()
  assert.equal(calls, 1)
  time += 3 * 86400000
  await job.tick()
  assert.equal(calls, 1)
  time += 2 * 86400000 + 3600000
  await job.tick()
  assert.equal(calls, 2)
  assert.equal(await readJob(dir, date), null)
})

test('CLOSED never prepares analysis and yesterday cannot supply today', async t => {
  const { dir, job } = await setup(t, { run: async () => 'CLOSED', prepare: () => assert.fail() })
  await job.tick()
  assert.equal(await waitForEvidence(dir, date, 0), null)
  await assert.rejects(waitForEvidence(dir, '2026-12-24', 0), /未就绪/)
})

test('retry once after 60s, persist failure, no false empty list or restart retry', async t => {
  const waits = []
  let attempts = 0
  const { dir, job, create } = await setup(t, {
    run: async () => { attempts++; throw Error('成分表过期') },
    sleep: async ms => waits.push(ms),
  })
  await job.tick()
  await create().tick()
  assert.deepEqual(waits, [60000])
  assert.equal(attempts, 2)
  assert.deepEqual((await job.status()).history.map(r => [r.attempt, r.message]), [[2, '成分表过期'], [1, '成分表过期']])
  await assert.rejects(waitForEvidence(dir, date, 0), /成分表过期/)
})

test('manual execution uses the same lock, preserves old summaries, and records retries across restarts', async t => {
  let time = atClose - 1000, attempts = 0
  const { dir, job, create } = await setup(t, {
    now: () => time, sleep: async ms => { time += ms },
    run: async () => { time += 2000; if (++attempts === 1) throw Error('行情不全'); return 'READY' },
    prepare: async date => ({ date, boardCount: 9, stockCount: 101, snapshot: 'internal' }),
  })
  await writeFile(join(dir, 'job.json'), JSON.stringify({ date, status: 'READY', attempt: 1,
    updatedAt: new Date(atClose).toISOString(), evidence: { date, boardCount: 8, stockCount: 100 } }))
  assert.throws(() => job.rerun(), { statusCode: 409 })
  time = atClose + 5000
  await job.tick()
  assert.equal(attempts, 0)
  assert.equal(job.rerun().accepted, true)
  assert.throws(() => job.rerun(), { statusCode: 409 })
  await job.tick()
  const state = await create().status()
  assert.equal(state.canRun, true)
  assert.equal(state.running, false)
  assert.deepEqual(state.history.map(h => [h.status, h.trigger, h.attempt]), [
    ['READY', 'manual', 2], ['FAILED', 'manual', 1], ['READY', 'scheduled', 1],
  ])
  const [last, failed, old] = state.history
  assert.equal(last.boards, 9)
  assert.equal(last.stocks, 101)
  assert.equal(Date.parse(last.finishedAt) - Date.parse(last.startedAt), 2000)
  assert.equal(failed.message, '行情不全')
  assert.equal(old.startedAt, null)
  assert.equal(old.stocks, 100)
  assert.doesNotMatch(JSON.stringify(state), /internal/)
  assert.equal((await waitForEvidence(dir, date, 0)).stockCount, 101)
})

test('invalid snapshot retries the full screen and recovers', async t => {
  let runs = 0
  const { dir, job } = await setup(t, {
    run: async () => { runs++; return 'READY' }, sleep: async () => {},
    prepare: async date => { if (runs === 1) throw Error('简报缺失'); return { date } },
  })
  await job.tick()
  assert.equal(runs, 2)
  assert.deepEqual(await waitForEvidence(dir, date, 0), { date })
})

test('stop interrupts a worker, a restarted job recovers an interrupted attempt', async t => {
  let started
  const ready = new Promise(resolve => { started = resolve })
  const { dir, job, create } = await setup(t, {
    run: async (_, signal) => {
      started()
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
      return 'CLOSED'
    },
  })
  job.tick()
  await ready
  await job.stop()
  assert.equal((await readJob(dir, date)).status, 'RUNNING')
  await writeFile(join(dir, 'job.json'), JSON.stringify({ date, status: 'RUNNING', attempt: 2 }))
  const retry = create()
  const running = retry.tick()
  await retry.stop()
  await running
  assert.equal((await readJob(dir, date)).attempt, 2)
})

test('same-pair and prior-cohort metrics differ; duplicate concepts and missing returns are explicit', () => {
  const boards = ['a','b','c'].map((code, i) => ({ code, name: code, category: i ? '概念' : '行业' }))
  const row = (code, hits, r1 = 1) => ({ code, name: code, r1,
    hits: [...hits].map((board, i) => ({ board, days: i ? 20 : 5, rank: 1 })) })
  const prev = { date: '2026-12-22', version: 2, boards, stocks: [row('1','ab'),row('2','ab'),row('3','ab')] }
  const current = { date, version: 2, boards, delta: { since: prev.date },
    stocks: [row('1','abc',-1),row('2','a'),row('4','ab')] }
  const result = comparePools(current, prev)
  assert.equal(result.current.overlap.count, 2)
  assert.equal(result.current.overlap.multipleConcepts, 1)
  assert.deepEqual(result.pairs[0].retained, { count: 1, up: 0, priorUp: 1, missing: 2 })
  assert.deepEqual(result.pairs[0].trackedInTotal, { count: 2, up: 1, priorUp: 2, missing: 1 })
  assert.equal(result.overlap.added, 1)
  assert.equal(result.overlap.removed, 2)
  assert.match(comparePools({ ...current, delta: { baseline: true } }).overlap.note, /基线/)
  const gap = comparePools(current, { ...prev, boards: [{ code: 'a' }, ...boards.slice(1)] })
  assert.match(gap.overlap.note, /不完整/)
  assert.equal(gap.pairs[0].retained, null)
})
