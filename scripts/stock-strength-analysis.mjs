import { text } from 'node:stream/consumers'
import { setTimeout as wait } from 'node:timers/promises'
import { directory, readJob, today } from '../server/jobs/stock-strength.js'
import { boardMetrics, publishAnalysis } from '../server/modules/stock-strength/analysis.mjs'

export async function waitForEvidence(dir, date, timeout = 600000) {
  const deadline = Date.now() + timeout
  for (;;) {
    const job = await readJob(dir, date)
    if (job?.status === 'CLOSED') return null
    if (job?.status === 'FAILED') throw Error(job.message)
    if (job?.status === 'READY' && job.evidence?.date === date) return job.evidence
    if (Date.now() >= deadline) throw Error('工作台收盘数据未就绪，请检查平台运行状态')
    await wait(3000)
  }
}

async function main() {
  const date = today()
  const submit = process.argv.includes('--submit')
  const evidence = await waitForEvidence(directory, date, submit ? 0 : 600000)
  if (today() !== date) throw Error('已跨交易日期，停止处理')
  if (!evidence) return console.log('CLOSED ' + date)
  if (!submit) return console.log(JSON.stringify({ ...evidence, boardMetrics: await boardMetrics(evidence) }))
  const input = JSON.parse((await text(process.stdin)).trim())
  if (today() !== date) throw Error('禁止跨日提交')
  console.log(JSON.stringify(await publishAnalysis(directory, date, evidence, input)))
}

if (import.meta.main) main().catch(error => {
  console.error(today() + ' ' + error.message)
  process.exitCode = 1
})
