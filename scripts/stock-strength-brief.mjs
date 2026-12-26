import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { text } from 'node:stream/consumers'
import snapshot from '../lib/stock-strength-snapshot.js'
import { createStockStrengthService } from '../server/modules/stock-strength/service.js'

const up = rows => rows.filter(s => s.r1 > 0).length
const dual = rows => rows.filter(b => b.rank5 && b.rank20).length
const names = rows => rows.map(b => b.name).join('、')

function rankChange(before, after) {
  if (!before) return '未入榜 → 第 ' + after + ' 名'
  const diff = before - after
  const move = diff ? (diff > 0 ? '升' : '降') + ' ' + Math.abs(diff) + ' 位' : '持平'
  return '第 ' + before + ' 名 → 第 ' + after + ' 名（' + move + '）'
}

function memberDetails(stock, previous, report) {
  const prior = previous?.stocks.find(s => s.code === stock.code)
  const current = report.stocks.find(s => s.code === stock.code)
  const oldBoards = new Map(previous?.boards.map(b => [b.code, b]))
  const newBoards = new Map(report.boards.map(b => [b.code, b]))
  const hits = current?.hits ?? []
  const retained = new Set(hits.map(h => newBoards.get(h.board).category))
  const lostCategories = ['行业', '概念'].filter(type => !retained.has(type))
  const codes = new Set([...(prior?.hits ?? []), ...hits].map(h => h.board))
  const changes = []
  for (const code of codes) {
    const old = oldBoards.get(code)
    const board = newBoards.get(code)
    const label = b => b.category + ' · ' + (b.name ?? b.code)
    const heading = old && board && label(old) !== label(board)
      ? label(old) + ' → ' + label(board) : label(old ?? board)
    const periods = []
    for (const days of [5, 20]) {
      const same = h => h.board === code && h.days === days
      const before = prior?.hits.find(same)?.rank
      const after = hits.find(same)?.rank
      if (!before && !after) continue
      const prefix = days + ' 日 '
      if (after) {
        const outside = previous?.outsideRanks?.find(r => r.code === stock.code && same(r))
        let change = rankChange(before ?? outside?.rank, after)
        if (!previous) change = '第 ' + after + ' 名'
        else if (!old) change = '板块新进主线榜，本期第 ' + after + ' 名'
        else if (outside?.reason) change = outside.reason + ' → 第 ' + after + ' 名'
        periods.push(prefix + change)
      } else {
        const outside = report.outsideRanks?.find(r => r.code === stock.code && same(r))
        const reason = !board ? '板块退出主线榜，无本期排名' : outside?.reason ??
          (board.available?.[days === 5 ? 0 : 1] >= 20 ? '未进前 20' : '本期未入榜')
        periods.push(prefix + (outside?.rank ? rankChange(before, outside.rank) + '，跌出前 20'
          : '第 ' + before + ' 名 → ' + reason))
      }
    }
    changes.push(heading + '　' + periods.join('，'))
  }
  return { code: stock.code, name: current?.name ?? stock.name, changes,
    ...(lostCategories.length && { stillListed: !!current, lostCategories }) }
}

// Classify the two merged-period pools independently. Changes in the overall
// shortlist cannot tell us whether a stock gained or lost its second category.
export function overlapChanges(report, previous) {
  const current = snapshot.overlapStocks(report)
  const items = (rows, prior) => rows.map(s => memberDetails(s, prior, report))
  const matched = !!(report.currentCategories || previous?.currentCategories)
  if (!current) return { matched, note: '本期板块分类不完整，无法核对重合名单。' }
  if (report.delta.baseline) return { matched, current: items(current), note: '首期建立重合名单基线，暂无同规则上期。' }
  if (!snapshot.sameRules(report, previous) || previous.date !== report.delta.since) {
    throw Error('重合名单缺少同规则上期快照')
  }
  const before = snapshot.overlapStocks(previous)
  if (!before) return { matched, current: items(current), note: '上期板块分类不完整，仅列本期重合名单。' }
  const was = new Set(before.map(s => s.code))
  const now = new Set(current.map(s => s.code))
  const kept = current.filter(s => was.has(s.code))
  const oldKept = before.filter(s => now.has(s.code))
  return {
    matched, since: previous.date,
    added: items(current.filter(s => !was.has(s.code)), previous),
    kept: items(kept, previous),
    removed: items(before.filter(s => !now.has(s.code)), previous),
    priorUp: up(oldKept), currentUp: up(kept),
  }
}

export function overlapSummary(data) {
  const lines = []
  if (data.note) {
    lines.push(data.note)
    if (data.current) lines.push('本期重合 ' + data.current.length + ' 只 ' + (names(data.current) || '无'))
  } else {
    lines.push('对比 ' + data.since + '，重合 ' + (data.kept.length + data.added.length) + ' 只')
    lines.push('新增 ' + data.added.length + ' 只 ' + (names(data.added) || '无'))
    lines.push('持续 ' + data.kept.length + ' 只 ' + (names(data.kept) || '无'))
    lines.push('退出 ' + data.removed.length + ' 只 ' + (data.removed.map(s =>
      s.name + (s.stillListed ? '（仍在总榜）' : '（同时退出总榜）')).join('、') || '无'))
    for (const s of data.removed) {
      if (s.changes) lines.push(s.name + '（' + s.code + '）退出' + s.lostCategories.join('和') + '榜', ...s.changes)
    }
    if (data.kept.length) lines.push('持续入选股上涨家数 ' + data.priorUp + ' → ' + data.currentUp)
  }
  for (const [label, rows] of [['新增', data.added], ['持续', data.kept], ['本期', data.current]]) {
    for (const s of rows ?? []) {
      if (s.changes) lines.push(label + ' ' + s.name + '（' + s.code + '）', ...s.changes)
    }
  }
  if (data.matched) lines.push('缺失的历史板块类型按当前成分表匹配。')
  if (data.analysis) lines.push(data.analysis)
  return '行业与概念重合股｜' + lines.join('\n')
}

async function readOverlap(directory, date) {
  const service = createStockStrengthService(directory)
  const current = await service.daily(date)
  const previous = current.delta.baseline ? undefined : await service.daily(current.delta.since)
  return overlapChanges(current, previous)
}

// Compare the same codes separately from the rolling selection.
export function closingBrief(report, previous) {
  const { date, boards, stocks, delta } = report
  if (date < '2026-12-22') return undefined
  if (delta.baseline) {
    return { date, headline: '本期建立比较基线，暂无同口径上期数据', sections: [
      { label: '入榜范围', text: '两个周期合计 ' + boards.length + ' 个板块，去重后入榜 ' + stocks.length + ' 只股票。' },
      { label: '周期重合', text: '有 ' + dual(boards) + ' 个板块同时进入 5 日和 20 日前五。' },
      { label: '当日表现', text: '入榜股中 ' + up(stocks) + ' 只上涨。后续可对照连续入榜股，区分名单更替和个股涨跌。' },
    ] }
  }
  if (!snapshot.sameRules(report, previous) || previous.date !== delta.since) {
    throw Error('收盘简报缺少同规则上期快照')
  }
  const prior = new Map(previous.stocks.map(s => [s.code, s]))
  const kept = stocks.filter(s => prior.has(s.code))
  const before = kept.map(s => prior.get(s.code))
  const added = stocks.filter(s => !prior.has(s.code))
  const newBoards = new Set(delta.boards.added)
  const onlyNew = added.filter(s => s.hits.every(h => newBoards.has(h.board)))
  const from = up(before)
  const to = up(kept)
  const headline = kept.length
    ? '连续入榜的 ' + kept.length + ' 只股票中，上涨家数' + (from === to ? '维持在 ' + to + ' 家' : '从 ' + from + ' 家' + (to > from ? '增至 ' : '降至 ') + to + ' 家')
    : '两期个股名单完全更替，无法直接比较同一批股票的表现'
  const overlap = '双榜板块 ' + dual(previous.boards) + ' → ' + dual(boards) + ' 个。'
  const periods = [5, 20].map(days => {
    const key = 'rank' + days
    const entered = boards.filter(b => b[key] && !previous.boards.some(p => p.code === b.code && p[key]))
    const left = previous.boards.filter(p => p[key] && !boards.some(b => b.code === p.code && b[key]))
    return days + ' 日前五' + (entered.length ? '新进' + names(entered) + '，退出' + names(left) : '成员不变') + '。'
  })
  return { date, headline, sections: [
    { label: '同股对比', text: '对比 ' + previous.date + '，两期入榜股分别有 ' + up(previous.stocks) + '/' + previous.stocks.length + '、' + up(stocks) + '/' + stocks.length + ' 只上涨。' +
      (kept.length ? '固定样本后，' + kept.filter(s => prior.get(s.code).r1 > 0 && s.r1 < 0).length + ' 只由涨转跌，' + kept.filter(s => prior.get(s.code).r1 < 0 && s.r1 > 0).length + ' 只由跌转涨。' : '') },
    { label: '板块变化', text: overlap + periods.join('') },
    { label: '名单变化', text: '新增 ' + added.length + ' 只，移出 ' + delta.stocks.removed.length + ' 只。' +
      (onlyNew.length ? '其中 ' + onlyNew.length + ' 只新增股仅来自新入榜板块，当日上涨 ' + up(onlyNew) + ' 只。' : '') },
  ] }
}

async function buildReview(directory, date, input) {
  const empty = note => {
    if (!Array.isArray(input.results) || input.results.length || input.conclusion) throw Error('没有可复盘的上期判断')
    return { date, items: [], note }
  }
  let prior
  try {
    prior = JSON.parse(await readFile(join(directory, date + '.json'), 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return empty('上个交易日没有筛选快照，无法核对当时的判断。')
    throw error
  }
  if (!snapshot.validSnapshot(prior, date)) throw Error('上个交易日快照不完整')
  if (prior.version !== 2 || !prior.closingBrief) return empty('上个交易日没有同规则简报，暂无可复盘的判断。')
  const { watch, sections } = prior.closingBrief
  if (!watch) return empty('上期未设验证点。')
  if (!Array.isArray(input.results) || input.results.length !== watch.length) throw Error('须逐条复盘上期判断')
  const items = watch.map(point => {
    const result = input.results.find(row => row?.point === point)
    if (!result) throw Error('复盘与上期验证点不匹配')
    const { status, evidence, revision } = result
    return { point, status, evidence, ...(revision !== undefined && { revision }) }
  })
  return { date, judgment: sections[0].text, conclusion: input.conclusion, items }
}

// Detailed ranks are for analysis via --overlap, not the published brief.
export function compactOverlap(data, analysis) {
  const summary = { ...data, analysis }
  for (const key of ['current', 'added', 'kept', 'removed']) {
    if (!data[key]) continue
    summary[key] = data[key].map(({ code, name, stillListed }) =>
      key === 'removed' ? { code, name, stillListed } : { code, name })
  }
  return summary
}

// Only the local scheduled task edits the prose. Never accept ranking fields from stdin.
export async function saveBrief(directory, today, input) {
  const line = value => typeof value === 'string' && value.trim() && !/[\r\n\uFFFD]/.test(value)
  if (!snapshot.validDate(today) || input?.date !== today || !line(input.headline) ||
      !Array.isArray(input.sections) || input.sections.length !== 1 ||
      !line(input.sections[0]?.text)) {
    throw Error('收盘解读日期或正文无效')
  }
  const file = join(directory, today + '.json')
  const raw = await readFile(file, 'utf8')
  const report = JSON.parse(raw)
  if (!report.closingBrief || !snapshot.validSnapshot(report, today)) throw Error('当日榜单或简报未通过校验')
  const prior = report.closingBrief.review?.date
  if (!snapshot.validDate(prior) || prior >= today || input.reviewDate !== prior) throw Error('上个交易日日期不符')
  if (!input.watch || input.sections[0].label !== '今日判断') throw Error('缺少今日判断或下个交易日验证点')
  const review = await buildReview(directory, prior, input)
  const { continuity } = input
  if (continuity !== undefined && !snapshot.validContinuity(continuity, report.boards)) {
    throw Error('主线持续性须覆盖全部当日入榜板块且不得重复，并提供分析')
  }
  if (!continuity && !line(input.overlapAnalysis)) throw Error('缺少行业与概念重合股分析')
  // Keep the original overlap data available to older readers and the independent filter.
  const overlap = compactOverlap(await readOverlap(directory, today),
    continuity ? '按股票代码去重，行业与概念可跨周期入选。' : input.overlapAnalysis)
  const brief = { date: today, headline: input.headline, sections: input.sections.map(({ label, text }) => ({ label, text })),
    review, watch: input.watch, overlap, ...(continuity && { continuity }) }
  if (JSON.stringify(report.closingBrief) === JSON.stringify(brief)) return brief
  report.closingBrief = brief
  if (!snapshot.validSnapshot(report, today)) throw Error('收盘解读校验失败')
  const backups = join(directory, 'backups')
  await mkdir(backups, { recursive: true })
  const temp = file + '.' + process.pid + '.tmp'
  await writeFile(join(backups, today + '.before-analysis.' + Date.now() + '.json'), raw, { flag: 'wx' })
  try {
    await writeFile(temp, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
    if (await readFile(file, 'utf8') !== raw) throw Error('当日快照已变更，请重新核对')
    await rename(temp, file)
  } finally {
    await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error })
  }
  return JSON.parse(await readFile(file, 'utf8')).closingBrief
}

if (import.meta.main) {
  const directory = fileURLToPath(new URL('../run/stock-strength/', import.meta.url))
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())
  if (process.argv.includes('--overlap')) {
    console.log(overlapSummary(await readOverlap(directory, today)))
  } else {
    const input = JSON.parse((await text(process.stdin)).trim())
    console.log(JSON.stringify(await saveBrief(directory, today, input)))
  }
}
