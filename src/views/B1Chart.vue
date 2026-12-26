<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { Candidate } from './B1Scan.vue'
import { clamp, color, fmt, hands, layout, type ChartData } from './b1-chart'

const props = defineProps<{ stocks: Candidate[], initial: number, entryDate: string, asOf: string }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const stage = ref<HTMLDivElement>()
const index = ref(props.initial)
const list = ref<HTMLDivElement>()
const search = ref('')
const visibleStocks = computed(() => {
  const term = search.value.trim().toUpperCase()
  return props.stocks.map((row, i) => ({ row, i }))
    .filter(({ row }) => row.code.includes(term) || row.name.toUpperCase().includes(term))
})
const listIndex = computed(() => visibleStocks.value.findIndex(item => item.i === index.value))
const stock = computed(() => props.stocks[index.value])
const mode = ref<ChartData['mode']>('qfq')
const latest = ref(false)
const through = computed(() => latest.value ? props.asOf : props.entryDate)
const data = shallowRef<ChartData>()
const error = ref('')
const retry = ref(0)
const presets = [60,150,250,300]
const zoom = ref(150)
const offset = ref(0)
const cursor = ref<number>()
const mouseY = ref<number>()
const width = ref(1200)
const height = ref(640)
let drag: { clientX: number, offset: number } | null = null
let observer: ResizeObserver | undefined
const bars = computed(() => data.value?.points ?? [])
const size = computed(() => Math.min(bars.value.length,zoom.value))
const start = computed(() => bars.value.length-size.value-offset.value)
const rows = computed(() => bars.value.slice(start.value,start.value+size.value))
const graph = computed(() => rows.value.length ? layout(rows.value,width.value,height.value) : null)
const selected = computed(() => rows.value[cursor.value ?? rows.value.length-1])
const previous = computed(() => bars.value[start.value+(cursor.value ?? rows.value.length-1)-1])
const mark = computed(() => rows.value.findIndex(b=>b.date === props.entryDate))
const crossX = computed(() => cursor.value == null ? null : graph.value?.x(cursor.value))
const crossY = computed(() => {
  const y = mouseY.value
  if (y == null) return
  const panel = graph.value?.panels.find(p=>y>=p.start && y<=p.end)
  if (panel) return {y,text:panel.format(panel.valueAt(y))}
})
const warning = computed(() => {
  if (!data.value) return ''
  const notes = []
  if (data.value.mode !== mode.value) notes.push('除权资料未同步，当前为不复权')
  if (bars.value.at(-1)?.date !== through.value) notes.push('本地日线截至 ' + bars.value.at(-1)?.date)
  if (rows.value.some(b=>b.open==null)) notes.push('灰色线缺开盘价，仅标高低收')
  return notes.join(' · ')
})
function clearCursor() {
  cursor.value = undefined
  mouseY.value = undefined
}
function range(n:number) {
  zoom.value = n
  offset.value = 0
  clearCursor()
}
function revealStock() {
  const current = list.value?.querySelector<HTMLButtonElement>('[aria-current="true"]')
  if (list.value?.contains(document.activeElement)) current?.focus({ preventScroll: true })
  current?.scrollIntoView({ block: 'nearest' })
}
watch(index, revealStock, { flush: 'post' })
watch(search, () => {
  if (list.value) list.value.scrollTop = 0
  if (!search.value.trim()) revealStock()
}, { flush: 'post' })
function moveStock(step:number) {
  const entries = visibleStocks.value
  const at = listIndex.value
  const next = at < 0 ? (step > 0 ? 0 : entries.length-1) : at + step
  if (entries[next]) index.value = entries[next].i
}
watch([() => stock.value.code,through,mode,retry],async ([code,date,adjust],_,cleanup) => {
  const controller = new AbortController()
  cleanup(() => controller.abort())
  data.value = undefined
  error.value = ''
  range(zoom.value)
  drag = null
  try {
    const params = new URLSearchParams({code,date,mode:adjust})
    const res = await fetch('/api/b1/kline?' + params,{cache:'no-store',signal:controller.signal})
    const result = await res.json()
    if (controller.signal.aborted) return
    if (!res.ok || !result.points?.length || result.code !== code || result.date !== date) {
      error.value = result.error || '未找到匹配的日线'
      return
    }
    data.value = result
  } catch {
    if (!controller.signal.aborted) error.value = '日线读取失败，请稍后重试'
  }
},{ immediate:true })

function position(e: MouseEvent) {
  const box = stage.value!.getBoundingClientRect()
  return { x:e.clientX-box.left, y:e.clientY-box.top }
}
function hover(e: PointerEvent) {
  const g = graph.value
  if (!g) return
  if (drag) {
    offset.value = clamp(drag.offset + Math.round((e.clientX-drag.clientX)/g.step),0,bars.value.length-size.value)
  }
  const {x,y} = position(e)
  if (x<g.left || x>g.right || y>g.bottom) return clearCursor()
  cursor.value = clamp(Math.floor((x-g.left)/g.step),0,size.value-1)
  mouseY.value = y
}
function beginDrag(e:PointerEvent) {
  if (e.button !== 0 || !graph.value) return
  stage.value!.setPointerCapture(e.pointerId)
  drag = {clientX:e.clientX,offset:offset.value}
}
function wheel(e:WheelEvent) {
  if (!graph.value || !e.deltaY || e.ctrlKey) return
  e.preventDefault()
  const g = graph.value
  const at = clamp((position(e).x-g.left)/(g.step*size.value),0,1)
  const old = size.value
  const next = clamp(Math.round(old*(e.deltaY>0 ? 1.2 : 0.83)),Math.min(25,bars.value.length),bars.value.length)
  offset.value = clamp(offset.value+Math.round((old-next)*(1-at)),0,bars.value.length-next)
  zoom.value = next
  cursor.value = clamp(Math.floor(at*next),0,next-1)
}
function key(e:KeyboardEvent) {
  if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault()
    moveStock(e.key === 'ArrowUp' ? -1 : 1)
  }
  if (e.target instanceof HTMLInputElement) {
    if (e.key === 'Enter' && visibleStocks.value.length) index.value = visibleStocks.value[0].i
    return
  }
  if (!graph.value || !['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return
  e.preventDefault()
  const first = e.key === 'Home', last = e.key === 'End'
  const i = (cursor.value ?? size.value-1) + (e.key === 'ArrowLeft' ? -1 : 1)
  if (first || last) offset.value = first ? bars.value.length-size.value : 0
  else if (i<0 || i>=size.value)
    offset.value = clamp(offset.value+(i<0?1:-1),0,bars.value.length-size.value)
  cursor.value = first ? 0 : last ? size.value-1 : clamp(i,0,size.value-1)
  mouseY.value = undefined
}

const legends = computed(() => {
  const b = selected.value, p = previous.value
  if (!b) return []
  const item = (label:string, text:string, ink:string) => ({label,text,ink})
  function number(key: 'white'|'yellow'|'bbi'|'k'|'d'|'j'|'short'|'long'|'dif'|'dea'|'macd',
                  label:string,ink:string,scale=3) {
    const v = b[key], old = p?.[key]
    const arrow = v==null || old==null || v===old ? '' : v>old ? '↑' : '↓'
    return item(label,fmt(v,scale)+arrow,ink)
  }
  const brickUp = b.brick != null && b.prevBrick != null && b.brick > b.prevBrick
  return [
    [number('white','知行短期趋势线',color.white,2),number('yellow','知行多空线',color.yellow,2),number('bbi','BBI',color.red,2)],
    [item('成交量',hands(b.vol)+' 手',color.white),...(b.ground ? [item('','地量',color.yellow)] : [])],
    [item('砖值',fmt(b.brick,3),b.reversal ? color.magenta : brickUp ? color.red : color.green),
      ...(b.reversal ? [item('','红柱反转 ≥ 2/3',color.magenta)] : [])],
    [number('k','K',color.white),number('d','D',color.yellow),number('j','J',color.magenta)],
    [number('short','短期',color.white),number('long','长期',color.red),item('','70 / 30',color.yellow)],
    [number('dif','DIF',color.white),number('dea','DEA',color.yellow),number('macd','MACD',color.magenta),
      ...(b.cross ? [item('',b.cross>0?'DIF 上穿零轴':'DIF 下穿零轴',b.cross>0?color.red:color.green)] : [])],
  ]
})
onMounted(() => {
  dialog.value!.showModal()
  revealStock()
  observer = new ResizeObserver(([e]) => {
    width.value = Math.floor(e.contentRect.width)
    height.value = Math.floor(e.contentRect.height)
  })
  observer.observe(stage.value!)
})
onUnmounted(()=>observer?.disconnect())
</script>

<template>
  <Teleport to="body">
    <dialog class="chart" aria-labelledby="chart-title" ref="dialog" @close="emit('close')" @keydown="key">
      <div class="bar">
        <div class="symbol">
          <h2 id="chart-title">{{ stock.name }} <span>{{ stock.code }} · 日线</span></h2>
          <div v-if="stocks.length > 1" class="switcher">
            <button aria-label="上一只" title="上一只 ↑" :disabled="!visibleStocks.length || index === visibleStocks[0].i" @click="moveStock(-1)">‹</button>
            <span>{{ listIndex < 0 ? '—' : listIndex+1 }} / {{ visibleStocks.length }}</span>
            <button aria-label="下一只" title="下一只 ↓" :disabled="!visibleStocks.length || index === visibleStocks.at(-1)?.i" @click="moveStock(1)">›</button>
          </div>
        </div>
        <div class="tools">
          <div v-if="entryDate !== asOf" class="group" role="group" aria-label="图表截止日">
            <button :aria-pressed="!latest" @click="latest=false">截至入选日</button>
            <button :aria-pressed="latest" @click="latest=true">截至最新</button>
          </div>
          <div class="group" role="group" aria-label="显示区间">
            <button v-for="n of presets" :key="n" :aria-pressed="zoom===n && offset===0" @click="range(n)">{{ n }} 日</button>
          </div>
          <div class="group" role="group" aria-label="复权方式">
            <button :aria-pressed="(data?.mode ?? mode)==='qfq'" @click="mode==='qfq' ? retry++ : mode='qfq'">前复权</button>
            <button :aria-pressed="(data?.mode ?? mode)==='raw'" @click="mode='raw'">不复权</button>
          </div>
          <button class="close" type="button" autofocus aria-label="关闭 K 线" title="关闭 Esc" @click="dialog?.close()">×</button>
        </div>
      </div>
      <aside class="candidates" aria-label="股票列表">
        <input type="search" v-model="search" placeholder="名称或代码" aria-label="搜索股票列表" />
        <div class="list-head"><span>股票 · {{ visibleStocks.length }} 只</span><span>量价分</span></div>
        <div class="stock-list" ref="list" v-memo="[visibleStocks, index]">
          <button v-for="{ row, i } in visibleStocks" :key="row.code" :aria-current="index === i"
            :tabindex="i === (listIndex < 0 ? visibleStocks[0].i : index) ? 0 : -1"
            @click="index = i">
            <strong>{{ row.name }}</strong><small>{{ row.code }}</small>
            <span>{{ row.volumeScore?.total.toFixed(1) ?? '待核' }}</span>
          </button>
          <p v-if="!visibleStocks.length" role="status">未找到匹配的股票</p>
        </div>
      </aside>
      <div class="quote" v-if="selected">
        <strong>{{ selected.date }}</strong>
        <span>开 <b>{{ fmt(selected.open) }}</b></span>
        <span>高 <b>{{ fmt(selected.high) }}</b></span>
        <span>低 <b>{{ fmt(selected.low) }}</b></span>
        <span>收 <b>{{ fmt(selected.close) }}</b></span>
        <strong :style="{color:!selected.change ? color.white : selected.change>0 ? color.red : color.cyan}">
          {{ selected.change == null ? '—' : (selected.change>0?'+':'') + fmt(selected.change) + '%' }}
        </strong>
        <span class="tags" :title="data?.tags.join(' · ')">{{ data?.tags.join(' · ') || stock.industry }}</span>
      </div>
      <div class="stage" ref="stage" @pointermove="hover" @pointerleave="clearCursor" @pointerdown="beginDrag"
           @lostpointercapture="drag=null" @wheel="wheel">
        <template v-if="graph && selected">
          <svg :width="width" :height="height" role="img" :aria-label="stock.name+' 日线及五项副图，'+rows[0].date+' 至 '+rows.at(-1)?.date">
            <g v-for="(p,i) in graph.panels" :key="p.label" :data-panel="p.label">
              <line :x2="width" :y1="p.top" :y2="p.top" stroke="#36424e"/>
              <g v-for="tick in p.ticks" :key="tick.y">
                <line :x1="graph.left" :x2="graph.right" :y1="tick.y" :y2="tick.y"
                  :stroke="i===4 ? color.yellow : '#465363'" :stroke-dasharray="i===4 ? '' : '1 4'"/>
                <text :x="width-8" :y="tick.y" text-anchor="end">{{ tick.text }}</text>
              </g>
              <line v-if="i===5" :x1="graph.left" :x2="graph.right" :y1="graph.zero" :y2="graph.zero" stroke="#536174"/>
              <path v-for="(path,k) in p.paths" :key="k" :d="path.d" :stroke="path.stroke" :stroke-width="path.width"
                :fill="path.fill" stroke-linejoin="round" :shape-rendering="path.fill!=='none'?'crispEdges':'auto'"/>
            </g>
            <g v-for="pt in graph.extrema" :key="pt.anchor+pt.y">
              <path :d="pt.leader" fill="none" stroke="#ebf1fc"/>
              <text :x="pt.x" :y="pt.y" :text-anchor="pt.anchor" class="extreme">{{ pt.label }}</text>
            </g>
            <line :x1="graph.right+4" :x2="graph.right+4" :y2="graph.bottom" stroke="#354250"/>
            <g v-if="mark>=0 && mark<rows.length-1" class="entry">
              <line :x1="graph.x(mark)" :x2="graph.x(mark)" :y2="graph.bottom" stroke="#f9ba56" stroke-dasharray="4 5"/>
              <text :x="graph.x(mark)" :y="14" text-anchor="middle" class="extreme">入选</text>
            </g>
            <g v-for="d in graph.dates" :key="d.label">
              <text v-if="crossX==null || Math.abs(d.x-crossX)>113" :x="d.x" :y="height-11" :text-anchor="d.anchor">{{ d.label }}</text>
            </g>
            <g v-if="crossX!=null" class="crosshair">
              <line :x1="crossX" :x2="crossX" :y2="graph.bottom" stroke="#d9e6f7" stroke-dasharray="4 3"/>
              <g :transform="'translate('+clamp(crossX,53,graph.right-42)+','+(height-12)+')'">
                <rect x="-48" y="-10" width="96" height="20" rx="3"/>
                <text text-anchor="middle" y="1">{{ selected.date }}</text>
              </g>
              <g v-if="crossY">
                <line :x1="graph.left" :x2="graph.right" :y1="crossY.y" :y2="crossY.y" stroke="#d9e6f7" stroke-dasharray="4 3"/>
                <rect :x="graph.right+4" :y="crossY.y-10" width="74" height="20" rx="2"/>
                <text :x="width-6" :y="crossY.y+1" text-anchor="end">{{ crossY.text }}</text>
              </g>
            </g>
          </svg>
          <div v-for="(p,i) in graph.panels" :key="p.label" class="legend" :style="{top:p.top+'px'}">
            <b>{{ p.label }}</b>
            <span v-for="(item,k) in legends[i]" :key="k" :style="{color:item.ink}">{{ item.label }} {{ item.text }}</span>
          </div>
        </template>
        <div v-else-if="error" class="notice" role="alert">
          {{ error }} <button @click="retry++">重试</button>
        </div>
        <div v-else class="notice" role="status">正在读取东财本地日线…</div>
      </div>
      <div class="foot">
        <span>入选 {{ entryDate }}　量价分 {{ stock.volumeScore?.total.toFixed(1) ?? '待核' }}　形态分 {{ stock.total ?? '待核' }}　·　{{ stock.status }}　·　评分按不复权计算</span>
        <span v-if="warning" class="warn">{{ warning }}</span>
        <span v-else>← → 逐日查看　↑ ↓ 切换股票　滚轮缩放　拖动平移</span>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
:global(body:has(dialog.chart[open])) { overflow: hidden; }
.chart {
  color-scheme: dark;
  width: calc(100vw - 28px); max-width: none; height: calc(100dvh - 28px); max-height: none;
  border: 1px solid #526174; border-radius: 10px; padding: 0; margin: auto;
  color: #e6edf6; background: #090e14; font: 13px/1.4 "Segoe UI","Microsoft YaHei",sans-serif;
  font-variant-numeric: tabular-nums; overflow: auto; overscroll-behavior: contain;
}
.chart[open] {
  display: grid;
  grid-template-columns: clamp(184px, 14vw, 232px) minmax(0, 1fr);
  grid-template-rows: auto 34px minmax(510px, 1fr) auto;
}
.bar, .foot { grid-column: 1 / -1; }
.quote { grid-area: 2 / 2; min-width: 0; }
.stage { grid-area: 3 / 2; }
.candidates {
  grid-area: 2 / 1 / 4;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-right: 1px solid #465363;
  background: #0d141d;
}
.candidates input {
  margin: 10px 12px 6px;
  padding: 6px 8px;
  min-width: 0;
  font: inherit;
  border: 1px solid #637890;
  border-radius: 4px;
  background: #090e14;
  color: inherit;
}
.candidates input::placeholder { color: #adbbcc; }
.candidates input:focus-visible { outline: 2px solid #80ece1; }
.list-head { display: flex; justify-content: space-between; padding: 6px 18px 8px 14px; color: #adbbcc; font-size: 12px; }
.stock-list { overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; }
.stock-list p { text-align: center; color: #adbbcc; }
.stock-list button {
  display: grid;
  width: 100%;
  grid-template-columns: minmax(0, 1fr) auto;
  padding: 7px 12px 7px 14px;
  text-align: left;
  border-radius: 0;
  border-top: 1px solid #263340;
  outline-offset: -2px;
}
.stock-list strong { font-size: 14px; color: #f1f6ff; }
.stock-list small { font-size: 12px; color: #adbbcc; grid-column: 1; }
.stock-list span { grid-area: 1 / 2 / 3; align-self: center; font-weight: 600; }
.stock-list button[aria-current="true"] { background: #164341; box-shadow: inset 3px 0 #80ece1; }
.stock-list [aria-current="true"] :is(strong, span) { color: #92ffec; }
.chart::backdrop { background: rgb(2 7 14 / 72%); }
.bar,.symbol,.switcher,.tools,.group,.quote,.foot,.legend { display: flex; align-items: center; }
.bar,.quote,.foot { padding: 0 14px; flex-shrink: 0; }
.bar,.foot { justify-content: space-between; background: #121a24; }
.bar { min-height: 50px; gap: 10px; flex-wrap: wrap; }
.symbol { gap: 18px; }
h2 { font-size: 19px; font-weight: 650; margin: 0; line-height: 1.4; color: #fff; }
h2 span { margin-left: 6px; color: #a9b9cc; font-size: 14px; font-weight: 500; }
.tools { gap: 14px; }
.switcher { color: #c3cedc; gap: 8px; }
.switcher span { text-align: center; min-width: 58px; }
.group { border: 1px solid #52647b; border-radius: 6px; }
button { color: #c5d2e2; background: transparent; font: inherit; border: none; padding: 5px 11px; cursor: pointer; border-radius: 4px; }
button:hover:not(:disabled),button:focus-visible { background: #2c4054; color: #fff; }
button:focus-visible { outline: 2px solid #80ece1; }
button:disabled { color: #8290a3; cursor: default; }
button[aria-pressed="true"] { color: #92ffec; background: #164341; font-weight: 650; }
.close,.switcher button { font: 22px/1 "Segoe UI",sans-serif; width: 29px; height: 29px; padding: 0 0 3px; }
.close { color: #e2edf8; }
.switcher button { border: 1px solid #53677f; }
.quote { gap: 16px; min-height: 33px; color: #aebed2; background: #0d141d; white-space: nowrap; }
.quote b,.quote strong { color: #f1f6ff; font-size: 14px; font-weight: 600; }
.tags { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; color: #6ddddd; margin-left: 10px; }
.stage { position: relative; min-width: 0; cursor: crosshair; user-select: none; touch-action: none; }
.stage svg { display: block; position: absolute; inset: 0; }
text { fill: #aebfd2; font-size: 12px; dominant-baseline: middle; }
.extreme { fill: white; paint-order: stroke; stroke: #090e14; stroke-width: 3px; font-size: 13px; }
.entry text { fill: #f9ba56; }
.crosshair rect { fill: #cee0f3; }
.crosshair text { fill: #09121e; font-weight: 650; }
.legend { position: absolute; padding: 2px 8px 0 12px; height: 22px; gap: 16px; color: #adbbcc; background: #090e14; pointer-events: none; }
.legend b { font-weight: 500; }
.notice { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 12px; cursor: default; }
.notice button { border: 1px solid #617995; }
.foot { color: #b5c6da; min-height: 31px; font-size: 12px; }
.warn { color: #ffd481; }
</style>
