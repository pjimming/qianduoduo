import { isDeepStrictEqual } from 'node:util'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStockStrengthService } from './service.js'
import { overlapStocks } from '../../../lib/stock-strength-snapshot.js'
import { overlapChanges, saveBrief } from '../../../scripts/stock-strength-brief.mjs'

const up = rows => rows.filter(s => s.r1 > 0).length
const has = (s, code) => s.hits.some(h => h.board === code)
const sample = rows => ({ count: rows.length, up: up(rows) })

// Compare the identical codes twice. A missing observation has no return.
function fixed(before, after) {
  const codes = new Set(before.map(s => s.code))
  const seen = after.filter(s => codes.has(s.code))
  const present = new Set(seen.map(s => s.code))
  return { ...sample(seen), priorUp: up(before.filter(s => present.has(s.code))), missing: before.length - seen.length }
}

function market(report) {
  const overlap = overlapStocks(report)
  const concepts = new Set(report.boards.filter(b => b.category === '概念').map(b => b.code))
  return {
    date: report.date, stocks: sample(report.stocks),
    boards: report.boards.map(({ name, category, r1, r5, r20, up, trading }) =>
      ({ name, category: category ?? '未分类', r1, r5, r20, up, trading })),
    overlap: overlap && { ...sample(overlap),
      multipleConcepts: overlap.filter(s => new Set(s.hits.map(h => h.board).filter(c => concepts.has(c))).size > 1).length },
  }
}

function pairs(report) {
  const rows = overlapStocks(report)
  const result = new Map()
  if (!rows) return result
  for (const industry of report.boards.filter(b => b.category === '行业')) {
    for (const concept of report.boards.filter(b => b.category === '概念')) {
      const members = rows.filter(s => has(s, industry.code) && has(s, concept.code))
      if (members.length) result.set(industry.code + '/' + concept.code, {
        name: industry.name + ' × ' + concept.name, members,
      })
    }
  }
  return result
}

export function comparePools(current, previous) {
  const changes = overlapChanges(current, previous)
  const prior = previous ? pairs(previous) : new Map()
  const now = pairs(current)
  const overlap = changes.note ? { note: changes.note } : {
    added: changes.added.length, kept: changes.kept.length, removed: changes.removed.length,
    priorUp: changes.priorUp, currentUp: changes.currentUp,
  }
  const comparable = !changes.note
  return {
    current: market(current), previous: previous ? market(previous) : null,
    sameStocks: previous ? fixed(previous.stocks, current.stocks) : null,
    overlap: { ...overlap, matched: changes.matched },
    pairs: [...new Set([...now.keys(), ...prior.keys()])].map(key => {
      const a = prior.get(key), b = now.get(key)
      return {
        name: (b ?? a).name, before: a ? sample(a.members) : null, after: b ? sample(b.members) : null,
        retained: comparable && a && b ? fixed(a.members, b.members) : null,
        // Follow yesterday's cohort even if a stock left the intersection.
        trackedInTotal: a ? fixed(a.members, current.stocks) : null,
      }
    }),
  }
}

export async function prepareAnalysis(dir, date) {
  const service = createStockStrengthService(dir)
  const report = await service.daily(date)
  const reviewDate = report.closingBrief?.review?.date
  if (!reviewDate || !report.closingBrief.headline.trim() || !report.closingBrief.sections[0].text.trim()) {
    throw Error('当日收盘简报不完整')
  }
  const previous = report.delta.baseline ? undefined : await service.daily(report.delta.since)
  let prior
  try {
    prior = previous?.date === reviewDate ? previous : await service.daily(reviewDate)
  } catch (error) {
    if (error.statusCode !== 404) throw error
  }
  const brief = prior?.version === report.version ? prior.closingBrief : null
  return {
    date, source: report.source, snapshot: join(dir, date + '.json'),
    boardCount: report.boards.length, stockCount: report.stocks.length,
    ...comparePools(report, previous),
    review: { date: reviewDate, headline: brief?.headline ?? null,
      judgment: brief?.sections[0].text ?? null, watch: brief?.watch ?? [] },
  }
}

// Project the existing snapshot without changing a running job's evidence contract.
export async function boardMetrics(evidence) {
  const report = JSON.parse(await readFile(evidence.snapshot, 'utf8'))
  if (report.date !== evidence.date || !isDeepStrictEqual(market(report).boards, evidence.current.boards)) {
    throw Error('板块材料与当日快照不符')
  }
  return report.boards.map(({ code, name, r1, r5, cashRatio }) => ({
    code, name, cashRatio,
    priorFour: r5 === null || r1 <= -100 ? null : Math.round((r5 - r1) * 10000 / (100 + r1)) / 100,
  }))
}

export async function publishAnalysis(dir, date, evidence, input) {
  if (input.date !== date || !isDeepStrictEqual(evidence, await prepareAnalysis(dir, date))) {
    throw Error('分析依据已变化或日期不符')
  }
  const { review } = evidence
  if (!Array.isArray(input.results) || input.results.length !== review.watch.length ||
      typeof input.watch !== 'string' || !input.watch.trim()) throw Error('复盘或验证条件不完整')
  const raw = async () => JSON.parse(await readFile(evidence.snapshot, 'utf8'))
  const { closingBrief: original, ...ranking } = await raw()
  // Use the validated snapshot as the source of coverage, independent of what the prose highlights.
  const continuity = input.continuity && input.continuity.boards === undefined
    ? { ...input.continuity, boards: ranking.boards.map(b => b.code) }
    : input.continuity
  const expected = await saveBrief(dir, date, {
    date, headline: input.headline, sections: [{ label: '今日判断', text: input.judgment }],
    continuity, overlapAnalysis: input.overlapAnalysis, reviewDate: review.date, conclusion: input.conclusion,
    results: input.results.map((item, i) => ({ ...item, point: review.watch[i] })), watch: [input.watch],
  })
  const { closingBrief: saved, ...after } = await raw()
  if (!isDeepStrictEqual(ranking, after) || !isDeepStrictEqual(expected, saved) ||
      saved.date !== date || saved.headline !== input.headline || saved.sections[0].text !== input.judgment ||
      !isDeepStrictEqual(saved.continuity, continuity) || saved.watch[0] !== input.watch ||
      (!input.continuity && saved.overlap.analysis !== input.overlapAnalysis) ||
      saved.review.date !== review.date || !isDeepStrictEqual(saved.review.items.map(i => i.point), review.watch)) {
    throw Error('简报或榜单回读不一致')
  }
  return { date, headline: saved.headline, snapshot: evidence.snapshot }
}
