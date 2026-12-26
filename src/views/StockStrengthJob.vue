<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { apiRequest } from '@/api/client'

const emit = defineEmits<{ completed: [] }>()
const labels = { READY: '成功', FAILED: '失败', CLOSED: '休市跳过', RUNNING: '执行中', INTERRUPTED: '已中断' }
type Entry = {
  date: string; trigger: 'scheduled' | 'manual'; attempt: number; status: keyof typeof labels
  startedAt?: string; finishedAt?: string; message?: string; boards?: number; stocks?: number
}
type Job = {
  date: string; running: boolean; retrying?: boolean; canRun: boolean; error?: string; history: Entry[]
}
const job = ref<Job>()
const open = ref(false)
const pending = ref(false)
const error = ref('')
const latest = computed(() => job.value?.history[0])
const status = computed(() => {
  if (job.value?.retrying) return '等待重试'
  if (job.value?.running || pending.value) return '执行中'
  return latest.value ? labels[latest.value.status] : '暂无记录'
})
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})
function time(value?: string) { return value ? clock.format(new Date(value)) : '—' }
function duration(row: Entry) {
  if (!row.startedAt || !row.finishedAt) return '—'
  const seconds = (Date.parse(row.finishedAt) - Date.parse(row.startedAt)) / 1000
  return seconds < 1 ? '< 1 秒' : Math.round(seconds) + ' 秒'
}
function result(row: Entry) {
  if (row.message) return row.message
  if (row.status === 'READY') return row.boards + ' 个板块 · ' + row.stocks + ' 只股票'
  if (row.status === 'CLOSED') return '非交易日，未生成榜单'
  return '—'
}

const endpoint = '/api/stock-strength/job'
let timer: number | undefined
let request: AbortController | undefined
let stopped = false
let awaitingResult = false

async function refresh() {
  window.clearTimeout(timer)
  request?.abort()
  request = new AbortController()
  const { signal } = request
  try {
    const data = await apiRequest<Job>(endpoint, { signal })
    if (signal.aborted) return
    const changed = job.value && latest.value?.finishedAt !== data.history[0]?.finishedAt
    job.value = data
    error.value = ''
    if (data.running) awaitingResult = true
    else {
      if ((awaitingResult || changed) && !data.error && latest.value?.status === 'READY') emit('completed')
      awaitingResult = false
    }
  } catch (e) {
    if (!signal.aborted) error.value = e instanceof Error ? e.message : '运行记录获取失败'
  } finally {
    if (!signal.aborted && !stopped) {
      timer = window.setTimeout(refresh, job.value?.running ? 2000 : open.value ? 15000 : 60000)
    }
  }
}

async function rerun() {
  if (pending.value || !job.value?.canRun) return
  pending.value = true
  window.clearTimeout(timer)
  request?.abort()
  let failure = ''
  try {
    await apiRequest(endpoint + '/run', { method: 'POST', body: '{}' })
    awaitingResult = true
  } catch (e) {
    failure = e instanceof Error ? e.message : '任务启动失败'
  } finally {
    if (!stopped) {
      await refresh()
      pending.value = false
      if (failure) error.value = failure
    }
  }
}
onMounted(refresh)
onUnmounted(() => {
  stopped = true
  window.clearTimeout(timer)
  request?.abort()
})
</script>

<template>
  <section class="job" aria-label="收盘自动任务">
    <div class="bar">
      <strong>收盘自动任务</strong>
      <span class="muted">工作日 16:00 · 北京时间</span>
      <span v-if="latest && !job?.running" class="stamp">最近执行 {{ latest.date }} {{ time(latest.finishedAt) }}</span>
      <b :class="{ bad: error || job?.error || latest?.status === 'FAILED' && !job?.running }" role="status">
        {{ error || job?.error ? '状态异常' : status }}
      </b>
      <button class="toggle" :aria-expanded="open" aria-controls="strength-job-history"
        @click="open = !open; if (open) refresh()">{{ open ? '收起记录' : '运行记录' }} <span aria-hidden="true">{{ open ? '▴' : '▾' }}</span></button>
    </div>
    <p v-if="error || job?.error" class="bad warning" role="alert">{{ error || job?.error }}</p>
    <div v-show="open" id="strength-job-history">
      <div class="actions">
        <div>
          <strong>最近 60 次执行</strong>
          <p class="muted">仅执行今日行情校验和筛选。已有合格快照将复用，保留简报，不触发 Codex 复盘。</p>
          <p v-if="!job?.canRun && !job?.running && !job?.error" class="muted">工作日 16:00 后可手动执行。</p>
        </div>
        <button :disabled="pending" @click="refresh">刷新记录</button>
        <button class="primary" :disabled="!job?.canRun || pending"
          @click="rerun">{{ job?.running || pending ? status : '重新执行今日任务' }}</button>
      </div>
      <div v-if="latest" class="scroll" tabindex="0" aria-label="收盘任务执行明细">
        <table>
          <thead><tr>
            <th>日期</th><th>触发方式</th><th>开始时间</th><th>结束时间</th><th>耗时</th><th>状态</th><th>执行结果 / 失败原因</th>
          </tr></thead>
          <tbody>
            <tr v-for="(row, index) in job?.history" :key="index">
              <td>{{ row.date }}</td>
              <td>{{ row.trigger === 'manual' ? '手动' : '定时' }}{{ row.attempt > 1 ? ' · 重试' : '' }}</td>
              <td>{{ time(row.startedAt) }}</td><td>{{ time(row.finishedAt) }}</td><td>{{ duration(row) }}</td>
              <td><b :class="{ bad: ['FAILED', 'INTERRUPTED'].includes(row.status) }">{{ labels[row.status] }}</b></td>
              <td>{{ result(row) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="muted warning">暂无执行记录</p>
    </div>
  </section>
</template>

<style scoped>
.job { margin-top: 16px; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--card); font-size: 13px; line-height: 1.6; }
.bar, .actions { display: flex; gap: 8px 16px; align-items: center; flex-wrap: wrap; padding: 10px 18px; }
.bar strong { font-size: 14px; }
.bar .muted { margin-right: auto; }
.muted, th { color: var(--ink-soft); }
b, .toggle { color: var(--green); }
.bad { color: color-mix(in srgb, var(--loss) 76%, var(--ink)); }
p { margin: 0; }
.warning { padding: 0 18px 12px; overflow-wrap: anywhere; }
.actions { border-top: 1px solid var(--line); padding-block: 14px; }
.actions > div { flex: 1 1 420px; }
button { font: inherit; background: var(--field-bg); color: var(--ink); border: 1px solid var(--boundary); border-radius: 9px; padding: 5px 12px; cursor: pointer; }
button:hover { background: var(--green-wash); }
.toggle { background: transparent; border-color: transparent; font-weight: 600; }
.primary { color: var(--on-accent); background: var(--accent-solid); border-color: transparent; }
.primary:hover { background: var(--accent-solid-hover); }
button:disabled { cursor: not-allowed; opacity: .65; }
:focus-visible { outline: 2px solid var(--green); outline-offset: 1px; }
.scroll { overflow: auto; max-height: 330px; border-top: 1px solid var(--line); }
table { width: 100%; border-collapse: collapse; text-align: left; font-size: 13px; }
th, td { padding: 9px 16px; white-space: nowrap; }
th { position: sticky; top: 0; background: var(--card); }
td { border-top: 1px solid var(--line); }
td:last-child { white-space: normal; overflow-wrap: anywhere; min-width: 190px; }
</style>
