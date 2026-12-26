'use strict'
const { readFile, writeFile, rename, rm } = require('node:fs/promises')
const { join } = require('node:path')
const { ROOT } = require('../../config')
const { readHistory } = require('./history')
const { measurePattern } = require('./pattern')
const folder = join(ROOT, 'run', 'b1')
const file = 'patterns.json'

// 形态复评单独保存，不修改旧名单、指标、原分数及收益。只处理快照内的代码。
async function updatePatterns(market, dir = folder) {
  const days = await readHistory(dir)
  const output = {}
  for (const day of days) {
    const date = Number(day.date.replaceAll('-',''))
    const rows = {}
    for (const row of day.rows) {
      const bars = market.stocks.get(row.code)
      const end = bars?.findLastIndex(b => b.date === date) ?? -1
      if (end < 0) continue
      rows[row.code] = measurePattern(bars.slice(Math.max(0,end-55),end+1),row)
    }
    output[day.date] = { savedAt:day.savedAt, rows }
  }
  const temp = join(dir, file + '.' + process.pid + '.tmp')
  try {
    await writeFile(temp, JSON.stringify(output), {flush:true})
    await rename(temp, join(dir,file))
  } finally {
    await rm(temp,{force:true})
  }
}

async function readScoredHistory(dir = folder) {
  const days = await readHistory(dir)
  let data
  try {
    data = JSON.parse(await readFile(join(dir,file),'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return days
    throw error
  }
  for (const day of days) {
    const saved = data[day.date]
    if (!saved || saved.savedAt !== day.savedAt) continue
    for (const row of day.rows) row.pattern = saved.rows[row.code] ?? null
  }
  return days
}
module.exports = { readScoredHistory, updatePatterns }
