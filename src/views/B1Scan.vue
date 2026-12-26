<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { factors, evaluatePattern } from './b1-pattern'
import { scoreVolumePrice, type VolumePrice } from './b1-volume-price'
import B1Chart from './B1Chart.vue'

interface SavedRow {
  code: string
  name: string
  industry: string
  white: number
  yellow: number
  j: number
  cap: number
  start: string
  end: string
  low: number
  peak: number
  close: number
  latestClose?: number | null
  changePct?: number | null
  scores: (number | null)[]
  total: number | null
  entryDate?: string
  asOf?: string
  stop: number
  reason: string
  values: Record<string, number | null>
  pattern?: {
    volumePrice?: VolumePrice | null
    values: Record<string, number | null>
    start: string
    end: string
    launch: string | null
    pulse: string | null
    low: number
    peak: number
    stop: number
    risk: string[]
    missingOpen: boolean
    required: number
  } | null
}
function reviewRow(row: SavedRow, volumeScore: ReturnType<typeof scoreVolumePrice>[number]) {
  const values = row.pattern?.values ?? {}
  const result = evaluatePattern(values)
  const reason = !row.pattern ? '缺少入选日行情，等待复评' :
    result.total === null ? '缺开盘价，无法排查放量阴线' : ''
  return { ...row, originalTotal: row.total, originalValues: row.values, values, ...result, reason, volumeScore }
}
export type Candidate = ReturnType<typeof reviewRow>
interface Snapshot {
  date: string
  asOf: string
  backfilled?: boolean
  memberDate: string
  capitalDate: string
  total: number
  checked: number
  rows: Candidate[]
}
const props = defineProps<{ active?: string }>()
const emit = defineEmits<{ review: [row: Candidate] }>()
const history = shallowRef<Snapshot[]>([])
const selected = ref('')
const snapshot = computed(() => history.value.find(s => s.date === selected.value) ?? history.value[0])
const loading = ref(false)
const error = ref('')
const query = ref('')
const filter = ref('全部')
const page = ref(1)
const size = 12
const scored = computed(() => snapshot.value?.rows ?? [])
interface Column {
  label: string
  wrapAt?: number
  value: (row: Candidate) => string | number | null
  text?: boolean
}
const volumeScoreColumn: Column = { label: '量价分', value: row => row.volumeScore?.total ?? null }
const columns: Column[] = [
  { label: '股票', text: true, value: row => row.name },
  { label: '代码', text: true, value: row => row.code },
  { label: '一级行业', wrapAt: 2, text: true, value: row => row.industry },
  volumeScoreColumn,
  { label: '形态分', value: row => row.total },
  { label: 'B1 判定', text: true, value: row => row.status },
  { label: '距今涨幅', wrapAt: 2, value: row => row.changePct ?? null },
  { label: '入选价', value: row => row.close },
  { label: '最新收盘', wrapAt: 2, value: row => row.latestClose ?? null },
  ...factors.map((factor, i) => ({
    label: factor.name, wrapAt: 2, value: (row: Candidate) => row.scores[i],
  })),
  { label: 'J 值', value: row => row.j },
  { label: '市值（亿）', wrapAt: 2, value: row => row.cap },
]
const sortLabel = ref(volumeScoreColumn.label)
const ascending = ref(false)
const collator = new Intl.Collator('zh-CN')
function sortBy(column: Column) {
  ascending.value = sortLabel.value === column.label ? !ascending.value : !!column.text
  sortLabel.value = column.label
  page.value = 1
}
function selectDay(date: string) {
  selected.value = date === history.value[0]?.date ? '' : date
  page.value = 1
}
function show(row: Candidate) {
  emit('review', { ...row, entryDate: snapshot.value?.date, asOf: snapshot.value?.asOf })
}
function percent(value?: number | null) {
  return value == null ? '—' : (value > 0 ? '+' : '') + value.toFixed(2) + '%'
}
const complete = computed(() => scored.value.filter(x => x.total !== null).length)
const passed = computed(() => scored.value.filter(x => x.eligible).length)
const matches = computed(() => {
  const term = query.value.trim().toUpperCase()
  const column = columns.find(c => c.label === sortLabel.value)!
  const sign = ascending.value ? 1 : -1
  return scored.value.filter(row =>
    [row.code, row.name, row.industry].some(s => s.toUpperCase().includes(term)) &&
    (filter.value === '全部' || (filter.value === '通过' ? row.eligible : row.status === filter.value))
  ).sort((a, b) => {
    const x = column.value(a), y = column.value(b)
    if (x === null && y !== null) return 1
    if (y === null && x !== null) return -1
    const delta = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y))
    return sign * delta || (b.total ?? -1) - (a.total ?? -1) || a.code.localeCompare(b.code)
  })
})
const pages = computed(() => Math.max(1, Math.ceil(matches.value.length / size)))
const chart = shallowRef<{ stocks: Candidate[], initial: number, entryDate: string, asOf: string }>()
function openChart(row: Candidate) {
  const day = snapshot.value
  const initial = matches.value.findIndex(r => r.code === row.code)
  if (day && initial >= 0) chart.value = { stocks: matches.value, initial, entryDate: day.date, asOf: day.asOf }
}
async function load() {
  if (loading.value) return
  loading.value = true
  error.value = ''
  try {
    const res = await fetch('/api/b1/history', { cache: 'no-store' })
    const data = await res.json()
    if (!res.ok || !Array.isArray(data.days)) throw Error()
    history.value = data.days.map((day: Omit<Snapshot,'rows'> & { rows: SavedRow[] }) => {
      const scores = scoreVolumePrice(day.rows)
      return { ...day, rows: day.rows.map((row, i) => reviewRow(row, scores[i])) }
    })
    selectDay(snapshot.value?.date ?? '')
  } catch {
    error.value = history.value.length ? '刷新失败，仍显示上次读取的快照。' : '快照读取失败，请刷新重试。'
  } finally {
    loading.value = false
  }
}
onMounted(load)
</script>

<template>
  <section id="b1-scan" class="scan" aria-label="金叉 B1 选股">
    <div class="line">
      <h2>金叉 B1 · 收盘快照 <span>东财本地日线 · 保留最近 30 个交易日</span></h2>
      <button type="button" :disabled="loading" @click="load">{{ loading ? '正在读取…' : '刷新快照' }}</button>
    </div>
    <p>东财初筛　白线 &gt; 黄线 · J &lt; 20 · 总市值 &gt; 35 亿元。量价复评要求每项指标均得分，合计至少 75 分，且无排除项。</p>
    <div v-if="history.length" class="days" role="group" aria-label="选择收盘快照">
      <button v-for="day in history" :key="day.date" :title="day.date" :aria-pressed="snapshot?.date === day.date" @click="selectDay(day.date)">
        <time :datetime="day.date">{{ day.date.slice(5) }}</time> {{ day.rows.length }} 只
      </button>
    </div>
    <p v-else-if="!loading && !error">暂无快照，工作台将在交易日 16:00 后自动保存。</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="snapshot">
      {{ snapshot.backfilled ? '历史回算 · ' : '' }}入选日 {{ snapshot.date }}，距今涨幅按入选日收盘至 {{ snapshot.asOf }} 收盘计算。缺收盘价时显示「—」。
    </p>
    <p v-if="snapshot && (snapshot.date !== snapshot.capitalDate || snapshot.date !== snapshot.memberDate)" class="warning">
      日期不同　按 {{ snapshot.date }} 收盘价和 {{ snapshot.capitalDate }} 股本估算市值，行业成分表更新于 {{ snapshot.memberDate }}。
    </p>
    <template v-if="snapshot">
      <p><strong>量价分</strong> 看近 10 日放量实体阳线与下跌缩量，再按放量后的观察天数、顶部量能、均线偏离、首波高度和振幅扣分。用于观察随后 3～5 日的波动，高分也可能大跌。<strong>形态分</strong> 用于 B1 判定。</p>
      <div class="line filters">
        <div role="status">初筛 <b>{{ scored.length }}</b> 只　通过 <b>{{ passed }}</b> 只　不选 {{ complete - passed }} 只　待核 {{ scored.length - complete }} 只</div>
        <input v-model="query" type="search" aria-label="搜索入选股票" placeholder="代码、名称或行业" @input="page = 1" />
        <div>
          <button v-for="f in ['全部','通过','不选','待核']" :key="f" :aria-pressed="filter === f" @click="filter = f; page = 1">{{ f }}</button>
        </div>
      </div>
      <div class="scroll">
        <table aria-label="B1 入选股票">
          <thead><tr>
            <th v-for="column in columns" :key="column.label" scope="col"
              :aria-sort="sortLabel === column.label ? (ascending ? 'ascending' : 'descending') : undefined">
              <button type="button" class="sort" @click="sortBy(column)">
                <span v-if="column.wrapAt" class="heading">{{ column.label.slice(0, column.wrapAt) }}<wbr>{{ column.label.slice(column.wrapAt) }}</span>
                <template v-else>{{ column.label }}</template>
                <span aria-hidden="true">{{ sortLabel === column.label ? (ascending ? '↑' : '↓') : '↕' }}</span>
              </button>
            </th>
            <th scope="col">操作</th>
          </tr></thead>
          <tbody>
            <tr v-for="row in matches.slice((page-1)*size,page*size)" :key="row.code" :class="{ active: active === row.code }">
              <th scope="row">
                <button class="name" aria-haspopup="dialog" title="查看日 K 线" @click="openChart(row)">{{ row.name }}</button>
              </th>
              <td>{{ row.code }}</td><td>{{ row.industry }}</td>
              <td><b v-if="row.volumeScore" :title="'扣分前 ' + row.volumeScore.base.toFixed(1) + ' 分，查看明细了解扣分依据'">{{ row.volumeScore.total.toFixed(1) }}</b><span v-else title="有效样本不足或量价指标缺失">—</span></td>
              <td class="shape"><template v-if="row.total !== null">{{ row.total }}</template><span v-else :title="row.reason">待核</span></td>
              <td :title="row.reason || row.failed.join('、')">{{ row.status }}</td>
              <td class="change">{{ percent(row.changePct) }}</td>
              <td>{{ row.close.toFixed(2) }}</td><td>{{ row.latestClose?.toFixed(2) ?? '—' }}</td>
              <td v-for="(score,i) in row.scores" :key="i">{{ score ?? '—' }}</td>
              <td>{{ row.j.toFixed(2) }}</td><td>{{ row.cap.toFixed(2) }}</td>
              <td><button class="view" aria-haspopup="dialog" @click="show(row)">查看明细</button></td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!matches.length">当前筛选范围没有匹配的入选股票。</p>
      <div class="line">
        <p>按入选日及之前的未复权日线复评。形态分衡量符合程度，未验证收益。<br>原快照分数保留在明细中。临时调整不改变排名。</p>
        <div>共 {{ matches.length }} 只　<button :disabled="page === 1" @click="page--">上一页</button>{{ page }} / {{ pages }}<button :disabled="page >= pages" @click="page++">下一页</button></div>
      </div>
    </template>
    <B1Chart v-if="chart" v-bind="chart" @close="chart = undefined" />
  </section>
</template>

<style scoped>
.scan { container-type: inline-size; padding: 14px 16px; background: var(--card); border: 1px solid var(--line); border-radius: var(--radius-md); margin-bottom: 20px; scroll-margin-top: 88px; }
.warning, [role="alert"] { color: var(--ink); border-left: 3px solid var(--green-deep); padding-left: 9px; }
.line { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.filters { margin: 12px 0 8px; gap: 16px; }
.filters [role="status"] { margin-right: auto; }
.days { display: grid; grid-template-columns: repeat(10, 1fr); gap: 4px; margin: 10px 0 8px; }
.days button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 5px clamp(4px, .65cqi, 12px);
  background: var(--card-soft);
  color: var(--ink-soft);
  font-weight: 400;
  white-space: nowrap;
}
.days time { font-weight: 650; color: var(--green-deep); }
.days [aria-pressed="true"] time { color: inherit; }
@container (min-width: 1560px) { .days { grid-template-columns: repeat(15, 1fr); } }
@container (max-width: 939px) { .days { grid-template-columns: repeat(auto-fit, minmax(94px, 1fr)); } }
.change { font-weight: 700; }
h2 { font-size: 18px; margin: 0; }
p, span { font-size: 13px; color: var(--ink-soft); line-height: 1.65; margin: 5px 0; font-weight: 400; }
h2 span { margin-left: 12px; }
button, input { font: inherit; font-size: 13px; color: var(--green-deep); background: transparent; border: 0; border-radius: 5px; padding: 6px 9px; cursor: pointer; }
button { font-weight: 600; }
button:disabled { color: var(--ink-soft); cursor: default; }
button:hover:not(:disabled, [aria-pressed="true"]), .active { background: var(--green-soft); }
button[aria-pressed="true"] { color: var(--card); background: var(--green-deep); }
input::placeholder { color: var(--ink-soft); }
input { border: 1px solid var(--ink-soft); color: var(--ink); cursor: text; width: 175px; }
.scroll { overflow-x: auto; }
table { width: 100%; font-size: 13px; border-collapse: collapse; }
th, td { padding: 4px; white-space: nowrap; text-align: right; border-bottom: 1px solid var(--line); }
tr > :nth-child(-n+3) { text-align: left; }
tbody tr:hover { background: var(--green-wash); }
.sort, .name, .view { padding: 6px 0; }
.name { color: var(--green); font-weight: 700; }
.sort { width: 100%; text-align: inherit; }
.sort .heading { font: inherit; color: inherit; margin: 0; }
.sort [aria-hidden] { margin-left: 3px; }
@container (min-width: 1280px) {
  table, .sort, .name, .view { font-size: 14px; }
  td, th { padding-inline: 6px; }
}
@container (max-width: 1180px) {
  td, th { padding-inline: 3px; }
  .heading {
    display: inline-block;
    word-break: keep-all;
    width: min-content;
    white-space: normal;
    vertical-align: middle;
    line-height: 1.4;
  }
}
th[aria-sort] { color: var(--card); background: var(--green-deep); }
th[aria-sort] :is(.sort, span) { color: inherit; background: transparent; }
.sort:hover, .name:hover, .view:hover { text-decoration: underline; text-underline-offset: 3px; }
button:focus-visible { outline: 2px solid currentColor; outline-offset: -1px; }
thead { color: var(--green-deep); background: var(--green-soft); }
b { color: var(--green-deep); font-size: 15px; }
</style>
