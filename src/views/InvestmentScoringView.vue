<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import B1Scan, { type Candidate } from './B1Scan.vue'
import { RouterLink } from 'vue-router'
import { bands, checks, maximum, points, ranges, sumComplete, validValue } from './b1-scoring'
import { factors, evaluatePattern, metrics } from './b1-pattern'
import { relativeFactors, riskFactors, volumeFactors } from './b1-volume-price'

const manual = ref(false)
const marks = ref<(number | '')[]>(factors.map(() => ''))
type Values = Record<string, number | ''>
function blankValues(): Values {
  return Object.fromEntries(metrics.map(m => [m.name, '']))
}
const draft = ref<Values>(blankValues())
const reviewValues = ref<Values>(blankValues())
const active = ref<Candidate | null>(null)
const values = computed(() => active.value ? reviewValues.value : draft.value)
const detail = ref<HTMLDialogElement>()
const editing = ref(false)
const readOnly = computed(() => !!active.value && !editing.value)
const focused = ref('')
function displayValue(name: string) {
  const value = values.value[name]
  return focused.value !== name && value !== '' && active.value?.values[name] === value
    ? Number(value.toFixed(4)) : value
}
function updateValue(name: string, event: Event) {
  const input = event.target as HTMLInputElement
  values.value[name] = input.value === '' ? '' : input.valueAsNumber
}
function resetReview(row: Candidate) {
  reviewValues.value = blankValues()
  for (const m of metrics) {
    const v = row.values[m.name]
    if (validValue(m, v)) reviewValues.value[m.name] = v
  }
  editing.value = false
  reviewChecks.value = []
}
async function review(row: Candidate | null) {
  active.value = row
  if (row) {
    manual.value = false
    resetReview(row)
  }
  await nextTick()
  detail.value?.showModal()
  detail.value?.scrollTo(0, 0)
}
function resetScore() {
  if (manual.value) marks.value.fill('')
  else draft.value = blankValues()
  draftChecks.value = []
}
function invalid(i: number) {
  const n = marks.value[i]
  return n !== '' && (!Number.isInteger(n) || n < 0 || n > maximum(factors[i]))
}
const verdict = computed(() => evaluatePattern(values.value))
const subtotals = computed(() => verdict.value.scores)
const scores = computed(() => manual.value
  ? marks.value.map((n, i) => n === '' || invalid(i) ? null : n)
  : subtotals.value)
const completed = computed(() => metrics.filter(m => validValue(m, values.value[m.name])).length)
const total = computed(() => sumComplete(scores.value))
const band = computed(() => !manual.value && verdict.value.eligible
  ? bands.find(row => total.value !== null && total.value >= row.min) : undefined)
const draftChecks = ref<string[]>([])
const reviewChecks = ref<string[]>([])
const checked = computed({
  get: () => active.value ? reviewChecks.value : draftChecks.value,
  set: (items: string[]) => { if (active.value) reviewChecks.value = items; else draftChecks.value = items },
})
</script>

<template>
  <div class="scoring">
    <header>
      <h1>选股</h1>
      <div class="actions">
        <RouterLink to="/investment/trading-manual#score" target="_blank" rel="noopener">评分细则</RouterLink>
        <button type="button" aria-haspopup="dialog" @click="review(null)">手动评分</button>
      </div>
    </header>
    <B1Scan :active="active?.code" @review="review" />
    <dialog ref="detail" aria-labelledby="review-title" @close="active = null">
      <div class="dialog-head">
        <h2 id="review-title">{{ active ? active.name + '　' + active.code + ' · ' + active.industry : '手动评分' }}</h2>
        <button type="button" autofocus @click="detail?.close()">返回列表 ×</button>
      </div>
    <div class="workspace">
      <div>
        <template v-if="active">
          <p v-if="active.asOf">入选日 {{ active.entryDate }}　收盘 {{ active.close.toFixed(2) }} 元　截至 {{ active.asOf }} 收盘 {{ active.latestClose?.toFixed(2) ?? '—' }} 元　距今涨幅 {{ active.changePct == null ? '—' : active.changePct.toFixed(2) + '%' }}</p>
          <p>白线 {{ active.white.toFixed(4) }}　黄线 {{ active.yellow.toFixed(4) }}　J 值 {{ active.j.toFixed(4) }}　总市值 {{ active.cap.toFixed(4) }} 亿元</p>
          <p v-if="active.volumeScore && active.pattern?.volumePrice">
            <strong>入选日量价分 {{ active.volumeScore.total.toFixed(1) }}</strong>　近 10 日放量实体阳线 {{ active.pattern.volumePrice.up }} 天，
            下跌 {{ active.pattern.volumePrice.down }} 天，其中缩量 {{ active.pattern.volumePrice.dry }} 天、放量 {{ active.pattern.volumePrice.heavy }} 天。
            {{ active.pattern.volumePrice.paired ? '先放量上涨，后缩量下跌。' : '未出现先放量上涨、后缩量下跌。' }}<br>
            <span v-for="(factor, i) in [...volumeFactors, ...relativeFactors]" :key="factor.name" :title="factor.formula">{{ factor.name }} {{ active.volumeScore.points[i].toFixed(1) }}　<br v-if="i === 3"></span>
            <br><strong>基础分 {{ active.volumeScore.base.toFixed(1) }} · 风险扣分</strong>　
            <template v-if="active.pattern.volumePrice.lastUpAge != null">距最近放量实体阳线 {{ active.pattern.volumePrice.lastUpAge }} 个交易日。 </template>
            下方调整只影响形态分。<br>
            <span v-for="(factor, i) in riskFactors" :key="factor.name" :title="factor.formula">{{ factor.name }} {{ active.volumeScore.deductions[i] > 0 ? '−' : '' }}{{ active.volumeScore.deductions[i].toFixed(1) }}　</span>
          </p>
          <p v-else>量价分待核，指标不完整或同日有效样本不足两只。</p>
          <template v-if="active.pattern">
            <p>起点 {{ active.pattern.start }}（{{ active.pattern.low }} 元）　启动 {{ active.pattern.launch ?? '未识别' }}　高点 {{ active.pattern.end }}（{{ active.pattern.peak }} 元）<br>
              二次回升首日 {{ active.pattern.pulse ?? '未识别' }}　回调低点 {{ active.pattern.stop }} 元　时间换空间至少 {{ active.pattern.required }} 日</p>
            <p v-if="active.pattern.risk.length"><strong>原形态排除项</strong>　{{ active.pattern.risk.join('、') }}</p>
          </template>
          <p>原快照评分 {{ active.originalTotal ?? '待核' }}　·　旧版盈亏比 {{ active.originalValues['计划盈亏比']?.toFixed(2) ?? '—' }}　·　不计入形态分</p>
          <p v-if="active.reason">待核原因 · {{ active.reason }}</p>
          <p>按原值计分，调整仅在本次查看时有效。
            <button v-if="readOnly" @click="editing = true">调整指标</button>
            <button v-else @click="resetReview(active)">恢复原值</button>
          </p>
        </template>
        <div v-else class="toolbar">
          <div role="group" aria-label="评分方式">
            <button type="button" :aria-pressed="!manual" @click="manual = false">按指标计分</button>
            <button type="button" :aria-pressed="manual" @click="manual = true">手动填分</button>
          </div>
          <button type="button" @click="resetScore">清空</button>
        </div>
        <p v-if="manual">按五项满分填写整数。仅汇总分数，无法核验单项和排除条件。</p>
        <p v-else-if="!active">先确认符合东财初筛，再按<a href="/investment/trading-manual#score" target="_blank" rel="noopener">量价规则</a>填写 11 个数值、选择 4 项信号。百分比省略百分号，缺数据留空。</p>
        <table v-if="manual">
          <thead><tr><th>评分项</th><th>计分依据</th><th>满分</th><th>自评</th></tr></thead>
          <tbody>
            <tr v-for="(factor, i) in factors" :key="factor.name">
              <th scope="row">{{ factor.name }}</th><td>{{ factor.check }}</td><td>{{ maximum(factor) }}</td>
              <td>
                <input v-model.number="marks[i]" type="number" min="0" :max="maximum(factor)" step="1"
                  :aria-label="factor.name + '得分，满分' + maximum(factor)" :aria-invalid="invalid(i)" />
                <small v-if="invalid(i)">填 0～{{ maximum(factor) }} 的整数</small>
              </td>
            </tr>
          </tbody>
        </table>
        <table v-else>
          <thead><tr><th>指标与算法</th><th>数值或信号</th><th>命中档位</th><th>得分</th></tr></thead>
          <tbody v-for="(factor, i) in factors" :key="factor.name">
            <tr class="category"><th colspan="4" scope="rowgroup">{{ factor.name }}<span>{{ subtotals[i] ?? '—' }} / {{ maximum(factor) }} 分</span></th></tr>
            <tr v-for="m in factor.metrics" :key="m.name">
              <th scope="row">{{ m.name }}（{{ m.unit }}）<small>{{ m.formula }}</small></th>
              <template v-if="readOnly">
                <td v-if="m.unit !== '信号'">{{ values[m.name] === '' ? '—' : displayValue(m.name) }}</td>
              </template>
              <td v-else-if="m.unit === '信号'">
                <select v-model="values[m.name]" :aria-label="m.name">
                  <option value="">待核对</option>
                  <option v-for="([label], index) in m.options" :key="label" :value="index">{{ label }}</option>
                </select>
              </td>
              <td v-else>
                <input :value="displayValue(m.name)" @input="updateValue(m.name, $event)"
                  @focus="focused = m.name" @blur="focused = ''" type="number" step="any" :min="m.positive ? 0 : m.min" :max="m.max"
                  :aria-label="m.name + '，单位' + m.unit"
                  :aria-invalid="values[m.name] != null && values[m.name] !== '' && !validValue(m, values[m.name])" />
                <small v-if="values[m.name] != null && values[m.name] !== '' && !validValue(m, values[m.name])">
                  {{ m.positive ? '须大于 0' : m.max ? '填 0～100' : '最低为 ' + m.min }}
                </small>
              </td>
              <td :colspan="readOnly && m.unit === '信号' ? 2 : 1" class="range" :class="{ chosen: validValue(m, values[m.name]) }">
                {{ ranges(m).find(t => t.score === points(m, values[m.name]))?.text ?? '—' }}
              </td>
              <td>{{ points(m, values[m.name]) ?? '—' }}</td>
            </tr>
          </tbody>
        </table>
        <div class="review-head">
          <h2>交易前风险复核　{{ checked.length }} / {{ checks.length }}</h2>
          <button type="button" @click="checked = []">重置勾选</button>
        </div>
        <label v-for="item in checks" :key="item"><input v-model="checked" type="checkbox" :value="item" />{{ item }}</label>
      </div>
      <aside aria-label="评分汇总">
        <h2>{{ active && !manual ? active.name + ' · 形态分' : '评分汇总' }}</h2>
        <div class="result" aria-live="polite">
          <strong>{{ total ?? '—' }} 分</strong>
          <p v-if="!manual">{{ editing ? '模拟调整' : 'B1 形态判定' }}　{{ verdict.status }}</p>
          <p v-if="!manual && verdict.failed.length">未通过　{{ verdict.failed.join('、') }}</p>
          <p v-if="!manual && total !== null && total < 75">形态分低于 75 分</p>
          <p v-if="band">B1 初始仓位参考　{{ band.b1 }}</p>
          <p v-else-if="manual">已填写 {{ scores.filter(s => s !== null).length }} / 5 项有效分数</p>
          <p v-else-if="total === null">已完成 {{ completed }} / {{ metrics.length }} 项指标</p>
        </div>
        <dl>
          <div v-for="(factor, i) in factors" :key="factor.name">
            <dt>{{ factor.name }}</dt><dd>{{ scores[i] ?? '—' }} / {{ maximum(factor) }}</dd>
          </div>
        </dl>
        <table v-if="band" class="bands">
          <thead><tr><th>总分</th><th>B1 初仓</th></tr></thead>
          <tbody><tr v-for="row in bands" :key="row.min">
            <th scope="row">{{ row.label }}</th>
            <td :class="{ matched: row === band }">{{ row.b1 }}<span v-if="row === band">（当前）</span></td>
          </tr></tbody>
        </table>
        <p>只在支撑附近复核，次日不追高。先定失效价与风险预算，跌破预设支撑按计划退出。通过也不代表会立即上涨。</p>
        <p>试用规则尚未回测。输入和勾选仅在当前页有效，离开或刷新后清空。</p>
      </aside>
    </div>
    </dialog>
  </div>
</template>

<style scoped>
.scoring {
  margin: 16px 0;
  color: var(--ink);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
header, .toolbar, .review-head, dl div, .dialog-head, .actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
header { margin-bottom: 12px; }
.actions button { border: 1px solid var(--green-deep); }
dialog {
  width: min(1160px, 95vw);
  max-width: 95vw;
  max-height: 90vh;
  margin: auto;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: var(--radius-md);
  background: var(--card-soft);
  color: var(--ink);
  overscroll-behavior: contain;
}
dialog::backdrop { background: rgb(5 25 24 / 48%); }
.dialog-head {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--card);
  padding: 12px 18px;
  border-bottom: 1px solid var(--line);
}
h1, h2, p, dd { margin: 0; }
h1 { font: 700 32px/1.4 var(--serif); color: var(--green-deep); }
h2 { font-size: 17px; }
a { text-decoration: underline; text-underline-offset: 4px; color: var(--green-deep); }
.workspace {
  padding: 16px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 280px;
  align-items: start;
  gap: 20px;
}
.workspace > div, aside {
  background: var(--card);
  border: 1px solid var(--line);
  padding: 20px;
  border-radius: var(--radius-md);
}
aside { position: sticky; top: 76px; max-height: calc(90vh - 96px); overflow: auto; }
button {
  cursor: pointer;
  padding: 7px 12px;
  color: var(--green-deep);
  font-weight: 600;
  border: 0;
  background: transparent;
  border-radius: 5px;
}
.toolbar div { border-radius: 6px; border: 1px solid var(--green); }
button:hover, label:hover { background: var(--green-wash); }
button[aria-pressed="true"] { background: var(--green-deep); color: var(--card); }
:is(a,button,input,select):focus-visible { outline: 2px solid var(--green); outline-offset: 2px; }
p, small { color: var(--ink-soft); font-size: 13px; line-height: 1.65; }
small { display: block; font-weight: 400; margin-top: 3px; }
p { margin-top: 12px; }
table { width: 100%; border-collapse: collapse; margin-top: 14px; }
th, td { padding: 9px 10px; text-align: left; border-bottom: 1px solid var(--line); }
thead th { white-space: nowrap; background: var(--green-deep); color: var(--card); }
.category th { background: var(--green-soft); color: var(--green-deep); padding-block: 6px; }
.category span { float: right; }
.range { width: 125px; white-space: nowrap; }
.chosen { color: var(--green-deep); font-weight: 600; }
td:last-child, th:last-child:not([colspan]) { text-align: right; }
input[type="number"], select {
  width: 124px;
  font-size: 14px;
  padding: 6px;
  text-align: center;
  color: var(--ink);
  border: 1px solid var(--ink-soft);
  background: var(--card);
  border-radius: 5px;
}
input[aria-invalid="true"] { outline: 2px solid var(--ink); }
.result { padding: 10px 0; border-bottom: 1px solid var(--line); }
.result strong { font: 700 32px/1.4 var(--serif); color: var(--green-deep); }
.result p { margin: 0; }
dl div { margin: 6px 0; }
.bands th, .bands td { font-size: 13px; padding: 6px; }
.matched { background: var(--green-soft); color: var(--green-deep); font-weight: 700; }
.review-head { margin: 22px 0 6px; }
label { display: flex; align-items: center; gap: 9px; padding: 7px 0; cursor: pointer; }
input[type="checkbox"] { width: 16px; height: 16px; flex: none; accent-color: var(--green); }
</style>
