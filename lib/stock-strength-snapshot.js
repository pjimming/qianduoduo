'use strict';

function validDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(date);
}

const count = n => Number.isInteger(n) && n >= 0;
const boardCategory = type => type === '2' ? '行业' : type === '3' ? '概念' : undefined;
const text = s => typeof s === 'string' && s.length > 0;
const line = s => text(s) && s.trim().length > 0 && !/[\r\n\uFFFD]/.test(s);
function validReview(brief, date) {
  const { review, watch } = brief;
  if (!review) return review === undefined && watch === undefined;
  if (!validDate(review.date) || review.date >= date || !Array.isArray(review.items)) return false;
  if (watch !== undefined && (!Array.isArray(watch) || !watch.length || !watch.every(line) ||
    new Set(watch).size !== watch.length)) return false;
  if (!review.items.length) return line(review.note) && review.judgment === undefined;
  return watch !== undefined && line(review.judgment) && line(review.conclusion) && review.note === undefined &&
    review.items.every(item => line(item?.point) && line(item.evidence) &&
      ['已验证', '需修正', '待验证'].includes(item.status) &&
      (item.status === '需修正' ? line(item.revision) : item.revision === undefined)) &&
    new Set(review.items.map(item => item.point)).size === review.items.length;
}
const quote = (row, date) => row?.date === date && text(row.name) &&
  Number.isFinite(row.r1) && [row.r5, row.r20].some(Number.isFinite) &&
  [row.r5, row.r20].every(r => r === null || Number.isFinite(r));

function validChange(change, rows) {
  return Array.isArray(change?.added) && change.added.every(code => rows.some(r => r.code === code)) &&
    new Set(change.added).size === change.added.length &&
    Array.isArray(change.removed) && change.removed.every(text);
}

function overlapStocks(report) {
  if (report.boards.some(b => !b.category)) return null;
  const categories = new Map(report.boards.map(b => [b.code, b.category]));
  return report.stocks.filter(s => {
    const types = new Set(s.hits.map(h => categories.get(h.board)));
    return types.has('行业') && types.has('概念');
  });
}

function validOutsideRanks(report) {
  const rows = report.outsideRanks;
  if (rows === undefined) return true;
  if (!Array.isArray(rows) || report.version !== 2) return false;
  const seen = new Set();
  const positions = new Set();
  for (const row of rows) {
    if (!/^\d{6}$/.test(row?.code) || ![5, 20].includes(row.days)) return false;
    const board = report.boards.find(b => b.code === row.board);
    const window = row.board + ':' + row.days + ':';
    if (!board || seen.has(window + row.code) || report.stocks.some(s => s.code === row.code &&
      s.hits.some(h => h.board === row.board && h.days === row.days))) return false;
    seen.add(window + row.code);
    if (row.rank === null) {
      if (!['无有效排名', '已不在成分表'].includes(row.reason)) return false;
    } else {
      if (!Number.isInteger(row.rank) || row.rank <= 20 || row.rank > board.available[row.days === 5 ? 0 : 1] ||
        row.reason !== undefined || positions.has(window + row.rank)) return false;
      positions.add(window + row.rank);
    }
  }
  return true;
}

function validExit(item) {
  if (item.lostCategories === undefined && item.changes === undefined) return true;
  return Array.isArray(item.lostCategories) && item.lostCategories.length === (item.stillListed ? 1 : 2) &&
    new Set(item.lostCategories).size === item.lostCategories.length &&
    item.lostCategories.every(type => ['行业', '概念'].includes(type)) &&
    Array.isArray(item.changes) && item.changes.length > 0 && item.changes.every(line);
}

function validOverlap(data, report) {
  if (data === undefined) return true;
  if (!line(data?.analysis) || typeof data.matched !== 'boolean') return false;
  const total = new Map(report.stocks.map(s => [s.code, s.name]));
  const actual = overlapStocks(report);
  let current, removed = [];
  if (data.note !== undefined) {
    if (!line(data.note) || ['since', 'added', 'kept', 'removed'].some(k => k in data)) return false;
    if (data.current === undefined) return actual === null;
    if (!Array.isArray(data.current)) return false;
    current = data.current;
  } else {
    if (!validDate(data.since) || data.since !== report.delta?.since || report.delta.baseline ||
      ![data.added, data.kept, data.removed].every(Array.isArray) ||
      ![data.priorUp, data.currentUp].every(n => count(n) && n <= data.kept.length)) return false;
    current = [...data.added, ...data.kept];
    removed = data.removed;
  }
  const detailed = current.some(s => s?.changes !== undefined || s?.judgment !== undefined);
  if (detailed && !current.every(s => Array.isArray(s?.changes) && s.changes.length >= 2 &&
    s.changes.every(line) && (data.note !== undefined || line(s.judgment)))) return false;
  const all = [...current, ...removed];
  const codes = new Set(current.map(s => s?.code));
  return all.every(s => /^\d{6}$/.test(s?.code) && line(s.name)) &&
    new Set(all.map(s => s.code)).size === all.length &&
    current.every(s => total.get(s.code) === s.name) &&
    removed.every(s => s.stillListed === total.has(s.code) && validExit(s)) &&
    (!actual || (actual.length === current.length && actual.every(s => codes.has(s.code))));
}

// A missing or partial snapshot must never turn into an empty selection.
function validSnapshot(report, date) {
  const { boards, stocks, delta, checked, source, version, hot } = report;
  const brief = report.closingBrief;
  if (brief !== undefined && (version !== 2 || brief?.date !== date || !text(brief.headline) ||
    !validReview(brief, date) || !Array.isArray(brief.sections) || brief.sections.length < (brief.review && brief.overlap ? 1 : 3) ||
    !brief.sections.every(section => text(section?.label) && text(section.text)))) return false;
  if (version != null && version !== 2) return false;
  if (version === 2) {
    const time = Date.parse(hot?.asOf);
    if (!Number.isFinite(time) || time < Date.parse(date + 'T15:00:00+08:00') ||
      time > Date.parse(date + 'T23:59:59.999+08:00') ||
      !Array.isArray(hot.list) || hot.list.length !== 100 || new Set(hot.list.map(s => s.code)).size !== 100 ||
      !hot.list.every((s, i) => s.rank === i + 1 && /^\d{6}$/.test(s.code) && text(s.name) &&
        Array.isArray(s.tags) && s.tags.every(text))) return false;
  }
  if (report.date !== date || !text(source) || !Array.isArray(boards) ||
      !Array.isArray(stocks) || !count(checked) || checked < stocks.length) return false;
  if (!['rank5', 'rank20'].every(key =>
    boards.map(b => b[key]).filter(n => n != null).sort().join(',') === '1,2,3,4,5')) return false;
  if (!boards.every(b => quote(b, date) && /^BK\d+$/.test(b.code) &&
    (b.category === undefined || ['行业', '概念'].includes(b.category)) &&
    Number.isFinite(b.cashRatio) && [b.up, b.trading, b.size, b.strong].every(count) &&
    b.up <= b.trading && b.trading <= b.size && (b.rank5 || b.rank20))) return false;
  const names = new Map(boards.map(b => [b.code, b.name]));
  if (names.size !== boards.length || new Set(stocks.map(s => s.code)).size !== stocks.length) return false;
  if (!stocks.every(s => quote(s, date) && /^\d{6}$/.test(s.code) &&
    (version === 2 || text(s.label)) && Number.isFinite(s.price) && Array.isArray(s.hits) && s.hits.length &&
    s.hits.every(h => names.has(h.board) && names.get(h.board) === h.name))) return false;
  if (boards.some(b => b.strong !== stocks.filter(s => s.hits.some(h => h.board === b.code)).length)) return false;
  if (version === 2) {
    if (stocks.some(s => s.hits.some(h => ![5, 20].includes(h.days) ||
      !Number.isFinite(s['r' + h.days]) || !Number.isInteger(h.rank) || h.rank < 1 || h.rank > 20))) return false;
    for (const b of boards) {
      for (const [i, n] of [5, 20].entries()) {
        if (b['rank' + n] && !Number.isFinite(b['r' + n])) return false;
        const size = b.available?.[i];
        if (!count(size) || size > b.trading) return false;
        const rows = stocks.flatMap(s => s.hits.filter(h => h.board === b.code && h.days === n)
          .map(h => ({ code: s.code, rank: h.rank, rate: s['r' + n] })));
        rows.sort((a, b) => b.rate - a.rate || a.code.localeCompare(b.code));
        if (rows.length !== Math.min(size, 20) || new Set(rows.map(r => r.code)).size !== rows.length ||
            rows.some((r, idx) => r.rank !== idx + 1)) return false;
      }
    }
  }
  if (!validOutsideRanks(report) || !validOverlap(brief?.overlap, report)) return false;
  return delta?.baseline === true || (validDate(delta?.since) && delta.since < date &&
    validChange(delta.boards, boards) && validChange(delta.stocks, stocks));
}

module.exports = { validDate, validSnapshot, boardCategory, overlapStocks };
