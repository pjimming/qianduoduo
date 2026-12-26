'use strict'
const { open, readFile, readdir } = require('node:fs/promises')
const { join } = require('node:path')
const { ROOT } = require('../../config')
const { dayLayout, appendDay, iso } = require('./repository')

async function readAt(file, offset, length) {
  const buffer = Buffer.alloc(length)
  const { bytesRead } = await file.read(buffer, 0, length, offset)
  if (bytesRead !== length) throw Error('日线读取不完整')
  return buffer
}

// 只读目录和该股票的末尾数据块，不为查看一只股票重新扫描全市场。
async function readStock(path, code, through) {
  const file = await open(path, 'r')
  try {
    const size = (await file.stat()).size
    const { count, base } = dayLayout(await readAt(file, 0, 48), size)
    const index = await readAt(file, 48, count * 516)
    for (let pos = 0; pos < index.length; pos += 516) {
      if (index.toString('ascii', pos, pos+6) !== code) continue
      const n = index.readUInt32LE(pos+24)
      if (!n || n > 122 * 400) return []
      const bars = []
      // 最多展示 300 根，前面保留均线预热和切换历史快照所需的余量。
      for (let block = Math.floor(Math.max(n-650, 0)/400); block*400 < n; block++) {
        const offset = base + index.readUInt32LE(pos+28+4*block)*16000
        if (offset + 16000 > size) throw Error('日线位置超出文件范围')
        const data = await readAt(file, offset, 16000)
        for (let i = 0; i < Math.min(400,n-block*400); i++)
          appendDay(bars, data, i*40, through+1)
      }
      return bars
    }
    return []
  } finally {
    await file.close()
  }
}

// V43 尚未同步时只接续本机已完成的连续收盘包。旧版缓存没有开盘价。
async function extendBars(bars, dir, code, through) {
  if (!bars.length || bars.at(-1).date >= through) return
  let date = iso(bars.at(-1).date)
  const files = await readdir(dir).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return []
  })
  for (const file of files.filter(f => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort()) {
    const stamp = file.slice(0,10)
    if (stamp <= date || stamp > iso(through)) continue
    const report = JSON.parse(await readFile(join(dir,file),'utf8'))
    if (report.date !== stamp || report.closingBrief?.review?.date !== date) break
    const cached = JSON.parse(await readFile(join(dir,'market',file),'utf8'))
    if (cached.date !== stamp || !cached.bars) break
    const row = cached.bars[code]
    if (row) {
      if (!Array.isArray(row) || row.length !== 5 || !row.every(v => Number.isFinite(v) && v > 0)) break
      const [close, high, low, vol] = row
      if (low > close || close > high || !Number.isSafeInteger(vol)) break
      const open = cached.opens?.[code]
      bars.push({date:Number(stamp.replaceAll('-','')),close,high,low,vol,
        ...(Number.isFinite(open) && open >= low && open <= high ? {open} : {})})
    }
    date = stamp
  }
}

// 东财沪深除权除息 V3。类型 3 为每十股派息和送转，类型 2 为配股，类型 1 增发不作分红。
function parseActions(buf, code, first, last) {
  if (buf.length < 78 || (buf.length-8)%70 !== 0 || buf.readUInt32LE(0) < last) return null
  const events = []
  const market = Number(code.startsWith('6'))
  for (let pos = 20; pos+50 <= buf.length; pos+=70) {
    const date = buf.readUInt32LE(pos-4)
    if (date <= first || date > last || buf[pos+16] !== market || buf.toString('ascii',pos,pos+6) !== code) continue
    const type = buf[pos+17]
    if (type === 1) continue
    if ((type !== 2 && type !== 3) || buf[pos+49] !== 1) return null
    const value = i => Number(buf.readFloatLE(pos+i).toFixed(5))
    const [cash, bonus, rights, price] = type === 3 ? [value(41),value(45),0,0] : [0,0,value(21),value(25)]
    if (![cash,bonus,rights,price].every(x => Number.isFinite(x) && x >= 0)) return null
    events.push({ date, cash, bonus, rights, price })
  }
  return events.sort((a,b) => b.date-a.date)
}

function readTags(data, code) {
  const key = (code.startsWith('6') ? '1.' : '0.') + code
  const groups = { 1: [], 2: [], 3: [] }
  for (const line of new TextDecoder('gbk').decode(data).split(/\r?\n/)) {
    if (!line.includes(key)) continue
    const [,,,kind,,name,members] = line.split(';')
    if (Object.hasOwn(groups,kind) && name && members?.split(',').includes(key)) groups[kind].push(name)
  }
  return [...groups[2].reverse(),...groups[1],...groups[3]]
}

async function readChartSource(code, through, adjusted, root = 'D:/dfcf/data', dir = join(ROOT,'run','stock-strength')) {
  const source = code.startsWith('6') ? 'SHANGHAI/DayData_SH_V43.dat' : 'SHENZHEN/DayData_SZ_V43.dat'
  const bars = await readStock(join(root,source), code, through)
  await extendBars(bars,dir,code,through)
  if (!bars.length) return { bars:[], tags:[], actions:null }
  const [tags, actions] = await Promise.all([
    readFile(join(root,'hs_bk_crc_data_new.dat')).then(buf => readTags(buf,code)).catch(() => []),
    adjusted ? readFile(join(root,'fin','full_cqcx_hs_V3.dat'))
      .then(buf => parseActions(buf,code,bars[0].date,bars.at(-1).date)).catch(() => null) : null,
  ])
  return {bars,tags,actions}
}

module.exports = { readChartSource, parseActions, readStock, extendBars }
