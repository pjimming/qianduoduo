import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readStock, parseActions, extendBars } from '../../server/modules/b1/chart-repository.js'
import { getChart, forwardAdjust, chartPoints } from '../../server/modules/b1/chart-service.js'
import { createB1Routes } from '../../server/modules/b1/routes.js'
import { indicators } from '../../server/modules/b1/service.js'
import { color, layout } from '../../src/views/b1-chart.ts'

function series(n) {
  return Array.from({length:n},(_,i)=>{
    const price = 10 + Math.round(100*Math.sin(i/7))/100
    const date = Number(new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10).replaceAll('-',''))
    return {date, open:price,high:price+0.4,low:price-0.3,close:price+0.2,vol:12000+i*100}
  })
}

test('定向读取 V43 按代码取块，跨 400 日边界，排除入选日以后行情',async t=>{
  const dir = await mkdtemp(join(tmpdir(),'b1-chart-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const base = 48+20000*516
  const b = Buffer.alloc(base+32000)
  b.writeUInt32LE(2,8)
  b.writeUInt32LE(2,12)
  b.writeUInt32LE(400,16)
  b.writeUInt16LE(40,30)
  const pos = 48+516
  b.write('601888',pos)
  b.writeUInt32LE(405,pos+24)
  b.writeUInt32LE(1,pos+28)
  b.writeUInt32LE(0,pos+32)
  const src = series(405)
  src.forEach((r,i)=>{
    const p = base+(i<400 ? 16000 : 0)+(i%400)*40
    b.writeUInt32LE(r.date,p)
    for (const [j,k] of ['open','close','high','low'].entries()) b.writeFloatLE(r[k],p+8+4*j)
    b.writeBigUInt64LE(BigInt(r.vol),p+24)
  })
  const file = join(dir,'days.dat')
  await writeFile(file,b)
  const rows = await readStock(file,'601888',src[401].date)
  assert.equal(rows.length,402)
  assert.equal(rows[400].open,src[400].open)
  assert.equal(rows.at(-1).date,src[401].date)
  assert.deepEqual(await readStock(file,'600000',src[404].date),[])
  b.writeUInt32LE(9,pos+32)
  await writeFile(file,b)
  await assert.rejects(readStock(file,'601888',src[404].date),/范围/)
})

test('前复权按除权日逆序叠加派息、送转、配股，跳过未来事件和其他代码，价格不改原始值',()=>{
  const b = Buffer.alloc(8+70*5)
  b.writeUInt32LE(20260108,0)
  for (const [i,date,code,type] of [[0,20260102,'601888',3],[1,20260103,'601888',1],[2,20260104,'601888',2],
    [3,20260105,'601888',3],[4,20260102,'601887',3]]) {
    const p = 20+70*i
    b.writeUInt32LE(date,p-4)
    b.write(code,p)
    b[p+16]=1
    b[p+17]=type
    b[p+49]=1
    if (type===3) { b.writeFloatLE(4,p+41); b.writeFloatLE(5,p+45) }
    if (type===2) { b.writeFloatLE(2,p+21); b.writeFloatLE(9,p+25) }
  }
  const events = parseActions(b,'601888',20260101,20260104)
  assert.deepEqual(events.map(r=>r.date),[20260104,20260102])
  const bars = [20260101,20260102,20260104].map(date=>({date,open:14,close:15.4,high:16,low:13,vol:5000}))
  const adjusted = forwardAdjust(bars,events)
  assert.equal(adjusted[0].close,9.83)
  assert.equal(adjusted[1].close,14.33)
  assert.deepEqual(adjusted[2],bars[2])
  assert.equal(adjusted[0].vol,5000)
  assert.equal(bars[0].close,15.4)
  assert.equal(parseActions(b,'601888',20260101,20260109),null)
  assert.equal(parseActions(b.subarray(0,-1),'601888',20260101,20260104),null)
})

test('黄白线、砖值、KDJ 与评分共用口径，BBI、单针、MACD 和严格地量只使用当时数据',()=>{
  const bars = series(440)
  bars[438].vol = Math.min(...bars.slice(433,438).map(b=>b.vol))
  bars[439].vol = bars[438].vol-1
  const points = chartPoints(bars)
  assert.equal(points.length,300)
  const last = points.at(-1), prev = points.at(-2), t = indicators(bars)
  assert.equal(last.white,t.white)
  assert.equal(last.yellow,t.yellow)
  assert.equal(last.j,t.j)
  assert.equal(last.j,3*last.k-2*last.d)
  assert.equal(last.brick,t.bricks.at(-1))
  assert.ok(points.some(b=>b.reversal && b.brick>b.prevBrick))
  assert.ok(points.some(b=>b.cross===1))
  assert.ok(points.some(b=>b.cross===-1))
  assert.equal(last.macd,2*(last.dif-last.dea))
  assert.equal(last.dea, prev.dea+(last.dif-prev.dea)*0.2)
  assert.equal(last.ground,true)
  assert.equal(prev.ground,false)
  const mean = n=>bars.slice(-n).reduce((s,r)=>s+r.close,0)/n
  assert.equal(last.bbi,(mean(3)+mean(6)+mean(12)+mean(24))/4)
  for(const [n,key] of [[3,'short'],[21,'long']]){
    const window = bars.slice(-n)
    const low = Math.min(...window.map(r=>r.low)), high = Math.max(...window.map(r=>r.close))
    assert.ok(Math.abs(100*(last.close-low)/(high-low)-last[key])<1e-9)
  }
  assert.deepEqual(prev,chartPoints(bars.slice(0,-1)).at(-1))
})

test('末日开盘价还原蜡烛实体，六个面板共用的末日位置与价格轴留有间距',()=>{
  const points = chartPoints(series(300))
  const last = points.at(-1)
  last.open = last.high
  for (const n of [60,150,250,300]) {
    const plot = layout(points.slice(-n), 1066, 620)
    const [price, volume] = plot.panels
    const body = price.paths.find(path => path.fill === color.cyan)
    assert.ok(body && body.d.includes('Z'))
    assert.ok(volume.paths.some(path => path.fill === color.cyan))
    assert.ok(plot.right - (plot.x(n-1) + plot.step / 2) >= 15)
    assert.equal(plot.dates.at(-1).x, plot.x(n-1))
    assert.equal(plot.dates.at(-1).label, last.date)
  }
})

test('旧缓存只补本地连续收盘，不编造开盘价，平价和短历史图形不含无效坐标',async t=>{
  const dir = await mkdtemp(join(tmpdir(),'b1-kline-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await mkdir(join(dir,'market'))
  const raw = [{date:20260105,open:9,close:9,high:9,low:9,vol:100}]
  const date='2026-01-06'
  await writeFile(join(dir,date+'.json'),JSON.stringify({date,closingBrief:{review:{date:'2026-01-05'}}}))
  await writeFile(join(dir,'market',date+'.json'),JSON.stringify({date,bars:{601888:[10,11,9,500,5000]}}))
  await extendBars(raw,dir,'601888',20260105)
  assert.equal(raw.length,1)
  await extendBars(raw,dir,'601888',20260106)
  assert.equal(raw[1].open,undefined)
  const fresh = raw.slice(0,1)
  await writeFile(join(dir,'market',date+'.json'),JSON.stringify({date,bars:{601888:[10,11,9,500,5000]},opens:{601888:9.5}}))
  await extendBars(fresh,dir,'601888',20260106)
  assert.equal(fresh[1].open,9.5)
  const points = chartPoints(raw)
  assert.equal(points[0].short,null)
  assert.equal(points[0].j,null)
  assert.equal(points[1].yellow,null)
  for(const src of [points.slice(0,1),points,chartPoints(series(500))]){
    const plot=layout(src,1200,590)
    assert.equal(plot.panels.length,6)
    for (const p of plot.panels) for(const line of p.paths) assert.doesNotMatch(line.d,/undefined|NaN|Infinity/)
  }
})

test('K 线只读接口校验代码、日期、模式，复权不可用时明确回退，不返回内部路径',async()=>{
  const now = new Date('2026-01-05T14:30:00+08:00')
  const query = {date:'2025-12-31',code:'601888',mode:'qfq'}
  const skip = async()=>assert.fail('无效参数不应触发本地读取')
  for(const patch of [{code:'../abc'},{date:'2025-02-29'},{date:'2026-01-05'},{mode:'abc'}])
    assert.equal((await getChart({...query,...patch},skip,now)).status,400)
  assert.equal((await getChart(query,async()=>({bars:[]}),now)).status,404)
  const {body} = await getChart(query,async()=>({bars:series(125),tags:[],actions:null}),now)
  assert.equal(body.mode,'raw')
  const route = createB1Routes(undefined,undefined,async()=>{throw Error('file secret')}).find(r=>r.path==='/api/b1/kline')
  assert.equal(route.method,'GET')
  const res={writeHead(status){this.status=status}, end(s){this.body=JSON.parse(s)}}
  await route.handler({},res,{requestUrl:new URL('http://localhost/api/b1/kline')})
  assert.equal(res.status,503)
  assert.doesNotMatch(res.body.error,/secret/)
})
