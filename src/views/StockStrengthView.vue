<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { apiRequest } from '@/api/client'
import StockStrengthJob from './StockStrengthJob.vue'

type Quote = { name: string; code: string; r1: number; r5: number | null; r20: number | null }
type Category = '行业' | '概念' | '未分类'
type Streak = { days: number; since: string; partial: boolean }
type Board = Quote & {
  streak5?: Streak | null; streak20?: Streak | null
  category?: '行业' | '概念'
  rank5?: number; rank20?: number; cashRatio: number
  up: number; trading: number; size: number; strong: number
}
type Stock = Quote & {
  price: number; high20?: number | null; high20Date?: string | null; drawdown20?: number | null
  hits: { board: string; name: string; days: 5 | 20; rank: number }[]
}
type Hot = { rank: number; name: string; code: string; tags: string[] }
type Change = { added: string[]; removed: string[] }
type Continuity = { boards: string[]; analysis: string }
type Review = {
  date: string; note?: string; judgment?: string; conclusion?: string
  items: { point: string; status: string; evidence: string; revision?: string }[]
}
type Snapshot = {
  minBoardMembers?: number
  focusCodes?: string[] | null
  currentCategories?: boolean
  closingBrief?: {
    date: string; headline: string; sections: { label: string; text: string }[]
    review?: Review; watch?: string[]; continuity?: Continuity
  }
  hot?: { asOf: string; list: Hot[] }
  date: string; source: string; checked: number; boards: Board[]; stocks: Stock[]
  delta: { baseline: true } | { since: string; boards: Change; stocks: Change }
}

const route = useRoute()
const router = useRouter()
const report = shallowRef<Snapshot>()
const focusOnly = ref(false)
const focusCodes = computed(() => new Set(report.value?.focusCodes))
const brief = computed(() => report.value?.closingBrief)
const review = computed(() => brief.value?.review)
const continuity = computed(() => brief.value?.continuity)
const comparisonColumns = [
  { key: 'name', label: '板块' },
  { key: 'priorFour', label: '此前 4 日' },
  { key: 'r1', label: '当日涨幅' },
  { key: 'r5', label: '5 日涨幅' },
  { key: 'r20', label: '20 日涨幅' },
  { key: 'breadth', label: '上涨占比' },
  { key: 'cashRatio', label: '成交额倍数' },
] as const
const streakColumns = [
  { key: 'days5', field: 'streak5', label: '5 日榜' },
  { key: 'days20', field: 'streak20', label: '20 日榜' },
] as const
type ComparisonKey = typeof comparisonColumns[number]['key'] | typeof streakColumns[number]['key']
function streakText(streak?: Streak | null) {
  return streak ? (streak.partial ? '≥' : '') + streak.days + ' 天' : streak === null ? '—' : '待核'
}
function streakTitle(label: string, streak?: Streak | null) {
  if (!streak) return label + (streak === null ? '当日未入选' : '连续入选记录待核')
  return label + '自 ' + streak.since + ' 起连续入选' + (streak.partial ? '，更早记录不完整' : '')
}
const comparisonSort = ref<Sort<ComparisonKey>>({ key: 'r5', direction: 'descending' })
// Snapshot boards are unique by code across both windows, including in legacy briefs.
const comparison = computed(() => sorted((report.value?.boards ?? []).map(b => ({
  ...b,
  days5: b.streak5?.days, days20: b.streak20?.days,
  priorFour: b.r5 === null || b.r1 <= -100 ? null : Math.round((b.r5 - b.r1) * 10000 / (100 + b.r1)) / 100,
  breadth: b.trading ? b.up / b.trading : null,
})), comparisonSort.value))
const dates = ref<string[]>([])
const selected = ref('')
const loading = ref(false)
const error = ref('')
const board = ref('')
const category = ref<Category | '总榜'>('总榜')
const search = ref('')
const stockPeriod = ref<0 | 5 | 20>(0)
const overlapOnly = computed(() => route.query.overlap === '1')
const stockSection = ref<HTMLElement>()
const expanded = ref(false)
const hot = computed(() => report.value?.hot?.list ?? [])
const hotRanks = computed(() => new Map(hot.value.map(s => [s.code, s.rank])))
const hotTime = computed(() => report.value?.hot && new Date(report.value.hot.asOf).toLocaleTimeString('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit',
}))
const tags = computed(() => {
  const counts = new Map<string, number>()
  for (const s of hot.value) for (const t of s.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 5)
})
const status = ref('全部')
const periods = [
  { days: 5, rank: 'rank5', rate: 'r5' },
  { days: 20, rank: 'rank20', rate: 'r20' },
] as const
const boardColumns = [
  { key: 'name', label: '板块名称' },
  { key: 'category', label: '类型' },
  { key: 'listing', label: '入榜' },
  { key: 'r5', label: '5 日涨幅' },
  { key: 'r20', label: '20 日涨幅' },
  { key: 'size', label: '成分股' },
  { key: 'strong', label: '入选个股' },
] as const
const stockColumns = [
  { key: 'name', label: '股票' },
  { key: 'code', label: '代码' },
  { key: 'state', label: '状态' },
  { key: 'bestRank', label: '板块内排名' },
  { key: 'price', label: '收盘价（元）' },
  { key: 'r1', label: '当日涨幅' },
  { key: 'r5', label: '5 日涨幅' },
  { key: 'r20', label: '20 日涨幅' },
  { key: 'drawdown20', label: '20 日高点回撤' },
  { key: 'hotRank', label: '人气排名' },
] as const
const stockHeaders = computed(() => stockColumns.filter(c => c.key !== 'hotRank' || report.value?.hot))
type BoardKey = typeof boardColumns[number]['key']
type StockKey = typeof stockColumns[number]['key']
type Sort<K extends string> = { key: K; direction: 'ascending' | 'descending' }
const boardSort = ref<Sort<BoardKey>>({ key: 'r5', direction: 'descending' })
const manualSort = ref<Sort<StockKey>>()
const stockSort = computed<Sort<StockKey>>(() => {
  if (manualSort.value) return manualSort.value
  if (board.value && stockPeriod.value) return { key: 'bestRank', direction: 'ascending' }
  return { key: stockPeriod.value === 20 ? 'r20' : 'r5', direction: 'descending' }
})
function nextSort<K extends string>(current: Sort<K>, key: K): Sort<K> {
  const ascending = current.key === key ? current.direction === 'descending'
    : ['name', 'code', 'bestRank', 'hotRank'].includes(key)
  return { key, direction: ascending ? 'ascending' : 'descending' }
}
const collator = new Intl.Collator('zh-CN', { numeric: true })
function sorted<K extends string, T extends { code: string } & Record<K, number | string | null | undefined>>(
  rows: T[], { key, direction }: Sort<K>,
) {
  return [...rows].sort((a, b) => {
    const left = a[key], right = b[key]
    if (left == null || right == null) {
      return Number(left == null) - Number(right == null) || a.code.localeCompare(b.code)
    }
    const diff = typeof left === 'number' && typeof right === 'number'
      ? left - right : collator.compare(String(left), String(right))
    return (direction === 'ascending' ? diff : -diff) || a.code.localeCompare(b.code)
  })
}
const change = computed(() => {
  const delta = report.value?.delta
  return delta && 'since' in delta ? delta : null
})
const allBoards = computed(() => (report.value?.boards ?? []).map(b => ({
  ...b, category: b.category ?? '未分类', listing: b.rank5 && b.rank20 ? 3 : b.rank5 ? 2 : 1,
})))
const categories = computed(() => (['总榜', '行业', '概念', '未分类'] as const).map(label => ({
  label, count: allBoards.value.filter(b => label === '总榜' || b.category === label).length,
})).filter(t => t.label !== '未分类' || t.count))
const boards = computed(() => sorted(allBoards.value.filter(b =>
  category.value === '总榜' || b.category === category.value), boardSort.value))
const boardCodes = computed(() => new Set(boards.value.map(b => b.code)))
const boardTypes = computed(() => new Map(allBoards.value.map(b => [b.code, b.category])))
const newBoardCount = computed(() => change.value?.boards.added.filter(code => boardCodes.value.has(code)).length)
const overlap = computed(() => boards.value.filter(b => b.rank5 && b.rank20))
const maxima = computed(() => periods.map(p => Math.max(1, ...allBoards.value.map(b => Math.abs(b[p.rate] ?? 0)))))
const stocks = computed(() => (report.value?.stocks ?? []).filter(s => s.hits.some(h => boardCodes.value.has(h.board))).map(s => ({
  ...s,
  state: !change.value ? '基线' : change.value.stocks.added.includes(s.code) ? '新增' : '持续',
})))
const candidates = computed(() => {
  return stocks.value.filter(s => matches(s.name + s.code)).map(s => {
    // Check both types before narrowing the displayed rankings to one board or category.
    const periodHits = s.hits.filter(h => !stockPeriod.value || h.days === stockPeriod.value)
    const types = new Set(periodHits.map(h => boardTypes.value.get(h.board)))
    const both = types.has('行业') && types.has('概念')
    const hits = periodHits.filter(h => boardCodes.value.has(h.board) && (!board.value || h.board === board.value))
    return { ...s, drawdown20: s.drawdown20 ?? null, hits, both, bestRank: Math.min(...hits.map(h => h.rank)), hotRank: hotRanks.value.get(s.code) }
  }).filter(s => s.hits.length)
})
const sharedStocks = computed(() => candidates.value.filter(s => s.both && (!focusOnly.value || focusCodes.value.has(s.code))))
const focusedStocks = computed(() => candidates.value.filter(s => focusCodes.value.has(s.code) && (!overlapOnly.value || s.both)))
const filtered = computed(() => focusOnly.value ? focusedStocks.value : overlapOnly.value ? sharedStocks.value : candidates.value)
const tabs = computed(() => {
  const all = { label: '全部', count: filtered.value.length }
  if (!change.value) return [all]
  return [all, ...['新增', '持续'].map(label => ({
    label, count: filtered.value.filter(s => s.state === label).length,
  })), { label: '移出', count: removed.value.length }]
})
const visible = computed(() => sorted(
  filtered.value.filter(s => status.value === '全部' || status.value === s.state), stockSort.value,
))
const removed = computed(() => change.value?.stocks.removed.filter(matches) ?? [])
const hasFilters = computed(() => !!(focusOnly.value || overlapOnly.value || category.value !== '总榜' || board.value || search.value || stockPeriod.value || manualSort.value || status.value !== '全部'))

function matches(value: string) {
  return value.toLowerCase().includes(search.value.trim().toLowerCase())
}
function pct(value: number | null) {
  if (value === null) return '—'
  return (value > 0 ? '+' : '') + value.toFixed(2) + '%'
}
function setOverlap(enabled: boolean) {
  if (enabled === overlapOnly.value) return
  return router.replace({ query: { ...route.query, overlap: enabled ? '1' : undefined } })
}
function resetControls() {
  focusOnly.value = false
  category.value = '总榜'
  manualSort.value = undefined
  board.value = search.value = ''
  stockPeriod.value = 0
  status.value = '全部'
}
function reset() {
  setOverlap(false)
  resetControls()
}
async function showBoardStocks(code: string) {
  resetControls()
  board.value = code
  await setOverlap(false)
  await nextTick()
  stockSection.value?.scrollIntoView({ block: 'start', behavior: 'instant' })
}
function selectCategory(label: typeof category.value) {
  if (category.value === label) return
  category.value = label
  board.value = ''
  if (status.value === '移出') status.value = '全部'
}
function selectBoard(code: string) {
  if (status.value === '移出') status.value = '全部'
  board.value = board.value === code ? '' : code
}
function setStatus(label: string) {
  if (label === '移出') { category.value = '总榜'; board.value = ''; stockPeriod.value = 0; focusOnly.value = false; setOverlap(false) }
  status.value = label
}
function selectDate(event: Event) {
  const date = (event.target as HTMLSelectElement).value
  void router.push({ name: 'investment-stock-strength', query: date === dates.value[0] ? {} : { date } })
}

let controller: AbortController | undefined
async function load() {
  controller?.abort()
  controller = new AbortController()
  const { signal } = controller
  loading.value = true
  error.value = ''
  report.value = undefined
  expanded.value = false
  resetControls()
  try {
    const result = await apiRequest<{ dates: string[] }>('/api/stock-strength/dates', { signal })
    if (signal.aborted) return
    dates.value = result.dates
    const requested = route.query.date
    selected.value = requested === undefined ? result.dates[0] ?? '' : String(requested ?? '')
    if (requested !== undefined && !dates.value.includes(selected.value)) {
      throw new Error('所选日期没有筛选快照，请选择其他日期。')
    }
    if (!selected.value) return
    const snapshot = await apiRequest<Snapshot>('/api/stock-strength/' + selected.value, { signal })
    if (!signal.aborted) report.value = snapshot
  } catch (e) {
    if (!signal.aborted) error.value = e instanceof Error ? e.message : '筛选快照读取失败'
  } finally {
    if (!signal.aborted) loading.value = false
  }
}
watch(() => route.query.date, load, { immediate: true })
watch(stockSection, section => {
  if (overlapOnly.value) section?.scrollIntoView({ block: 'start', behavior: 'instant' })
}, { flush: 'post' })
onUnmounted(() => controller?.abort())
</script>

<template>
  <section class="strength" :aria-busy="loading">
    <header class="line heading">
      <div>
        <h1>主线板块与强势股</h1>
        <p v-if="report">{{ report.date }} 收盘 · {{ report.source }} · {{ report.hot ? '行业与概念板块' : '历史规则快照' }}</p>
      </div>
      <div class="line">
        <label v-if="dates.length" for="strength-date">数据日期</label>
        <select v-if="dates.length" id="strength-date" :value="selected" @change="selectDate">
          <option v-if="!dates.includes(selected)" :value="selected" disabled>未收录</option>
          <option v-for="(date, index) in dates" :key="date" :value="date">{{ date }}{{ index === 0 ? '（最新）' : '' }}</option>
        </select>
        <button class="refresh" :disabled="loading" @click="load">刷新快照</button>
      </div>
    </header>
    <StockStrengthJob @completed="load" />
    <p v-if="loading" class="notice" role="status">正在读取筛选快照…</p>
    <p v-else-if="error" class="notice" role="alert">{{ error }}</p>
    <p v-else-if="!report" class="notice">暂无筛选快照。收盘筛选成功后，点击「刷新快照」查看。</p>
    <template v-else>
      <article v-if="brief" :key="brief.date" class="sheet brief" aria-labelledby="strength-brief">
        <header class="line">
          <h2 id="strength-brief">收盘简报</h2>
          <time :datetime="report.date">{{ report.date }}</time>
        </header>
        <div class="brief-layout" :class="{ historical: !review && !brief.watch }">
          <div>
            <p class="lead">{{ brief.headline }}</p>
            <p>{{ brief.sections[0].text }}</p>
          </div>
          <div v-if="review || brief.watch" class="brief-followup">
            <section v-if="review" class="review">
              <h3 class="line">上个交易日复盘
                <RouterLink v-if="dates.includes(review.date)" :to="{ name: 'investment-stock-strength', query: { date: review.date } }">
                  {{ review.date }} 原文
                </RouterLink>
                <time v-else :datetime="review.date">{{ review.date }}</time>
              </h3>
              <p>{{ review.note ?? review.conclusion }}</p>
              <p v-for="item in review.items" :key="item.point" class="review-result">
                <strong>{{ item.status }}</strong> {{ item.evidence }} {{ item.revision }}
              </p>
            </section>
            <section v-if="brief.watch" class="next-checks">
              <h3>下个交易日验证</h3>
              <p>{{ brief.watch.at(-1) }}</p>
            </section>
          </div>
        </div>
        <section v-if="comparison.length" class="continuity">
          <div class="line">
            <h3>主线持续性 <span>全部 {{ comparison.length }} 个板块</span></h3>
            <span>点击表头排序 · 点击板块查看强势股</span>
          </div>
          <p v-if="continuity" class="interpretation">{{ continuity.analysis }}</p>
          <div class="scroll">
            <table aria-label="主线持续性对照">
              <thead><tr>
                <th v-for="c in comparisonColumns" :key="c.key" scope="col"
                  :aria-sort="comparisonSort.key === c.key ? comparisonSort.direction : undefined">
                  <button class="sort" type="button" @click="comparisonSort = nextSort(comparisonSort, c.key)">
                    {{ c.label }}<span aria-hidden="true"></span>
                  </button>
                </th>
                <th scope="col" class="streaks"
                  :aria-sort="streakColumns.some(c => c.key === comparisonSort.key) ? comparisonSort.direction : undefined">
                  连续入选
                  <div class="streak-pair">
                    <button v-for="c in streakColumns" :key="c.key" class="sort" type="button"
                      :aria-label="c.label + '连续入选天数'" :aria-pressed="comparisonSort.key === c.key"
                      @click="comparisonSort = nextSort(comparisonSort, c.key)">
                      {{ c.label }}<span aria-hidden="true"></span>
                    </button>
                  </div>
                </th>
              </tr></thead>
              <tbody>
                <tr v-for="b in comparison" :key="b.code">
                  <th scope="row"><button class="pick" :aria-label="'查看' + b.name + '强势股'" @click="showBoardStocks(b.code)">{{ b.name }}</button></th>
                  <td>{{ pct(b.priorFour) }}</td>
                  <td>{{ pct(b.r1) }}</td>
                  <td>{{ pct(b.r5) }}</td>
                  <td>{{ pct(b.r20) }}</td>
                  <td>
                    <template v-if="b.breadth !== null">
                      <span class="counts">{{ b.up }} / {{ b.trading }}</span>{{ (b.breadth * 100).toFixed(1) }}%
                    </template>
                    <template v-else>—</template>
                  </td>
                  <td>{{ Number.isFinite(b.cashRatio) ? b.cashRatio.toFixed(2) + ' 倍' : '—' }}</td>
                  <td class="streaks">
                    <div class="streak-pair">
                      <span v-for="c in streakColumns" :key="c.key" :title="streakTitle(c.label, b[c.field])"
                        :aria-label="c.label + ' ' + streakText(b[c.field])">{{ streakText(b[c.field]) }}</span>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="basis">连续入选按历次实际榜单分开计数，含所选交易日。— 表示当日未入该榜，≥ 表示更早记录不完整。</p>
          <p class="basis">此前 4 日为近 5 日剔除今天后的累计涨幅估算。上涨占比按有交易的成分股计算，成交额与此前 5 日均值比较。</p>
        </section>
      </article>
      <p v-else-if="report.date === dates[0] && report.date < '2026-12-22'" class="sheet pending">
        收盘简报将从 2026-12-22 起随交易日 16:00 的筛选结果发布。
      </p>
      <section v-if="report.hot" class="sheet">
        <div class="line tools">
          <h2>同花顺人气日榜 <b>{{ hot.length }}</b></h2>
          <span>{{ hotTime }} 采集 · 仅供观察市场偏好</span>
          <button class="pick expand" :aria-expanded="expanded" aria-controls="hot-list" @click="expanded = !expanded">
            {{ expanded ? '收起榜单' : '查看全部 100 名' }}
          </button>
        </div>
        <ol id="hot-list" class="hot" :class="{ expanded }">
          <li v-for="s in expanded ? hot : hot.slice(0, 5)" :key="s.code">
            <span class="rank ranked">{{ s.rank }}</span><b>{{ s.name }}</b><span class="ticker num">{{ s.code }}</span>
            <span v-if="expanded" class="concept">{{ s.tags.join('、') || '—' }}</span>
          </li>
        </ol>
        <div v-if="tags.length" class="foot line concepts">
          <span>热榜常见概念</span>
          <span v-for="[tag, count] in tags" :key="tag">{{ tag }} <b>{{ count }} 只</b></span>
        </div>
      </section>
      <section class="sheet">
        <div class="line tools">
          <h2>主线板块</h2>
          <span v-if="report.minBoardMembers">成分股 ≥ {{ report.minBoardMembers }} 只</span>
          <div class="line tabs board-categories" role="group" aria-label="板块类型">
            <button v-for="tab in categories" :key="tab.label" type="button"
              :aria-pressed="category === tab.label" :disabled="!tab.count" @click="selectCategory(tab.label)">
              {{ tab.label }} {{ tab.count }}
            </button>
          </div>
          <span>双榜重合 {{ overlap.length }} 个</span>
          <span v-if="change">较 {{ change.since }} 新进 {{ newBoardCount }} 个</span>
          <span v-else>首期基线，暂无增减对比</span>
          <div class="line switch" aria-label="板块排序">
            <button v-for="{ days, rate } in periods" :key="days"
              :aria-pressed="boardSort.key === rate && boardSort.direction === 'descending'"
              @click="boardSort = { key: rate, direction: 'descending' }">{{ days }} 日排序</button>
          </div>
        </div>
        <div class="scroll">
          <table class="boards" aria-label="主线板块涨幅排名">
            <thead><tr>
              <th v-for="c in boardColumns" :key="c.key" scope="col"
                :aria-sort="boardSort.key === c.key ? boardSort.direction : undefined">
                <button type="button" class="sort" @click="boardSort = nextSort(boardSort, c.key)">
                  {{ c.label }}<span aria-hidden="true"></span>
                </button>
              </th>
            </tr></thead>
            <tbody>
              <tr v-for="b in boards" :key="b.code" :class="{ chosen: board === b.code }">
                <td><button class="pick" :aria-pressed="board === b.code" :title="'筛选' + b.name + '强势股'" @click="selectBoard(b.code)">{{ b.name }}</button>
                  <span v-if="change?.boards.added.includes(b.code)" class="new">新进</span>
                </td>
                <td class="category" :class="{ industry: b.category === '行业' }">{{ b.category }}</td>
                <td><strong v-if="b.rank5 && b.rank20" class="both">双榜</strong><span v-else>{{ b.rank5 ? '5 日' : '20 日' }}</span></td>
                <td v-for="(p, i) in periods" :key="p.days">
                  <div class="metric">
                    <span class="rank" :class="{ ranked: b[p.rank] }">{{ b[p.rank] ?? '–' }}</span>
                    <span class="track" :class="{ negative: (b[p.rate] ?? 0) < 0 }"><i :style="{ width: Math.abs(b[p.rate] ?? 0) / maxima[i] * 100 + '%' }" /></span>
                    <span class="num" :class="{ down: (b[p.rate] ?? 0) < 0 }">{{ pct(b[p.rate]) }}</span>
                  </div>
                </td>
                <td class="num">{{ b.size }}</td>
                <td class="num"><b>{{ b.strong }}</b></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="foot line">
          <span v-if="change">总榜退出　{{ change.boards.removed.join('、') || '无' }}</span>
          <span v-if="report.currentCategories">类型按当前东方财富成分表匹配</span>
          <span>名次沿用总榜，横线表示未进前五。点击板块名称筛选个股。</span>
        </div>
      </section>

      <section ref="stockSection" class="sheet stock-section">
        <div class="line tools">
          <h2>强势股 <b>{{ stocks.length }}</b></h2>
          <div class="line tabs" aria-label="名单变化">
            <button v-for="tab in tabs" :key="tab.label" :aria-pressed="status === tab.label" @click="setStatus(tab.label)">
              <span v-if="tab.label === '移出' && (focusOnly || overlapOnly || category !== '总榜' || board || stockPeriod)">全榜</span>{{ tab.label }} {{ tab.count }}
            </button>
          </div>
          <div class="line filters">
            <template v-if="status !== '移出'">
              <select v-model="board" aria-label="筛选板块">
                <option value="">{{ category === '总榜' ? '全部板块' : category + '板块' }}</option>
                <option v-for="b in boards" :key="b.code" :value="b.code">{{ b.name }}</option>
              </select>
              <select v-model="stockPeriod" aria-label="个股排名周期">
                <option :value="0">双榜合并</option>
                <option v-for="p in periods" :key="p.days" :value="p.days">{{ p.days }} 日前 20</option>
              </select>
            </template>
            <input v-model="search" type="search" placeholder="股票名称或代码" aria-label="股票名称或代码">
            <button v-if="hasFilters" class="pick" @click="reset">重置</button>
          </div>
        </div>
        <div v-if="status !== '移出'" class="foot line stock-overlap">
          <button type="button" :aria-pressed="overlapOnly" @click="setOverlap(!overlapOnly)">
            行业与概念重合 <b>{{ sharedStocks.length }}</b>
          </button>
          <button v-if="report.focusCodes" type="button" :aria-pressed="focusOnly" @click="focusOnly = !focusOnly"
            title="按东方财富本机当前的「关注」分组匹配，刷新快照可更新">
            当前关注 <b>{{ focusedStocks.length }}</b>
          </button>
          <span v-else>未能读取东方财富「关注」分组</span>
          <span v-if="overlapOnly">所选周期内同时入选行业与概念。新增、持续按强势股总榜统计。</span>
          <span v-else-if="report.hot">各板块按 5 日、20 日涨幅各取前 20 名，合并后按代码去重。板块内排名按当前筛选范围的最好名次排序。</span>
          <span v-if="categories.some(tab => tab.label === '未分类')">未分类板块不参与重合判定。</span>
          <span v-if="status !== '移出'">回撤按收盘价相对含当日在内的近 20 个交易日最高价计算，未复权。悬停可看高点价格和日期。</span>
        </div>
        <template v-if="status === '移出'">
          <p class="foot">以下股票曾入选 {{ change?.since }} 的名单，本期已移出。仅按名称或代码搜索。</p>
          <ul v-if="removed.length" class="removed">
            <li v-for="name in removed" :key="name">{{ name }}</li>
          </ul>
          <p v-else class="notice">{{ search ? '没有匹配的移出股票' : '本期没有移出股票' }}</p>
        </template>
        <div v-else-if="visible.length" class="scroll">
          <table class="stocks" aria-label="强势股名单">
            <thead><tr>
              <th v-for="c in stockHeaders" :key="c.key" scope="col"
                :aria-sort="stockSort.key === c.key ? stockSort.direction : undefined">
                <button type="button" class="sort" @click="manualSort = nextSort(stockSort, c.key)">
                  {{ c.label }}<span aria-hidden="true"></span>
                </button>
              </th>
            </tr></thead>
            <tbody>
              <tr v-for="s in visible" :key="s.code">
                <td><b>{{ s.name }}</b><span v-if="focusCodes.has(s.code)" class="focus-mark"
                  title="在东方财富当前的「关注」分组中">关注</span></td>
                <td class="ticker num">{{ s.code }}</td>
                <td :class="{ fresh: s.state === '新增' }">{{ s.state }}</td>
                <td><div v-for="code in new Set(s.hits.map(h => h.board))" :key="code" class="hit">
                  <template v-for="(hit, i) in s.hits.filter(h => h.board === code)" :key="hit.days">
                    <b v-if="i === 0"><small v-if="overlapOnly">{{ boardTypes.get(code) }}</small>{{ hit.name }}</b><span>{{ hit.days }}日 第{{ hit.rank }}名</span>
                  </template>
                </div></td>
                <td class="num">{{ s.price.toFixed(2) }}</td>
                <td v-for="key in (['r1','r5','r20'] as const)" :key="key" class="num" :class="{ down: (s[key] ?? 0) < 0 }">{{ pct(s[key]) }}</td>
                <td class="num drawdown" :title="s.high20 != null && s.high20Date
                  ? s.high20Date + ' 高点 ' + s.high20.toFixed(2) + ' 元' : '近 20 个交易日日线不完整或价格无法核对'">
                  {{ pct(s.drawdown20) }}
                </td>
                <td v-if="report.hot" class="num">{{ s.hotRank ?? '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="notice">{{ stocks.length ? '没有符合当前条件的股票，请调整筛选条件。' : '本期筛选已完成，没有股票入选。' }}</p>
      </section>
    </template>
  </section>
</template>

<style scoped src="./stock-strength.css"></style>
