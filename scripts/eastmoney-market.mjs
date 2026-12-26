// Only the three public daily archives used by the terminal. Never write into its data directory.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cacheDir = fileURLToPath(new URL('../run/stock-strength/market/', import.meta.url))
const decoder = fileURLToPath(new URL('./eastmoney-day64.py', import.meta.url))
const bundled = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe')
const python = process.env.STOCK_PYTHON || (existsSync(bundled) ? bundled : 'python')
const markets = ['bk', 'sh', 'sz']
const maxBytes = 512 * 1024

export async function downloadArchive(market, day, request = fetch) {
  if (!markets.includes(market) || !/^\d{8}$/.test(day)) throw Error('无效行情文件名')
  const path = 'day64/' + market + '/' + day + '.dat'
  try {
    // This is the terminal's public HTTP feed. No cookies, credentials or redirects.
    const res = await request('http://dfcftdownload.caifutong.com.cn/' + path, {
      signal: AbortSignal.timeout(15000), redirect: 'error', credentials: 'omit'
    })
    if (!res.ok) throw Error('HTTP ' + res.status)
    const chunks = []
    let size = 0
    for await (const chunk of res.body) {
      size += chunk.length
      if (size > maxBytes) throw Error('文件过大')
      chunks.push(chunk)
    }
    const data = Buffer.concat(chunks)
    if (data.subarray(0, 6).toString('hex') !== '015d00400000') throw Error('文件格式不符')
    return data
  } catch (error) {
    throw Error(path + ' 下载失败：' + error.message)
  }
}

export function decodeArchives(day, files, includeOpen = false) {
  const input = { day: Number(day), includeOpen }
  for (const market of markets) input[market] = files[market].toString('base64')
  const result = spawnSync(python, ['-I', decoder], {
    input: JSON.stringify(input), encoding: 'utf8', timeout: 20000, maxBuffer: 4 * 1024 * 1024, windowsHide: true
  })
  if (result.status !== 0) throw Error(day + ' 盘后包解析失败：' +
    (result.error?.message || result.stderr.trim().slice(-200) || '检查 Python 和 lzma'))
  return JSON.parse(result.stdout)
}

function validBars(bars) {
  if (!bars || typeof bars !== 'object') return false
  const sizes = [0, 0, 0, 0]
  for (const [code, values] of Object.entries(bars)) {
    if (!Array.isArray(values) || values.length !== 5 ||
        !values.every(x => Number.isFinite(x) && x > 0)) return false
    const [close, high, low] = values
    if (close < low || close > high || !/^(BK\d{4}|[036]\d{5}|92\d{4})$/.test(code)) return false
    sizes[code.startsWith('BK') ? 0 : code.startsWith('6') ? 1 : code.startsWith('92') ? 2 : 3]++
  }
  return sizes.every(n => n >= 100)
}

async function loadDay(date, current, root, directory, download) {
  const file = join(directory, date + '.json')
  if (!current) {
    try {
      const cached = JSON.parse(await readFile(file, 'utf8'))
      if (cached.date === date && validBars(cached.bars)) return cached.bars
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
    }
  }
  const day = date.replaceAll('-', '')
  const read = async local => {
    const files = {}
    for (const market of markets) {
      files[market] = local ? await readFile(join(root, 'ClosedDownload/day64', market, day + '.dat'))
        : await download(market, day)
    }
    const { bars, opens } = decodeArchives(day, files, true)
    if (!validBars(bars)) throw Error(date + ' 行情记录缺失或异常')
    return { bars, opens }
  }
  // A stale or partial historical client archive can be fetched again. Always
  // request the current session from the feed, even when a cache entry exists.
  const { bars, opens } = current ? await read(false) : await read(true).catch(() => read(false))
  const temp = file + '.' + process.pid + '.tmp'
  try {
    // 保持原有五字段行情兼容，额外保存开盘价供本地 K 线使用。
    await writeFile(temp, JSON.stringify({ date, bars, opens }))
    await rename(temp, file)
  } finally {
    await rm(temp, { force: true })
  }
  return bars
}

export async function dailyHistory(dates, root, { directory = cacheDir, download = downloadArchive } = {}) {
  await mkdir(directory, { recursive: true })
  const history = new Map()
  const latest = dates.at(-1)
  for (const date of [...dates].reverse()) {
    const bars = await loadDay(date, date === latest, root, directory, download)
    for (const [code, [close, high, low, vol, cash]] of Object.entries(bars)) {
      if (!history.has(code)) history.set(code, [])
      history.get(code).unshift({ date, close, high, low, vol, cash })
    }
  }
  return code => history.get(code) ?? []
}
