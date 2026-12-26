import test from 'node:test'
import assert from 'node:assert/strict'
import { highWindow } from '../lib/stock-strength-snapshot.js'
import { rankWithHistory } from '../scripts/stock-strength.mjs'
import { boardQuotes, closingBrief, compare, eligibleBoard, hotRanking, parseShares, popularTags, rankedBoards, scan, shortlist, tradingDate } from '../scripts/stock-strength.mjs'

const date = '2026-12-18'

test('20-session drawdown includes today, uses the intraday high and rejects gaps and price mismatches', () => {
  const days = Array.from({ length: 21 }, (_, i) => new Date(Date.UTC(2026, 10, 28 + i)).toISOString().slice(0, 10))
  const sessions = days.slice(-20)
  const bars = days.map((date, i) => ({ date, high: i === 0 ? 99 : i === 1 ? 15 : 12, close: 10 }))
  const stock = { date, price: 10 }
  const result = () => highWindow(stock, bars, sessions)
  assert.deepEqual(result(), { high20: 15, high20Date: sessions[0], drawdown20: -33.33 })
  bars.at(-1).high = 15
  assert.equal(result().high20Date, date)
  stock.price = bars.at(-1).close = 15
  assert.equal(result().drawdown20, 0)
  stock.price = 14
  assert.equal(result().drawdown20, null)
  stock.price = 15
  bars.splice(5, 1)
  assert.equal(result().drawdown20, null)
  assert.equal(highWindow(stock, bars.slice(1), sessions).high20, null)
})

test('market file uses the 5 and 20 session windows and only A shares', () => {
  const start = 48 + 20000 * 516
  const buf = Buffer.alloc(start + 16000)
  buf.writeUInt32LE(1, 8)
  buf.writeUInt32LE(1, 12)
  buf.writeUInt32LE(400, 16)
  buf.writeUInt16LE(40, 30)
  buf.write('BK0123', 48)
  buf.writeUInt32LE(21, 48 + 24)
  for (let i = 0; i <= 20; i++) {
    const p = start + i * 40
    buf.writeUInt32LE(20261218 - 20 + i, p)
    buf.writeFloatLE(100 + i, p + 12)
    buf.writeDoubleLE(1000, p + 32)
  }
  const members = '1;90.BK0123;1;2;123;行业;1.600000,0.920268,1.900000,0.920268,'
  const [b] = boardQuotes(buf, members, date)
  assert.equal(b.category, '行业')
  assert.equal(boardQuotes(buf, members.replace(';2;', ';3;'), date)[0].category, '概念')
  assert.deepEqual(boardQuotes(buf, members.replace(';2;', ';4;'), date), [])
  assert.equal(b.r5, 4.35)
  assert.equal(b.r20, 20)
  assert.deepEqual(b.members, ['600000', '920268'])
  assert.equal(boardQuotes(buf, members, '2026-12-21').length, 0)
})

test('batch data respects the quote date, turnover and distinct 10/20 day fields', () => {
  const f = Array(72).fill('0')
  Object.assign(f, { 1: '样例', 2: '000001', 3: '12', 6: '1', 30: '20261218150100', 63: '5', 69: '10', 70: '20' })
  const text = f.join('~') + ';'
  const [row] = parseShares(text, date)
  assert.deepEqual([row.r5, row.r20], [5, 20])
  assert.deepEqual(parseShares(text, '2026-12-21'), [])
  f[6] = '0'
  assert.deepEqual(parseShares(f.join('~'), date), [])
})
const calendar = async () => [
  { jyrq: date, jybz: '1' }, { jyrq: '2026-12-20', jybz: '0' }, { jyrq: '2026-12-21', jybz: '0' }
]

test('only an explicit trading day runs, with no scheduled fallback to Friday', async () => {
  assert.equal(await tradingDate(date, false, calendar), date)
  assert.equal(await tradingDate('2026-12-20', false, () => assert.fail()), null)
  assert.equal(await tradingDate('2026-12-21', false, calendar), null)
  assert.equal(await tradingDate('2026-12-20', true, calendar), date)
  await assert.rejects(tradingDate('2026-12-22', false, calendar), /日历/)
})

const tenMembers = Array.from({ length: 10 }, (_, i) => String(i + 1).padStart(6, '0'))
test('skip boards below ten distinct A shares and fill both windows independently', () => {
  const boards = Array.from({ length: 6 }, (_, i) => ({
    date, code: 'BK100' + i, members: tenMembers, r1: 0, r5: -i, r20: i,
  }))
  assert.ok(eligibleBoard(boards[0], date))
  assert.ok(!eligibleBoard(boards[0], '2026-12-17'))
  const small = { ...boards[0], code: 'BK2000', r5: 100, r20: 100, members: tenMembers.slice(1) }
  const duplicate = { ...small, code: 'BK2001', members: [...small.members, '000002', '900001'] }
  const ranked = rankedBoards([small, duplicate, ...boards])
  assert.deepEqual(ranked.map(b => b.code), boards.map(b => b.code))
  assert.equal(ranked.length, 6)
  assert.deepEqual(ranked.map(b => b.rank5), [1,2,3,4,5,undefined])
  assert.deepEqual(ranked.map(b => b.rank20), [undefined,5,4,3,2,1])
  assert.throws(() => rankedBoards([small, ...boards.slice(0, 4)]), /不足/)
})

test('take each window top 20, deduplicate and keep all qualifying board links', () => {
  const live = Array.from({ length: 22 }, (_, i) => ({ code: String(i), name: '股' + i, r5: 22 - i, r20: i + 1 }))
  live[1].name = '*ST测试'
  live[0].r20 = -1
  const a = { code: 'a', r5: 50, r20: 50, live }
  const stocks = shortlist([a, { ...a, code: 'b' }])
  assert.equal(stocks.length, 22)
  assert.ok(stocks.some(s => s.name === '*ST测试'))
  assert.equal(stocks.filter(s => s.hits.some(h => h.board === 'a' && h.days === 5)).length, 20)
  assert.equal(stocks.find(x => x.code === '2').hits.length, 4)
  assert.deepEqual(stocks.find(x => x.code === '21').hits.map(h => h.days), [20, 20])
})

const list = Array.from({ length: 100 }, (_, i) => ({
  code: String(600000 + i), name: '样本' + i, order: i + 1, tag: { concept_tag: ['甲', '甲'] }
}))
const fetchHot = (rows = list, day = date) => async () => Response.json(
  { status_code: 0, data: { stock_list: rows } }, { headers: { date: day + 'T08:00Z' } })

test('hot ranking requires 100 distinct stocks in order with a post-close response on the same day', async () => {
  const hot = await hotRanking(date, fetchHot())
  assert.equal(hot.list[99].rank, 100)
  assert.deepEqual(popularTags(hot.list), [['甲', 100]])
  await assert.rejects(hotRanking(date, fetchHot(list.slice(1))), /100/)
  await assert.rejects(hotRanking(date, fetchHot(list, '2026-12-17')), /日期/)
  await assert.rejects(hotRanking(date, fetchHot(list.toReversed())), /名次/)
  await assert.rejects(hotRanking(date, fetchHot(list.with(0, { ...list[0], code: list[1].code }))), /重复/)
})

test('hot list does not restrict membership, single-window results and negative returns survive', async () => {
  const boards = Array.from({ length: 5 }, (_, i) => ({
    date, code: 'BK100' + i, name: '板块' + i, members: tenMembers, r1: 0, r5: 50, r20: 60, cashRatio: 1
  }))
  const data = { boards, daily: ({ code }) => [{ date, close: 1, vol: Number(code) <= 2 ? 1 : 0 }] }
  const readHot = () => hotRanking(date, fetchHot())
  const sample = { date, code: '000001', name: '*ST样本', price: 1, r1: -2, r5: -4, r20: null }
  const readShares = async () => [sample, { ...sample, code: '000002', r5: null, r20: -8 }]
  const report = await scan(date, data, readHot, readShares)
  assert.equal(report.stocks.length, 2)
  assert.deepEqual(report.stocks.map(s => s.hits[0].days), [5,20])
  assert.equal(report.stocks[0].hits.length, 5)
  assert.ok(report.stocks.every(s => !('label' in s)))
  assert.deepEqual(compare(report, { date: '2026-12-17' }), { baseline: true })
  await assert.rejects(scan(date, data, readHot, async () => [sample]), /不完整/)
  const { validSnapshot } = (await import('../lib/stock-strength-snapshot.js')).default
  report.delta = compare(report)
  assert.ok(validSnapshot(report, date))
  assert.equal(report.stocks[0].drawdown20, null)
  assert.ok(!validSnapshot({ ...report, stocks: report.stocks.map(s => ({ ...s, drawdown20: -10 })) }, date))
  assert.equal(report.minBoardMembers, 10)
  assert.equal(report.boards[0].trading, 2)
  const prior = { ...report, date: '2026-12-17' }
  assert.equal(compare(report, prior).since, prior.date)
  assert.deepEqual(compare(report, { ...prior, minBoardMembers: undefined }), { baseline: true })
  const small = { ...report, boards: report.boards.map(b => ({ ...b, size: 9 })) }
  assert.ok(!validSnapshot(small, date))
  assert.ok(validSnapshot({ ...small, minBoardMembers: undefined }, date))
  assert.equal(closingBrief(report), undefined)
  assert.ok(!validSnapshot({ ...report, closingBrief: { date: '2026-12-22' } }, date))
  assert.ok(!validSnapshot({ ...report, hot: null }, date))
  report.stocks[0].hits[0].rank = 2
  assert.ok(!validSnapshot(report, date))
})

test('brief compares matched stocks and separates board turnover from changes in daily returns', () => {
  const a = { name: '原板块', code: 'BK01', rank5: 1, rank20: 1 }
  const prior = { date: '2026-12-21', boards: [a], stocks: [{ code: '1', r1: 1 }, { code: '2', r1: 1 }] }
  const report = {
    date: '2026-12-22',
    boards: [{ ...a, rank5: undefined }, { name: '新板块', code: 'BK02', rank5: 1 }],
    stocks: [
      { code: '1', r1: -1 },
      { code: '3', r1: 3, hits: [{ board: 'BK02' }] },
      { code: '4', r1: 4, hits: [{ board: 'BK02' }, { board: 'BK01' }] },
    ],
  }
  report.delta = compare(report, prior)
  const original = structuredClone(report)
  const brief = closingBrief(report, prior)
  assert.equal(brief.date, report.date)
  assert.match(brief.headline, /连续入榜的 1 只.*从 1 家降至 0 家/)
  assert.match(brief.sections[0].text, /2026-12-21.*1 只由涨转跌/)
  assert.match(brief.sections[1].text, /5 日前五新进新板块，退出原板块.*20 日前五成员不变/)
  assert.match(brief.sections[2].text, /新增 2 只.*1 只新增股仅来自新入榜板块/)
  assert.deepEqual(report, original)
  assert.throws(() => closingBrief(report, { ...prior, version: 1 }), /同规则/)
  assert.throws(() => closingBrief(report, { ...prior, date: '2026-12-18' }), /同规则/)
  report.delta = { baseline: true }
  assert.match(closingBrief(report).headline, /基线/)
  report.stocks.shift()
  report.delta = compare(report, prior)
  assert.match(closingBrief(report, prior).headline, /完全更替/)
})

test('exit details distinguish a lower rank, a dropped board, and missing constituent data', async () => {
  const { overlapChanges, overlapSummary } = await import('../scripts/stock-strength-brief.mjs')
  const live = Array.from({ length: 24 }, (_, i) => ({ code: String(600000 + i), r5: 24 - i, r20: i }))
  const a = { code: 'BK1001', name: '软件', category: '行业', live, members: live.map(s => s.code) }
  const b = { code: 'BK1002', name: '安全', category: '概念', live: live.slice(0, 23), members: live.map(s => s.code) }
  const previous = { date: '2026-12-21', version: 2, boards: [a,b], stocks: [{
    name: '样本', code: '600023', hits: [{ board: a.code, days: 20, rank: 4 }, { board: b.code, days: 5, rank: 18 }],
  }] }
  const current = boards => ({ version: 2, boards, delta: { since: previous.date }, ...rankWithHistory(boards, previous) })
  const result = boards => overlapChanges(current(boards), previous)
  const moved = { ...b, live: live.map(s => ({ ...s, r20: s.code === '600023' ? -1 : s.r20 })) }
  const exit = result([a, moved]).removed[0]
  assert.deepEqual(exit.lostCategories, ['概念'])
  assert.match(exit.changes[0], /行业 · 软件.*第 4 名 → 第 1 名（升 3 位）/)
  assert.match(exit.changes[1], /概念 · 安全.*第 18 名 → 第 24 名（降 6 位），跌出前 20/)
  assert.equal(current([a,moved]).stocks.find(s => s.code === '600023').hits.length, 1)
  assert.match(overlapSummary(result([a])), /板块退出主线榜，无本期排名/)
  assert.match(overlapSummary(result([a,b])), /无有效排名/)
  assert.match(overlapSummary(result([a,{ ...b, members: [] }])), /已不在成分表/)
  assert.deepEqual(result([]).removed[0].lostCategories, ['行业','概念'])
})

test('overlap joins by code across windows, independently of total list turnover', async () => {
  const { overlapChanges, overlapSummary, compactOverlap } = await import('../scripts/stock-strength-brief.mjs')
  const boards = [{ code: 'a', category: '行业' }, { code: 'b', category: '概念' }, { code: 'c', category: '概念' }]
  const stock = (code, hits, r1 = 1) => ({ code, name: code, r1, hits: [...hits].map((board, i) => ({ board, days: i ? 20 : 5, rank: 1 })) })
  const prior = { date: '2026-12-21', version: 2, boards, stocks: [stock('1', 'ab'), stock('2', 'a'), stock('3', 'ac'), stock('4', 'ab')] }
  const today = { date: '2026-12-22', version: 2, boards, delta: { since: prior.date },
    stocks: [{ ...stock('1', 'abc', -1), name: '更名' }, stock('2', 'ab'), stock('3', 'bc'), stock('5', 'bc')] }
  const result = overlapChanges(today, prior)
  assert.deepEqual(result.added.map(s => s.code), ['2'])
  assert.deepEqual(result.kept.map(s => s.name), ['更名'])
  assert.match(result.added[0].changes.join(' '), /行业 · a.*持平.*概念 · b.*20 日 未入榜 → 第 1 名/)
  assert.match(result.kept[0].changes.join(' '), /行业 · a.*持平.*概念 · b.*持平.*概念 · c.*未入榜/)
  const concise = compactOverlap(result, '重合名单出现更替。')
  assert.deepEqual(concise.added, [{ code: '2', name: '2' }])
  assert.equal(concise.removed[0].stillListed, true)
  assert.doesNotMatch(JSON.stringify(concise), /changes|judgment|第 1 名/)
  const oldRank = { code: '2', board: 'b', days: 20, rank: 24 }
  const reentry = overlapChanges(today, { ...prior, outsideRanks: [oldRank] })
  assert.match(reentry.added[0].changes[1], /第 24 名 → 第 1 名（升 23 位）/)
  const newBoard = overlapChanges(today, { ...prior, boards: boards.slice(0, 2),
    stocks: prior.stocks.filter(s => s.code === '1') })
  assert.match(newBoard.kept[0].changes[2], /板块新进主线榜/)
  assert.deepEqual(result.removed.map(s => [s.code, s.stillListed]), [['3', true], ['4', false]])
  assert.deepEqual(result.removed[0].lostCategories, ['行业'])
  assert.match(result.removed[0].changes.join(' '), /本期未入榜.*持平.*未入榜 → 第 1 名/)
  assert.equal(result.priorUp, 1)
  assert.equal(result.currentUp, 0)
  assert.match(overlapSummary(result), /仍在总榜.*同时退出总榜/)
  const baseline = overlapChanges({ ...today, delta: { baseline: true } })
  assert.equal(baseline.current.length, 2)
  assert.doesNotMatch(baseline.current[0].changes.join(' '), /新进|持平|→/)
  assert.equal(overlapChanges({ ...today, stocks: [] }, prior).removed.length, 3)
  assert.throws(() => overlapChanges(today, { ...prior, version: 1 }), /上期快照/)
  const missing = [...boards, { code: 'd' }]
  assert.match(overlapChanges(today, { ...prior, boards: missing }).note, /上期板块分类不完整/)
  assert.match(overlapChanges({ ...today, boards: missing }, prior).note, /本期板块分类不完整/)
})

test('interpretation only updates the current brief, with a backup and idempotent retries', async t => {
  const { saveBrief } = await import('../scripts/stock-strength-brief.mjs')
  const { mkdtemp, writeFile, readFile, readdir, rm } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const dir = await mkdtemp(join(tmpdir(), 'brief-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const day = '2026-12-22'
  const file = join(dir, day + '.json')
  const report = {
    date: day, version: 2, source: '测试', checked: 5, delta: { baseline: true }, stocks: [],
    hot: await hotRanking(day, fetchHot(list, day)),
    boards: [1,2,3,4,5].map(n => ({
      date: day, name: '板块' + n, code: 'BK100' + n, category: n === 1 ? '行业' : '概念', rank5: n, rank20: n, r1: 0, r5: 1, r20: 2,
      cashRatio: 1, up: 0, trading: 1, size: 1, strong: 0, available: [0,0],
    })),
  }
  report.closingBrief = closingBrief(report)
  report.closingBrief.review = { date: '2026-12-21', items: [], note: '等待核对。' }
  await writeFile(file, JSON.stringify(report))
  const input = { ...structuredClone(report.closingBrief), headline: '仅有首期数据', stocks: ['不可覆盖榜单'],
    reviewDate: '2026-12-21', results: [], watch: ['甲进入前五', '乙上涨过半', '丙继续领跑'], overlapAnalysis: '本期建立基线。' }
  input.sections = [{ label: '今日判断', text: '甲的领先幅度有限。' }]
  await assert.rejects(saveBrief(dir, '2026-12-23', input), /日期/)
  await assert.rejects(saveBrief(dir, day, { ...input, reviewDate: '2026-12-18' }), /上个交易日/)
  await assert.rejects(saveBrief(dir, day, { ...input, results: [{}] }), /没有可复盘/)
  await assert.rejects(saveBrief(dir, day, { ...input, headline: ' ' }), /正文/)
  await assert.rejects(saveBrief(dir, day, { ...input, overlapAnalysis: ' ' }), /重合股分析/)
  const result = await saveBrief(dir, day, input)
  const { validSnapshot } = (await import('../lib/stock-strength-snapshot.js')).default
  const outside = { code: '600001', board: 'BK1001', days: 5, rank: null, reason: '无有效排名' }
  assert.ok(validSnapshot({ ...report, outsideRanks: [outside] }, day))
  assert.ok(!validSnapshot({ ...report, outsideRanks: [outside, outside] }, day))
  assert.ok(!validSnapshot({ ...report, outsideRanks: [{ ...outside, rank: 21, reason: undefined }] }, day))
  assert.deepEqual(result.overlap.current, [])
  assert.equal(result.headline, input.headline)
  assert.deepEqual(await saveBrief(dir, day, input), result)
  assert.match(result.review.note, /没有筛选快照/)
  assert.deepEqual(JSON.parse(await readFile(file)), { ...report, closingBrief: result })
  const backups = await readdir(join(dir, 'backups'))
  assert.equal(backups.length, 1)
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'backups', backups[0]))), report)

  const tomorrow = '2026-12-23'
  const next = JSON.parse(JSON.stringify(report).replaceAll(day, tomorrow))
  next.delta = compare(next, report)
  next.closingBrief.review.date = day
  await writeFile(join(dir, tomorrow + '.json'), JSON.stringify(next))
  const update = { ...input, date: tomorrow, reviewDate: day, conclusion: '仅甲符合预期。', results: [
    { point: input.watch[1], status: '需修正', evidence: '仅两成上涨。', revision: '多数个股回落。' },
    { point: input.watch[0], status: '已验证', evidence: '第 3 名。' },
    { point: input.watch[2], status: '待验证', evidence: '缺少成分行情。' },
  ] }
  await assert.rejects(saveBrief(dir, tomorrow, { ...update, results: [] }), /逐条/)
  await assert.rejects(saveBrief(dir, tomorrow, { ...update, results: update.results.with(1, { point: '事后改写' }) }), /不匹配/)
  await assert.rejects(saveBrief(dir, tomorrow, { ...update, results: update.results.with(0,
    { ...update.results[0], revision: '' }) }), /校验失败/)
  const { review, overlap } = await saveBrief(dir, tomorrow, update)
  assert.equal(overlap.since, day)
  assert.deepEqual(overlap.kept, [])
  assert.deepEqual(review.items.map(i => i.status), ['已验证', '需修正', '待验证'])
  assert.equal(review.judgment, input.sections[0].text)
  assert.deepEqual(review.items.map(i => i.point), input.watch)
  assert.deepEqual(JSON.parse(await readFile(file)).closingBrief, result)

  const { prepareAnalysis, publishAnalysis, boardMetrics } = await import('../server/modules/stock-strength/analysis.mjs')
  const evidence = JSON.parse(JSON.stringify(await prepareAnalysis(dir, tomorrow)))
  assert.deepEqual(evidence.review.watch, input.watch)
  const prose = { date: tomorrow, headline: '尚难判断', judgment: '成交样本有限。', overlapAnalysis: '无重合股。',
    results: review.items.map(({ point, ...item }) => item), conclusion: '上期部分成立。', watch: '明日观察上涨是否过半。' }
  await assert.rejects(publishAnalysis(dir, tomorrow, { ...evidence, stockCount: 50 }, prose), /依据/)
  await assert.rejects(publishAnalysis(dir, tomorrow, evidence, { ...prose, results: [] }), /不完整/)
  await publishAnalysis(dir, tomorrow, evidence, prose)
  const published = JSON.parse(await readFile(join(dir, tomorrow + '.json')))
  assert.deepEqual(published.closingBrief.review.items, review.items)
  assert.deepEqual(published.closingBrief.watch, [prose.watch])
  assert.deepEqual({ ...published, closingBrief: next.closingBrief }, next)
  const metrics = await boardMetrics(evidence)
  assert.deepEqual(metrics[0], { code: 'BK1001', name: '板块1', cashRatio: 1, priorFour: 1 })
  const pair = { boards: ['BK1001', 'BK1002'], analysis: '历史两板块解读。' }
  assert.ok(validSnapshot({ ...published, closingBrief: { ...published.closingBrief, continuity: pair } }, tomorrow))
  const continuity = { analysis: '各板块成交额均持平。' }
  const codes = next.boards.map(b => b.code)
  const revised = { ...prose, overlapAnalysis: undefined, continuity }
  await assert.rejects(publishAnalysis(dir, tomorrow, evidence, { ...revised, continuity: pair }), /全部/)
  for (const invalid of [null, { ...continuity, boards: codes, analysis: '  ' },
    { ...continuity, boards: codes.slice(1) }, { ...continuity, boards: codes.with(1, codes[0]) },
    { ...continuity, boards: codes.with(0, 'BK9999') }, { ...continuity, boards: codes, r1: 5 }]) {
    await assert.rejects(publishAnalysis(dir, tomorrow, evidence, { ...revised, continuity: invalid }), /主线持续性/)
    assert.equal(validSnapshot({ ...next, closingBrief: { ...published.closingBrief, continuity: invalid } }, tomorrow), false)
  }
  await publishAnalysis(dir, tomorrow, evidence, revised)
  const updated = JSON.parse(await readFile(join(dir, tomorrow + '.json')))
  assert.deepEqual(updated.closingBrief.continuity, { ...continuity, boards: codes })
  assert.deepEqual({ ...updated, closingBrief: next.closingBrief }, next)
  assert.deepEqual(JSON.parse(await readFile(file)).closingBrief, result)
})

test('first result is a baseline, changes use the preceding completed snapshot', () => {
  const a = { name: '甲', code: '1' }
  const b = { name: '乙', code: '2' }
  const current = { stocks: [b], boards: [a] }
  assert.deepEqual(compare(current), { baseline: true })
  const delta = compare(current, { date, stocks: [a], boards: [a] })
  assert.deepEqual(delta.stocks, { added: ['2'], removed: ['甲(1)'] })
  assert.deepEqual(delta.boards, { added: [], removed: [] })
})
