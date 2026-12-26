'use strict';

const { readdir, readFile, lstat } = require('node:fs/promises');
const path = require('node:path');
const { ROOT } = require('../../config');
const { focusMatches } = require('./eastmoney-focus');

const { validDate, validSnapshot, boardCategory, highWindow } = require('../../../lib/stock-strength-snapshot');

function failure(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

// Snapshots saved before categories were recorded remain unchanged on disk.
async function withCategories(report, membershipFile) {
  const missing = report.boards.filter(b => !b.category);
  if (!missing.length || !membershipFile) return report;
  let membership;
  try {
    membership = new TextDecoder('gbk').decode(await readFile(membershipFile));
  } catch {
    return report;
  }
  const byKey = new Map(missing.map(b => ['90.' + b.code + ';' + b.name, b]));
  for (const line of membership.split(/\r?\n/)) {
    const [, key, , type, , name] = line.split(';', 6);
    const board = byKey.get(key + ';' + name);
    const category = boardCategory(type);
    if (board && category) {
      board.category = category;
      report.currentCategories = true;
    }
  }
  return report;
}

// Legacy snapshots have no exchange calendar. Require a complete weekday span
// in the local cache so that a missing day can never pull in an earlier price.
async function legacyHighs(directory, report) {
  const stocks = report.stocks.filter(s => s.drawdown20 === undefined);
  if (!stocks.length) return;
  const sessions = [];
  const history = new Map(stocks.map(s => [s.code, []]));
  const cursor = new Date(report.date);
  try {
    while (sessions.length < 20) {
      const date = cursor.toISOString().slice(0, 10);
      const weekday = cursor.getUTCDay();
      cursor.setUTCDate(cursor.getUTCDate() - 1);
      if (!weekday || weekday === 6) continue;
      const data = JSON.parse(await readFile(path.join(directory, 'market', date + '.json'), 'utf8'));
      if (data?.date !== date || !data.bars) return;
      sessions.unshift(date);
      for (const [code, rows] of history) {
        const values = data.bars[code];
        if (Array.isArray(values)) rows.unshift({ date, close: values[0], high: values[1] });
      }
    }
  } catch {
    return;
  }
  for (const stock of stocks) Object.assign(stock, highWindow(stock, history.get(stock.code), sessions));
}

// review.date comes from the exchange calendar. Older snapshots without it
// can only link to an immediately adjacent weekday, never the last file on disk.
function previousSession(report) {
  if (report.closingBrief?.review) return report.closingBrief.review.date;
  const cursor = new Date(report.date);
  do {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  } while ([0, 6].includes(cursor.getUTCDay()));
  return cursor.toISOString().slice(0, 10);
}

async function addBoardStreaks(directory, report) {
  // Count the actual published lists. Each window stops independently at its first absence.
  let active = [];
  for (const board of report.boards) {
    for (const period of [5, 20]) {
      const rank = 'rank' + period;
      const streak = board[rank] ? { days: 1, since: report.date, partial: false } : null;
      board['streak' + period] = streak;
      if (streak) active.push({ code: board.code, rank, streak });
    }
  }
  let cursor = report;
  while (active.length) {
    const date = previousSession(cursor);
    const file = path.join(directory, date + '.json');
    try {
      if (!(await lstat(file)).isFile()) break;
      const prior = JSON.parse(await readFile(file, 'utf8'));
      if (!validSnapshot(prior, date)) break;
      cursor = prior;
    } catch {
      // A missing or damaged archive leaves a lower bound, not a confirmed break.
      break;
    }
    const byCode = new Map(cursor.boards.map(b => [b.code, b]));
    active = active.filter(({ code, rank }) => byCode.get(code)?.[rank]);
    for (const { streak } of active) {
      streak.days++;
      streak.since = date;
    }
  }
  for (const { streak } of active) streak.partial = true;
}

function createStockStrengthService(directory = path.join(ROOT, 'run', 'stock-strength'),
  membershipFile = 'D:/dfcf/data/hs_bk_crc_data_new.dat', userRoot) {
  return {
    async dates() {
      try {
        const entries = await readdir(directory, { withFileTypes: true });
        const dates = entries.filter(e => e.isFile() && e.name.endsWith('.json'))
          .map(e => e.name.slice(0, -5)).filter(validDate).sort().reverse();
        return { dates };
      } catch (error) {
        if (error.code === 'ENOENT') return { dates: [] };
        throw failure(500, '无法读取筛选日期，请重试');
      }
    },
    async daily(date, { includeFocus = false, includeHighs = false, includeStreaks = false } = {}) {
      if (!validDate(date)) throw failure(400, '无效的筛选日期');
      const file = path.join(directory, date + '.json');
      try {
        if (!(await lstat(file)).isFile()) throw failure(404, '该日期没有筛选快照');
        const report = JSON.parse(await readFile(file, 'utf8'));
        if (validSnapshot(report, date)) {
          // Only the interactive view opts in. Brief generation uses the original snapshot.
          if (includeFocus) report.focusCodes = await focusMatches(report.stocks, userRoot);
          if (includeHighs) await legacyHighs(directory, report);
          if (includeStreaks && report.closingBrief) await addBoardStreaks(directory, report);
          return withCategories(report, membershipFile);
        }
      } catch (error) {
        if (error.code === 'ENOENT' || error.statusCode === 404) throw failure(404, '该日期没有筛选快照');
      }
      throw failure(500, date + ' 的筛选快照无法读取或数据不完整');
    },
  };
}

module.exports = { createStockStrengthService };
