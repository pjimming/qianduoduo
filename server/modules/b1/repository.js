'use strict'
const { readFileSync, statSync, readdirSync } = require('node:fs')
const { join } = require('node:path')
const { ROOT } = require('../../config')
const gbk = new TextDecoder('gbk')
const share = /^(?:60|68|00|30|92)\d{4}$/
const iso = n => String(n).replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3')
const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })
const HISTORY_SESSIONS = 30
const INDICATOR_BARS = 300

function checkSnapshotDate(value, date, today) {
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== value ||
      value < date || value > today) throw Error('东财股本或成分表日期异常，请更新本地数据')
}

// V43 目录以 400 根日线为一块。单股图表和全市场筛选共用同一种解码。
function dayLayout(buf, length = buf.length) {
  const count = buf.readUInt32LE(8)
  const base = length - buf.readUInt32LE(12) * 16000
  if (base !== 48 + 20000 * 516 || count > 20000 || buf.readUInt32LE(16) !== 400 ||
      buf.readUInt16LE(30) !== 40) throw Error('东财日线格式不符')
  return { count, base }
}

function appendDay(bars, buf, p, before) {
  const date = buf.readUInt32LE(p)
  if (date >= before) return
  const price = offset => Math.round(buf.readFloatLE(p + offset) * 100) / 100
  const close = price(12), high = price(16), low = price(20), vol = Number(buf.readBigUInt64LE(p + 24))
  if (!(low > 0 && low <= close && close <= high && Number.isFinite(high) &&
      Number.isSafeInteger(vol) && vol > 0 && date > (bars.at(-1)?.date ?? 0))) {
    bars.length = 0
    return
  }
  const open = price(8)
  bars.push({ date, close, high, low, vol, ...(open >= low && open <= high ? { open } : {}) })
}

function readBars(buf, wanted, before = Infinity, limit = INDICATOR_BARS) {
  const { count, base } = dayLayout(buf)
  const series = new Map()
  for (let i = 0; i < count; i++) {
    const pos = 48 + i * 516
    const code = buf.toString('ascii', pos, pos + 6)
    if (!wanted(code)) continue
    const n = buf.readUInt32LE(pos + 24)
    if (!n || n > 122 * 400) continue
    const bars = []
    for (let k = Math.max(0, n - limit); k < n; k++) {
      const block = buf.readUInt32LE(pos + 28 + Math.floor(k / 400) * 4)
      const p = base + block * 16000 + k % 400 * 40
      appendDay(bars, buf, p, before)
    }
    if (bars.length) series.set(code, bars)
  }
  return series
}

// 行情只取本机东财 day64 解码缓存。已完成的收盘任务提供相邻交易日，避免跨缺口拼接。
function appendCachedSessions({ dir, boards, stocks, byCode, before, limit }) {
  let date = boards.get('BK0500').at(-1).date
  let files
  try {
    files = readdirSync(dir)
  } catch (error) {
    if (error.code === 'ENOENT') return date
    throw error
  }
  const read = file => JSON.parse(readFileSync(file, 'utf8'))
  for (const file of files.filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort()) {
    const stamp = file.slice(0, 10)
    const next = Number(stamp.replaceAll('-', ''))
    if (next <= date || next >= before) continue
    const report = read(join(dir, file))
    if (report.date !== stamp || report.closingBrief?.review?.date !== iso(date)) {
      throw Error('东财缓存交易日不连续，等待客户端同步日线')
    }
    const cached = read(join(dir, 'market', file))
    if (cached.date !== stamp || !cached.bars) throw Error('东财缓存日期不符')
    const valid = code => {
      const row = cached.bars[code]
      if (row === undefined) return false
      if (!Array.isArray(row) || row.length !== 5 || !row.every(v => Number.isFinite(v) && v > 0) ||
          row[0] < row[2] || row[0] > row[1] || !Number.isSafeInteger(row[3])) {
        throw Error('东财缓存行情异常')
      }
      return true
    }
    const groups = [[], [], []]
    for (const code of byCode.keys()) groups[code.startsWith('6') ? 0 : code.startsWith('92') ? 2 : 1].push(code)
    if (![...boards.keys()].every(valid) || groups.some(codes => !codes.length ||
        codes.filter(valid).length < codes.length * 0.95)) throw Error('东财缓存行情覆盖不足')
    for (const series of [boards, stocks]) {
      for (const [code, bars] of series) {
        if (!valid(code) || bars.at(-1).date >= next) continue
        const [close, high, low, vol] = cached.bars[code]
        const open = cached.opens?.[code]
        bars.push({ date: next, close, high, low, vol,
          ...(Number.isFinite(open) && open >= low && open <= high ? { open } : {}) })
        if (bars.length > limit) bars.shift()
      }
    }
    date = next
  }
  return date
}

function loadMarket(root = 'D:/dfcf/data', archive = false, dir = join(ROOT, 'run', 'stock-strength')) {
  const read = file => readFileSync(join(root, file))
  const now = new Date()
  const today = calendar.format(now)
  const cutoff = archive ? 16 : 15
  const before = Number(today.replaceAll('-', '')) + Number((now.getUTCHours() + 8) % 24 >= cutoff)
  const relation = read('IndustryBlockRelation.dat')
  const first = new Set()
  for (let i = 69; i + 9 <= relation.length; i += 9) {
    if (relation[i + 8] === 1) first.add(relation.toString('ascii', i, i + 6))
  }
  const byCode = new Map(), industries = new Map()
  for (const line of gbk.decode(read('hs_bk_crc_data_new.dat')).split(/\r?\n/)) {
    const [, key, , type, , name, list] = line.split(';')
    const id = key?.slice(3)
    if (id === 'BK0500' && name !== 'HS300_') throw Error('东财比较基准已变更')
    if (type !== '2' || !first.has(id)) continue
    const members = new Set(list.split(',').map(x => x.slice(2)).filter(x => share.test(x)))
    industries.set(id, { name, members })
    for (const code of members) byCode.set(code, id)
  }
  if (industries.size < 20 || byCode.size < 4000) throw Error('东财一级行业成分不完整')
  // 给最早一期留足指标日线，并预留可能尚未收盘的当日行情。
  const limit = archive ? INDICATOR_BARS + HISTORY_SESSIONS : INDICATOR_BARS
  const boards = readBars(read('BANKUAI/DayData_BK_V43.dat'), c => industries.has(c) || c === 'BK0500', before, limit)
  let date = boards.get('BK0500')?.at(-1)?.date
  if (!date) throw Error('缺少 HS300_ 板块日线')
  checkSnapshotDate(iso(date), iso(date), today)
  const memberDate = calendar.format(statSync(join(root, 'hs_bk_crc_data_new.dat')).mtime)
  const stocks = new Map(), names = new Map(), capital = new Map()
  for (const [market, file] of [[1, 'SHANGHAI/DayData_SH_V43.dat'], [0, 'SHENZHEN/DayData_SZ_V43.dat']]) {
    const rows = readBars(read(file), c => share.test(c) && Number(c.startsWith('6')) === market, before, limit)
    for (const [code, bars] of rows) stocks.set(code, bars)
    const list = read('StkQuoteListNsl/StkQuoteList_V10_' + market + '.dat')
    for (let i = 41; i + 48 <= list.length; i += 109) {
      const code = list.toString('ascii', i, i + 6)
      if (Number(code.startsWith('6')) === market) names.set(code, gbk.decode(list.subarray(i + 16, i + 48)).split('\0')[0])
    }
  }
  date = appendCachedSessions({ dir, boards, stocks, byCode, before, limit })
  checkSnapshotDate(iso(date), iso(date), today)
  checkSnapshotDate(memberDate, iso(date), today)
  for (const sh of [true, false]) {
    const rows = [...stocks].filter(([code]) => code.startsWith('6') === sh)
    const current = rows.filter(([, bars]) => bars.at(-1).date === date)
    if (current.length < 1000 || current.length < rows.length * .9) throw Error('沪深日线与板块日期不一致或覆盖不足')
  }
  // 保存历史时，停牌股仍需保留先前的日线。
  if (!archive) for (const [code, bars] of stocks) if (bars.at(-1).date !== date) stocks.delete(code)
  let capitalDate
  for (const market of ['hs', 'bjs']) {
    const fin = read('fullfinnew_' + market + '_V14.dat')
    // 开市前股本文件通常已滚到新交易日，日线仍为最近一次收盘。
    const stamp = iso(fin.readUInt32LE(0))
    checkSnapshotDate(stamp, iso(date), today)
    if ((capitalDate && capitalDate !== stamp) || (fin.length - 12) % 542) throw Error('东财股本文件未同步或格式变更')
    capitalDate = stamp
    for (let i = 20; i + 25 <= fin.length; i += 542) {
      const code = fin.toString('ascii', i, i + 6)
      const shares = fin.readDoubleLE(i + 17)
      if ((market === 'bjs') === code.startsWith('92') && fin[i + 16] === Number(code.startsWith('6')) &&
          Number.isSafeInteger(shares) && shares > 0) capital.set(code, shares)
    }
  }
  return { date, stocks, names, capital, boards, industries, byCode, memberDate, capitalDate }
}
module.exports = { loadMarket, readBars, iso, checkSnapshotDate, appendCachedSessions, HISTORY_SESSIONS, INDICATOR_BARS,
  dayLayout, appendDay }
