export interface Bar {
  date: string
  open?: number
  close: number
  high: number
  low: number
  change: number | null
  white: number
  yellow: number | null
  bbi: number | null
  vol: number
  ground: boolean
  brick: number | null
  prevBrick: number | null
  reversal: boolean
  k: number | null
  d: number | null
  j: number | null
  short: number | null
  long: number | null
  dif: number
  dea: number
  macd: number
  cross: number
}

export interface ChartData {
  code: string
  date: string
  mode: 'raw' | 'qfq'
  tags: string[]
  points: Bar[]
}

export const color = {
  red: '#ff535c', cyan: '#20dadd', yellow: '#ffe057', white: '#f2f5fa',
  magenta: '#ff67ee', green: '#41e079', gray: '#adbbcc',
}
export function fmt(x: number | null | undefined, scale = 2) {
  return x == null ? '—' : x.toFixed(scale)
}
export const hands = (volume: number) => Math.round(volume / 100).toLocaleString('zh-CN')
export const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

type Field = Exclude<keyof Bar, 'date'|'ground'|'reversal'>
interface Stroke { d: string; stroke: string; fill: string; width: number }
const round = (x:number) => Math.round(x * 10) / 10
const xy = (x:number,y:number) => round(x) + ' ' + round(y)
const segment = (x:number,y:number,end:number) => 'M' + xy(x,y) + 'V' + round(end)
function rect(x:number, y:number, w:number, end:number) {
  const h = Math.max(1,Math.abs(y-end))
  return 'M' + xy(x-w/2,Math.min(y,end)) + 'h' + round(w) + 'v' + round(h) + 'h-' + round(w) + 'Z'
}

// 六个面板共享同一条交易日横轴。每组同色图元合并为一个路径，移动十字线时不重建。
export function layout(rows: Bar[], width: number, height: number) {
  const left = 12, right = width-78, bottom = height-25
  // 给末根蜡烛和影线留出空隙，与右侧价格轴分开。
  const step = (right-left-16)/rows.length
  const x = (i:number) => left+step*(i+0.5)
  const candle = Math.max(1.5,Math.min(18,step*0.63))
  const sub = Math.round(bottom*0.122)
  const main = bottom - sub*5
  let panelIndex = 0
  function panel(label:string, fields:Field[], pad:number, base?:number[], ticks?:number[]) {
    const index = panelIndex++
    const top = index ? main + (index-1)*sub : 0
    const start = top + 24, end = top + (index ? sub : main) - 5
    const numbers = rows.flatMap(row => fields.map(f=>row[f]).filter((v):v is number=>v!=null))
    const min = base?.[0] ?? Math.min(...numbers, ...(index ? [0] : []))
    const max = base?.[1] ?? Math.max(...numbers, ...(index ? [0] : []))
    const space = Math.max(max-min,0.01)*pad
    const low = min-space, high = Math.max(max+space,low+0.01)
    const y = (v:number) => end - (v-low)*(end-start)/(high-low)
    const valueAt = (cursor:number) => low+(end-cursor)*(high-low)/(end-start)
    const format = (v:number) => index === 1 ? hands(v) : fmt(v,index === 0 ? 2 : index === 5 ? 3 : 0)
    const grid = ticks ?? Array.from({length:index ? 2 : 5}, (_,i) => min+(max-min)*i/(index ? 1 : 4))
    const paths:Stroke[] = []
    function draw(d:string, stroke:string, fill = 'none', width = 1) {
      if (d) paths.push({d,stroke,fill,width})
    }
    function line(field:Field, stroke:string, width = 1.25) {
      let d = '', connected = false
      rows.forEach((row,i) => {
        const v = row[field]
        if (v == null) { connected = false; return }
        d += (connected ? 'L' : 'M') + xy(x(i),y(v))
        connected = true
      })
      draw(d,stroke,'none',width)
    }
    return {label,top,start,end,paths,y,draw,line,format,valueAt,
      ticks:[...new Set(grid)].map(v=>({y:y(v),text:format(v)})) }
  }
  const price = panel('黄白线 (14,28,57,114)', ['high','low','yellow','white','bbi'],0.12)
  const volume = panel('my_vol', ['vol'],0)
  const bricks = panel('砖型图', ['brick','prevBrick'],0.03)
  const kdj = panel('KDJ (9,3,3)', ['k','d','j'],0.04)
  const needle = panel('单针 (3,21)', [],0,[0,100],[70,30])
  const macd = panel('my_macd', ['macd','dif','dea'],0.05)
  const panels = [price, volume, bricks, kdj, needle, macd]
  const path = {up:'',down:'',missing:'',upVol:'',downVol:'',missingVol:'',ground:'',
    rise:'',fall:'',reversal:'',pos:'',neg:'',crossUp:'',crossDown:''}
  rows.forEach((b,i)=>{
    const center = x(i)
    const vol = rect(center,volume.y(b.vol),candle,volume.y(0))
    if (b.open == null) {
      path.missing += segment(center,price.y(b.high),price.y(b.low)) + 'M' + xy(center,price.y(b.close)) + 'h' + round(candle/2)
      path.missingVol += vol
    } else {
      const up = b.close >= b.open
      path[up?'up':'down'] += segment(center,price.y(b.high),price.y(Math.max(b.close,b.open))) +
        segment(center,price.y(Math.min(b.close,b.open)),price.y(b.low)) +
        rect(center,price.y(b.open),candle,price.y(b.close))
      path[up?'upVol':'downVol'] += vol
    }
    if (b.ground) path.ground += rect(center,volume.y(b.vol/2),candle,volume.y(0))
    if (b.brick != null && b.prevBrick != null && b.brick !== b.prevBrick) {
      path[b.reversal?'reversal':b.brick>b.prevBrick?'rise':'fall'] +=
        rect(center,bricks.y(b.brick),candle,bricks.y(b.prevBrick))
    }
    if (b.cross) path[b.cross>0?'crossUp':'crossDown'] += rect(center,macd.y(b.macd),candle,macd.y(0))
    else path[b.macd>=0?'pos':'neg'] += segment(center,macd.y(b.macd),macd.y(0))
  })
  // 阳线实体中间不画影线。
  price.draw(path.up,color.red,'#090e14')
  price.draw(path.down,color.cyan,color.cyan)
  price.draw(path.missing,color.gray)
  price.line('white',color.white)
  price.line('yellow',color.yellow,1.4)
  price.line('bbi',color.red,1.8)
  volume.draw(path.upVol,color.red)
  volume.draw(path.downVol,'none',color.cyan)
  volume.draw(path.missingVol,'none',color.gray)
  volume.draw(path.ground,'none',color.yellow)
  bricks.draw(path.rise,'none',color.red)
  bricks.draw(path.fall,'none',color.green)
  bricks.draw(path.reversal,'none',color.magenta)
  kdj.line('k',color.white)
  kdj.line('d',color.yellow)
  kdj.line('j',color.magenta)
  needle.line('short',color.white)
  needle.line('long',color.red,1.8)
  macd.draw(path.pos,color.red,'none',1.35)
  macd.draw(path.neg,color.cyan,'none',1.35)
  macd.draw(path.crossUp,'none',color.red)
  macd.draw(path.crossDown,'none',color.green)
  macd.line('dif',color.white)
  macd.line('dea',color.yellow)
  const extrema = (['high','low'] as const).map(key=>{
    const value = (key==='high' ? Math.max : Math.min)(...rows.map(b=>b[key]))
    const i = rows.findIndex(b=>b[key]===value)
    const dx = x(i) < right-95 ? 1 : -1
    const dy = key==='high' ? -1 : 1
    const y = clamp(price.y(value)+dy*10,price.start+5,price.end-6)
    return { x:x(i)+dx*21, y, anchor:dx===1?'start':'end', label:fmt(value),
      leader:'M'+xy(x(i),price.y(value))+'L'+xy(x(i)+dx*7,y)+'H'+round(x(i)+dx*18) }
  })
  const count = Math.min(rows.length,Math.max(2,Math.floor((right-left)/145)))
  const dates = Array.from({length:count},(_,i)=>{
    const j = Math.round(i*(rows.length-1)/Math.max(1,count-1))
    return { x:x(j), label:rows[j].date, anchor:i===0?'start':i===count-1?'end':'middle' }
  })
  return { panels, left,right,step,x,bottom,dates,extrema,zero:macd.y(0) }
}
