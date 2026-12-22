'use strict';

const { readdir, readFile, lstat } = require('node:fs/promises');
const path = require('node:path');
const { ROOT } = require('../../config');
const { focusMatches } = require('./eastmoney-focus');

const { validDate, validSnapshot, boardCategory } = require('../../../lib/stock-strength-snapshot');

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
    async daily(date, { includeFocus = false } = {}) {
      if (!validDate(date)) throw failure(400, '无效的筛选日期');
      const file = path.join(directory, date + '.json');
      try {
        if (!(await lstat(file)).isFile()) throw failure(404, '该日期没有筛选快照');
        const report = JSON.parse(await readFile(file, 'utf8'));
        if (validSnapshot(report, date)) {
          // Only the interactive view opts in. Brief generation uses the original snapshot.
          if (includeFocus) report.focusCodes = await focusMatches(report.stocks, userRoot);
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
