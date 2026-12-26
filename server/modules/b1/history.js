'use strict'
const { mkdir, readFile, writeFile, rename, rm } = require('node:fs/promises')
const { join } = require('node:path')
const { ROOT } = require('../../config')
const { iso, HISTORY_SESSIONS, INDICATOR_BARS } = require('./repository')
const { scan } = require('./service')
const directory = join(ROOT, 'run', 'b1')
const filename = 'snapshots.json'
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })

// 只截取截至入选日的价格和成交量。保留独立的股本、行业版本日期。
function atSession(series, date) {
  const result = new Map()
  for (const [code, bars] of series) {
    const end = bars.findLastIndex(b => b.date === date)
    if (end >= 0) result.set(code, bars.slice(Math.max(0, end + 1 - INDICATOR_BARS), end + 1))
  }
  return result
}

function capture(market, date, now) {
  const { factorScores, sumComplete } = require('../../../src/views/b1-scoring.ts')
  const stocks = atSession(market.stocks, date)
  const boards = atSession(market.boards, date)
  const snapshot = scan({ ...market, stocks, boards, date })
  if (snapshot.checked < market.byCode.size * 0.9) throw Error('B1 快照可筛股票覆盖不足')
  for (const row of snapshot.rows) {
    row.scores = factorScores(row.values)
    row.total = row.reason ? null : sumComplete(row.scores)
  }
  const backfilled = snapshot.date !== day.format(now)
  return { ...snapshot, backfilled, savedAt: new Date(now).toISOString() }
}

function rollHistory(market, previous, now = Date.now()) {
  const dates = market.boards.get('BK0500')?.slice(-HISTORY_SESSIONS).reverse().map(b => b.date)
  if (dates?.length !== HISTORY_SESSIONS || dates[0] !== market.date ||
      dates.some((d, i) => i > 0 && d >= dates[i - 1])) throw Error('最近 ' + HISTORY_SESSIONS + ' 个交易日不完整')
  const asOf = iso(market.date)
  if (previous[0]?.date > asOf) throw Error('行情回退，保留已有快照')
  if (previous.length === dates.length && dates.every((date, i) => iso(date) === previous[i].date)) return null
  const oldest = iso(dates.at(-1))
  const retained = new Set(dates.map(iso))
  if (previous.some(s => s.date >= oldest && !retained.has(s.date))) throw Error('交易日缺失，保留已有快照')
  const byDate = new Map(previous.map(s => [s.date, s]))
  return dates.map(date => {
    const saved = byDate.get(iso(date)) ?? capture(market, date, now)
    // 冻结入选结果，只更新跟踪价格和收益。最新未入选的股票也要计算。
    const rows = saved.rows.map(row => {
      const bar = market.stocks.get(row.code)?.at(-1)
      const latestClose = bar?.date === market.date ? bar.close : null
      const cost = Math.round(row.close * 100)
      const changePct = latestClose === null ? null : (Math.round(latestClose * 100) - cost) * 100 / cost
      return { ...row, latestClose, changePct }
    })
    return { ...saved, asOf, rows }
  })
}

function validate(days, allowLegacy = false) {
  // 原有五日文件只在读取时兼容，新文件必须完整覆盖整个窗口。
  if (!Array.isArray(days) || (days.length !== HISTORY_SESSIONS && !(allowLegacy && days.length === 5)) || days.some((entry, i) =>
    !/^\d{4}-\d{2}-\d{2}$/.test(entry.date) || entry.asOf !== days[0].date ||
    (i > 0 && days[i - 1].date <= entry.date) || !Array.isArray(entry.rows) ||
    new Set(entry.rows.map(r => r.code)).size !== entry.rows.length ||
    entry.rows.some(r => !/^\d{6}$/.test(r.code) || !(r.close > 0) || !r.values || r.scores?.length !== 5)
  )) throw Error('B1 快照文件校验失败')
  return days
}

async function readHistory(dir = directory) {
  try {
    const saved = JSON.parse(await readFile(join(dir, filename), 'utf8'))
    if (saved.version !== 1) throw Error('B1 快照版本不支持')
    return validate(saved.days, true)
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

async function updateHistory(market, dir = directory, now = Date.now()) {
  const days = rollHistory(market, await readHistory(dir), now)
  if (!days) return { date: iso(market.date), updated: false }
  validate(days)
  await mkdir(dir, { recursive: true })
  const temp = join(dir, filename + '.' + process.pid + '.tmp')
  try {
    await writeFile(temp, JSON.stringify({ version: 1, days }), { flush: true })
    await rename(temp, join(dir, filename))
  } finally {
    await rm(temp, { force: true })
  }
  return { date: days[0].date, updated: true }
}
module.exports = { atSession, readHistory, updateHistory, rollHistory }
