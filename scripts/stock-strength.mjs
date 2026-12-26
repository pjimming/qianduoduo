// End-of-day popularity and return rankings. Public market data only.
import { copyFile, constants, mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { closingBrief, compactOverlap, overlapChanges } from './stock-strength-brief.mjs'
import { createStockStrengthService } from '../server/modules/stock-strength/service.js'
export { closingBrief }
import snapshot from '../lib/stock-strength-snapshot.js'
import { dailyHistory } from './eastmoney-market.mjs'

const output = fileURLToPath(new URL('../run/stock-strength/', import.meta.url))
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })
const mean = values => values.reduce((a, b) => a + b, 0) / values.length
const idOrder = (a, b) => a.code.localeCompare(b.code)
const windows = ['r5', 'r20']
const top = (rows, key) => [...rows].sort((a, b) => b[key] - a[key] || idOrder(a, b))
const change = (now, before) => now.filter(code => !before.includes(code))
const counts = rows => rows.map(x => x.code)

async function get(url, parse, text = false) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(12000), redirect: 'error',
        headers: url.includes('.eastmoney.com/') ? { Referer: 'https://quote.eastmoney.com/center/boardlist.html' } : {}
      })
      if (!res.ok) throw Error('HTTP ' + res.status)
      return parse(text ? new TextDecoder('gbk').decode(await res.arrayBuffer()) : (await res.json()).data)
    } catch (error) {
      if (attempt === 3) throw Error([new URL(url).hostname, error.message, error.cause?.message].filter(Boolean).join(' '))
      await wait([2500, 9000, 25000][attempt])
    }
  }
}

const previousMonth = month => new Date(Date.parse(month + '-01') - 86400000).toISOString().slice(0, 7)
const monthDays = (month, end, read) => read('https://www.szse.cn/api/report/exchange/onepersistenthour/monthList?month=' + month,
  rows => rows.filter(x => x.jyrq.startsWith(month) && x.jyrq <= end))

export async function recentSessions(date, read = get) {
  const dates = new Set()
  let month = date.slice(0, 7)
  for (let i = 0; i < 3 && dates.size < 30; i++, month = previousMonth(month)) {
    const rows = await monthDays(month, date, read)
    if (!rows.length) throw Error('深交所日历缺少 ' + month)
    for (const row of rows) {
      if (String(row.jybz) === '1' && /^\d{4}-\d{2}-\d{2}$/.test(row.jyrq)) dates.add(row.jyrq)
    }
  }
  const sessions = [...dates].sort().slice(-30)
  if (sessions.length !== 30 || sessions.at(-1) !== date) throw Error('深交所近30个交易日不完整')
  return sessions
}

export async function tradingDate(today, preview, read = get) {
  if (!preview && [0, 6].includes(new Date(today + 'T00:00:00Z').getUTCDay())) return null
  let month = today.slice(0, 7)
  for (let i = 0; i < 2; i++) {
    const dates = await monthDays(month, today, read)
    if (!i && !dates.some(x => x.jyrq === today && ['0', '1'].includes(String(x.jybz)))) {
      throw Error('深交所日历缺少 ' + today)
    }
    const date = dates.filter(x => String(x.jybz) === '1').map(x => x.jyrq).sort().at(-1)
    if (!preview) return date === today ? today : null
    if (date) return date
    month = previousMonth(month)
  }
  throw Error('未找到最近交易日')
}

export function eligibleBoard(b, date) {
  return b.date === date && /^BK\d+$/.test(b.code) && b.members.length > 0 &&
    Number.isFinite(b.r1) && windows.some(key => Number.isFinite(b[key]))
}

const isShare = code => /^(?:[036]\d{5}|92\d{4})$/.test(code)
const asPct = (now, base) => +((now / base - 1) * 100).toFixed(2)

// Same public V43 daily-bar layout as backtest-dividend-low-vol.mjs.
// Read only public market files, never client account or watchlist files.
function dailyData(buf) {
  const start = buf.length - buf.readUInt32LE(12) * 16000
  const size = buf.readUInt32LE(8)
  if (start !== 48 + 20000 * 516 || size > 20000 || buf.readUInt32LE(16) !== 400 ||
    buf.readUInt16LE(30) !== 40) throw Error('日线格式变更')
  const directory = new Map()
  for (let i = 0; i < size; i++) {
    const pos = 48 + 516 * i
    directory.set(buf.toString('ascii', pos, pos + 6), pos)
  }
  return code => {
    const pos = directory.get(code)
    if (pos == null) return []
    const count = buf.readUInt32LE(pos + 24)
    if (count > 122 * 400) throw Error('无效的日线记录数')
    const bars = []
    for (let i = Math.max(count - 30, 0); i < count; i++) {
      const block = buf.readUInt32LE(pos + 28 + 4 * Math.floor(i / 400))
      const p = start + block * 16000 + (i % 400) * 40
      const date = String(buf.readUInt32LE(p)).replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3')
      const price = field => +buf.readFloatLE(p + field).toFixed(2)
      bars.push({ date, close: price(12), high: price(16), low: price(20),
        vol: Number(buf.readBigUInt64LE(p + 24)), cash: buf.readDoubleLE(p + 32) })
    }
    return bars
  }
}

export function boardQuotes(buf, membership, date) {
  return boardHistory(dailyData(buf), membership, date)
}

function boardHistory(daily, membership, date) {
  const rows = []
  for (const line of membership.split(/\r?\n/)) {
    const [, key, , type, , name, list] = line.split(';')
    const category = snapshot.boardCategory(type)
    if (!category) continue
    // Eastmoney industry and concept indices. Type 4 contains style and trading baskets.
    const code = key.slice(3)
    const bars = daily(code)
    const bar = n => bars.at(-n - 1)
    const last = bar(0)
    if (bars.length < 6 || last.date !== date) continue
    const members = [...new Set(list.split(',').map(x => x.slice(2)).filter(isShare))]
    rows.push({ date, name, code, category, market: 90, members, price: last.close, amount: last.cash,
      cashRatio: last.cash / mean([1, 2, 3, 4, 5].map(n => bar(n).cash)),
      r1: asPct(last.close, bar(1).close), r5: asPct(last.close, bar(5).close), r20: bar(20) ? asPct(last.close, bar(20).close) : null })
  }
  return rows
}

const marketRoot = 'D:/dfcf/data'
async function localBoards(date, history) {
  const file = join(marketRoot, 'hs_bk_crc_data_new.dat')
  const mtime = day.format((await stat(file)).mtime)
  if (mtime !== date) throw Error('成分表日期不匹配')
  const membership = new TextDecoder('gbk').decode(await readFile(file))
  const daily = history ?? dailyData(await readFile(join(marketRoot, 'BANKUAI/DayData_BK_V43.dat')))
  const rows = boardHistory(daily, membership, date)
  const count = membership.split(/\r?\n/)
    .filter(line => snapshot.boardCategory(line.split(';')[3])).length
  if (count < 100 || rows.length < count * 0.95) throw Error('本地板块尚未更新')
  return rows.filter(b => eligibleBoard(b, date))
}

const symbol = c => (c[0] === '6' ? 'sh' : c[0] === '9' ? 'bj' : 'sz') + c

// Count each security once and allow for suspended securities.
export function checkDownloadedShares(date, boards, daily) {
  const codes = new Set(boards.flatMap(b => b.members))
  return ['上海', '深圳', '北京'].map((name, i) => {
    const group = [...codes].filter(c => (c.startsWith('6') ? 0 : c.startsWith('92') ? 2 : 1) === i)
    const current = group.filter(code => {
      const last = daily({ code, market: i === 0 ? 1 : 0 }).at(-1)
      return last?.date === date && last.close > 0 && last.vol > 0 && last.cash > 0
    }).length
    if (!group.length || current < group.length * 0.95) {
      throw Error(name + '个股日线覆盖不足 ' + current + '/' + group.length + '，日期 ' + date)
    }
    return name + ' ' + current + '/' + group.length
  })
}

export async function downloadedMarket(date) {
  try {
    const sessions = await recentSessions(date)
    const history = await dailyHistory(sessions, marketRoot)
    const boards = await localBoards(date, history)
    const daily = row => history(row.code)
    const coverage = checkDownloadedShares(date, boards, daily)
    return { boards, daily, coverage, previousSession: sessions.at(-2), sessions20: sessions.slice(-20) }
  } catch (error) {
    throw Error('东方财富盘后数据更新或校验失败。' + error.message)
  }
}

const hotURL = 'https://dq.10jqka.com.cn/fuyao/hot_list_data/out/hot_list/v1/stock?stock_type=a&type=day&list_type=normal'

export async function hotRanking(date, request = fetch) {
  try {
    const response = await request(hotURL, { signal: AbortSignal.timeout(12000), redirect: 'error', cache: 'no-store' })
    if (!response.ok) throw Error('HTTP ' + response.status)
    // The feed is live-only. Never assign today's list to an earlier session.
    const time = Date.parse(response.headers.get('date'))
    if (!Number.isFinite(time) || day.format(time) !== date || time < Date.parse(date + 'T15:00:00+08:00')) {
      throw Error('响应日期不符或未收盘')
    }
    const payload = await response.json()
    const rows = payload?.data?.stock_list
    if (payload.status_code !== 0 || !Array.isArray(rows) || rows.length < 100) throw Error('不足100名')
    const list = rows.slice(0, 100).map((x, i) => {
      if (x.order !== i + 1 || !isShare(x.code) || typeof x.name !== 'string' || !x.name.trim()) throw Error('名次或股票信息不完整')
      const tags = x.tag?.concept_tag
      return { rank: x.order, code: x.code, name: x.name, tags: Array.isArray(tags)
        ? [...new Set(tags.filter(t => typeof t === 'string' && t.trim()))] : [] }
    })
    if (new Set(counts(list)).size !== 100) throw Error('存在重复代码')
    return { asOf: new Date(time).toISOString(), list }
  } catch (error) {
    throw Error('同花顺日榜获取失败。' + error.message)
  }
}

export function popularTags(list) {
  const totals = new Map()
  for (const item of list) for (const tag of item.tags) totals.set(tag, (totals.get(tag) ?? 0) + 1)
  return [...totals].sort((a, b) => b[1] - a[1]).slice(0, 5)
}

export function parseShares(text, date) {
  const rows = []
  for (const line of text.split(';')) {
    const v = line.split('~')
    if (!isShare(v[2]) || !v[30]?.startsWith(date.replaceAll('-', '')) || !(+v[6] > 0)) continue
    const field = i => v[i]?.trim() && Number.isFinite(+v[i]) ? +v[i] : null
    if (!v[1] || !(field(3) > 0) || field(32) === null || (field(63) === null && field(70) === null)) continue
    rows.push({ date, code: v[2], name: v[1], market: v[2].startsWith('6') ? 1 : 0,
      price: +v[3], r1: +v[32], r5: field(63), r20: field(70), amount: +v[37] * 10000 })
  }
  return rows
}

async function shares(codes, cache, date) {
  const missing = [...codes].filter(c => !cache.has(c))
  for (let i = 0; i < missing.length; i += 50) {
    const batch = missing.slice(i, i + 50)
    const symbols = batch.map(symbol)
    const rows = await get('https://qt.gtimg.cn/q=' + symbols.join(','), text => {
      const result = parseShares(text, date)
      if (text.split(';').length <= batch.length || result.some(row => !batch.includes(row.code))) throw Error('腾讯行情缺页')
      return result
    }, true)
    for (const r of rows) cache.set(r.code, r)
    await wait(350)
  }
  return [...codes].map(c => cache.get(c)).filter(Boolean)
}

export function rankedBoards(all) {
  const selected = new Map()
  // Check coverage on the full feed first. Rank only by distinct A-share membership,
  // independent of suspensions and the number of quotes with a 20-day history.
  const eligible = all.filter(b => new Set(b.members.filter(isShare)).size >= snapshot.minBoardMembers)
  for (const key of windows) {
    const leaders = top(eligible.filter(b => Number.isFinite(b[key])), key).slice(0, 5)
    if (leaders.length !== 5) throw Error(key.slice(1) + '日成分股达标的可核实板块不足5个')
    leaders.forEach((b, i) => {
      if (!selected.has(b.code)) selected.set(b.code, { ...b })
      selected.get(b.code)['rank' + key.slice(1)] = i + 1
    })
  }
  return [...selected.values()]
}

export function shortlist(boards, onRanked) {
  const pool = new Map()
  for (const board of boards) {
    for (const key of windows) {
      const ranked = top(board.live.filter(x => Number.isFinite(x[key])), key)
      onRanked?.(board, +key.slice(1), ranked)
      for (const [index, x] of ranked.slice(0, 20).entries()) {
        if (!pool.has(x.code)) pool.set(x.code, { ...x, hits: [] })
        pool.get(x.code).hits.push({ board: board.code, name: board.name, days: +key.slice(1), rank: index + 1 })
      }
    }
  }
  return [...pool.values()]
}

// Capture the previous entries outside today's cut without adding them to the pool.
export function rankWithHistory(boards, previous) {
  const prior = previous?.version === 2 ? previous.stocks : []
  const outsideRanks = []
  const stocks = shortlist(boards, (board, days, ranked) => {
    const ranks = new Map(ranked.map((s, i) => [s.code, i + 1]))
    for (const { code, hits } of prior) {
      if (!hits.some(h => h.board === board.code && h.days === days)) continue
      const rank = ranks.get(code)
      if (rank <= 20) continue
      outsideRanks.push({ code, board: board.code, days, rank: rank ?? null,
        ...(!rank && { reason: board.members.includes(code) ? '无有效排名' : '已不在成分表' }) })
    }
  })
  return { stocks, outsideRanks }
}

export function compare(now, prior) {
  if (!snapshot.sameRules(now, prior)) return { baseline: true }
  const result = { since: prior.date }
  for (const key of ['boards', 'stocks']) {
    const a = counts(now[key])
    const b = counts(prior[key])
    result[key] = { added: change(a, b), removed: prior[key].filter(x => !a.includes(x.code)).map(x => x.name + '(' + x.code + ')') }
  }
  return result
}

export async function scan(date, downloaded, readHot = hotRanking, readShares = shares, previous) {
  const hot = await readHot(date)
  const selected = rankedBoards(downloaded.boards)
  const cache = new Map()
  for (const b of selected) {
    b.live = await readShares(new Set(b.members), cache, date)
    const quoted = new Map(b.live.map(s => [s.code, s]))
    for (const code of b.members) {
      const bars = downloaded.daily({ code })
      const last = bars.at(-1)
      if (last?.date !== date || !(last.vol > 0)) continue
      const row = quoted.get(code)
      if (!row || Math.abs(row.price - last.close) > 0.015 ||
          windows.some(k => bars.length > Number(k.slice(1)) && !Number.isFinite(row[k]))) {
        throw Error('成分行情不完整或价格不符 ' + b.code + ' ' + code)
      }
    }
    b.available = windows.map(k => b.live.filter(s => Number.isFinite(s[k])).length)
    if (!b.live.length) throw Error('无可核实成分行情 ' + b.code)
  }
  const rules = { version: 2, minBoardMembers: snapshot.minBoardMembers }
  const { stocks, outsideRanks } = rankWithHistory(selected, snapshot.sameRules(rules, previous) ? previous : undefined)
  for (const stock of stocks) {
    Object.assign(stock, snapshot.highWindow(stock, downloaded.daily(stock), downloaded.sessions20))
  }
  const boards = selected.map(({ members, live, ...b }) => ({
    ...b, size: members.length, trading: live.length, up: live.filter(x => x.r1 > 0).length,
    strong: stocks.filter(x => x.hits.some(h => h.board === b.code)).length
  }))
  const checked = new Set(selected.flatMap(b => counts(b.live))).size
  return { ...rules, date, hot, boards, stocks, outsideRanks, checked, source: '同花顺日榜、东方财富盘后行情、腾讯行情' }
}

export function summary(report) {
  const { date, boards, stocks, closingBrief: brief } = report
  const lines = [date + '｜主线板块 ' + boards.length + ' 个，强势股 ' + stocks.length + ' 只']
  if (brief) {
    lines.push(brief.headline, brief.sections[0].text)
    const { continuity, review, watch } = brief
    if (continuity) lines.push('主线持续性｜' + continuity.analysis)
    if (review) lines.push('上期复盘｜' + (review.note ?? review.conclusion))
    if (watch) lines.push('下期观察｜' + watch[0])
  }
  lines.push('数据源：' + report.source + '。完整名单与变化见 ' + join(output, date + '.json'))
  return lines.join('\n')
}

export async function screenDate(now, preview, read) {
  const today = day.format(now)
  const date = await tradingDate(today, preview, read)
  if (date === today && now < Date.parse(date + 'T15:00:00+08:00')) throw Error('尚未收盘')
  return { date, today }
}

async function main() {
  const preview = process.argv.includes('--preview')
  const { date, today } = await screenDate(Date.now(), preview)
  if (!date) return console.log('CLOSED ' + today)
  if (preview && date !== today) {
    const saved = JSON.parse(await readFile(join(output, date + '.json'), 'utf8'))
    if (saved.version !== 2) throw Error('历史快照不含同花顺日榜')
    return console.log(summary(saved))
  }
  const downloaded = await downloadedMarket(date)
  if (downloaded) console.error('东方财富盘后日线已核验 ' + date + ' ' + downloaded.coverage.join('、'))
  await mkdir(output, { recursive: true })
  const file = join(output, date + '.json')
  const files = (await readdir(output)).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort()
  const read = async path => JSON.parse(await readFile(path, 'utf8'))
  const existing = files.includes(date + '.json') && await read(file)
  const reuse = existing?.version === 2 && existing.minBoardMembers === snapshot.minBoardMembers
  if (reuse && !snapshot.validSnapshot(existing, date)) throw Error('排名快照校验未通过')
  if (reuse && existing.closingBrief?.review) {
    if (existing.closingBrief.review.date !== downloaded.previousSession) throw Error('复盘日期与交易日历不符')
    return console.log(summary(existing))
  }
  const prior = reuse ? existing.delta.since : files.filter(f => f < date + '.json').at(-1)?.slice(0, 10)
  const previous = prior && await read(join(output, prior + '.json'))
  if (previous && !snapshot.validSnapshot(previous, prior)) throw Error('上期快照不完整')
  const report = reuse ? existing : await scan(date, downloaded, hotRanking, shares, previous)
  if (!reuse) report.delta = compare(report, previous)
  if (!snapshot.validSnapshot(report, date)) throw Error('排名快照校验未通过')
  report.closingBrief ??= closingBrief(report, previous)
  if (report.closingBrief) {
    report.closingBrief.review = { date: downloaded.previousSession, items: [], note: '等待核对上个交易日的判断。' }
    const priorReport = report.delta.baseline ? undefined : await createStockStrengthService(output).daily(prior)
    const overlap = overlapChanges(report, priorReport)
    report.closingBrief.overlap = compactOverlap(overlap, overlap.note ??
      ('持续入选的' + overlap.kept.length + '只中，上涨家数由' + overlap.priorUp + '变为' + overlap.currentUp + '。'))
  }
  if (!snapshot.validSnapshot(report, date)) throw Error('收盘简报校验未通过')
  if (preview) return console.log(summary(report))
  if (existing && !reuse) {
    await mkdir(join(output, 'legacy'), { recursive: true })
    await copyFile(file, join(output, 'legacy', date + '.before-members-' + Date.now() + '.json'), constants.COPYFILE_EXCL)
  }
  const temp = file + '.' + process.pid + '.tmp'
  await writeFile(temp, JSON.stringify(report, null, 2) + '\n')
  await rename(temp, file)
  console.log(summary(report))
}

if (import.meta.main) main().catch(error => {
  console.error('行情未核实，本次不发布名单。' + error.message)
  process.exitCode = 1
})
