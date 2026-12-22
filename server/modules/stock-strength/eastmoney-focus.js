'use strict';

const { lstat, readdir } = require('node:fs/promises');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

// Only return the intersection. A missing/ambiguous source is distinct from zero matches.
async function focusMatches(stocks, root = 'D:/dfcf/config/User') {
  try {
    const profiles = (await readdir(root, { withFileTypes: true }))
      .filter(entry => entry.isDirectory() && /^\d+$/.test(entry.name));
    if (profiles.length !== 1) return null;
    const file = path.join(root, profiles[0].name, 'self_stock.db');
    if (!(await lstat(file)).isFile()) return null;
    const db = new DatabaseSync(file, { readOnly: true });
    let rows;
    try {
      rows = db.prepare('SELECT stock_code_arr FROM selfstock WHERE group_name = ? LIMIT 2').all('关注');
    } finally {
      db.close();
    }
    if (rows.length !== 1 || typeof rows[0].stock_code_arr !== 'string') return null;
    const keys = rows[0].stock_code_arr.split(',').map(key => key.trim()).filter(Boolean);
    if (keys.some(key => !/^\d+\.[^,\s]+$/.test(key))) return null;
    const members = new Set(keys);
    return stocks.filter(({ code }) => members.has((code.startsWith('6') ? '1.' : '0.') + code))
      .map(stock => stock.code);
  } catch {
    // The client may be updating the DB. Keep the public rankings usable.
    return null;
  }
}

module.exports = { focusMatches };
