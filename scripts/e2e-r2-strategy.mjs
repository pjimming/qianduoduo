#!/usr/bin/env node
/**
 * R2 v9 工作区端到端检查（Stream C）。
 *
 * 覆盖：
 * - 选品与配置四分区（screening / allocation / holdings / settings）
 * - 决策与评估三分区（proposals / decisions / results）
 * - 旧深链与旧初筛参数迁移（#holding-reviews、#events、#automation、#calibration）
 * - 无效 section 的 notice 与 replace 规范化
 * - 提案采纳/拒绝弹窗取消时零 POST，且不触发原生 confirm/prompt
 *
 * 前置：先构建前端产物（npx vite build）。本脚本不负责构建。
 * 运行：node scripts/e2e-r2-strategy.mjs
 */

import { chromium } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { openDatabase } = require('../lib/db.js')
const { openScreeningRepository } = require('../server/modules/r2-screening/repository.js')
const { createScreeningService } = require('../server/modules/r2-screening/service.js')
const screeningFixture = require('../test/fixtures/r2-screening/2026-11-07.json')
const { todayShanghai } = require('../lib/metrics.js')

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const chromeCandidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean)
const executablePath = chromeCandidates.find((candidate) => existsSync(candidate))

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function query(url) {
  return new URL(url).searchParams
}

const proposalFixture = {
  id: 900001,
  dedupe_key: 'e2e-cancel-proposal',
  group_key: 'e2e-cancel-group',
  proposal_type: 'holding_switch',
  title: 'E2E 取消验证提案',
  summary: '用于验证取消确认时不会发出任何写请求。',
  action: '切换',
  product_name: '测试产品 A',
  product_code: 'E2E001',
  target_product_code: 'E2E002',
  target_product_name: '测试产品 B',
  amount: 10000,
  evidence_date: '2026-11-07',
  expires_at: '2026-11-14',
  verify_date: '2026-12-07',
  confidence: 82,
  status: 'pending',
  decision_id: null,
  yield_policy_version: null,
  payload: {},
  created_at: '2026-11-08T00:00:00+08:00',
  updated_at: '2026-11-08T00:00:00+08:00',
  accepted_at: null,
  rejected_at: null,
  reject_reason: '',
  executed_at: null,
}

async function waitForSection(page, section) {
  await page.waitForFunction(
    (expected) => new URL(location.href).searchParams.get('section') === expected,
    section,
  )
}

async function gotoSection(page, base, path, section) {
  await page.goto(base + path, { waitUntil: 'domcontentloaded' })
  await waitForSection(page, section)
}

async function main() {
  process.env.R2_OCR = '0'
  const distDir = process.env.E2E_DIST
    ? path.resolve(process.env.E2E_DIST)
    : path.join(root, 'dist')
  if (!existsSync(path.join(distDir, 'index.html'))) {
    throw new Error(`缺少 ${distDir}/index.html，请先构建前端产物`)
  }
  if (!executablePath) {
    throw new Error('没有找到 Chrome/Edge，可设置 CHROME_PATH 后重试')
  }
  // 允许 E2E 使用临时构建目录，而不改动工作区 dist。
  const serverConfig = require('../server/config.js')
  serverConfig.STATIC_DIR = distDir
  const { createServer, resolveProductCsv } = require('../server.js')

  const directory = mkdtempSync(path.join(os.tmpdir(), 'r2-e2e-strategy-'))
  const repository = openDatabase({
    dbPath: path.join(directory, 'e2e.sqlite'),
    productCsvPath: resolveProductCsv(root, { includeUnopened: true }),
    logger: { warn() {} },
  })
  const screeningStore = openScreeningRepository(path.join(directory, 'screening.sqlite'), {
    ledgerPath: repository.dbPath,
    initialize: true,
  })
  const screening = createScreeningService({
    repository: screeningStore,
    enabled: true,
    schedule: false,
    collector: async () => screeningFixture,
    clock: () => new Date('2026-11-07T04:26:00Z'),
    readScreeningPolicy: () => require('../server/modules/r2-strategy/policy-settings.js').readPolicy(repository.db).settings.screening,
  })
  const { applyMigration } = await import('./migrate-r2-strategy.mjs')
  applyMigration({ dbPath: repository.dbPath, screeningPath: path.join(directory, 'screening.sqlite'), backupDir: path.join(directory, 'backups') })
  const { createStrategyRepository } = require('../server/modules/r2-strategy/repository.js')
  const strategyStore = createStrategyRepository(repository.db, { transactionManager: repository.transactionManager })
  const server = createServer({ repository, screening })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`

  // 预填验收需要真实的公开快照；调度在测试中关闭，先同步跑一轮采集。
  screening.manual('e2e-prefill')
  const snapshotDeadline = Date.now() + 15000
  while (!screening.status().current_run && Date.now() < snapshotDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  if (!screening.status().current_run) throw new Error('E2E 初筛快照未生成')

  const browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const errors = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    window.__nativeDialogs = []
    window.confirm = () => {
      window.__nativeDialogs.push('confirm')
      return false
    }
    window.prompt = () => {
      window.__nativeDialogs.push('prompt')
      return null
    }
  })

  try {
    // 1. 三个分区与导航
    await gotoSection(page, base, '/ledger/products?section=screening', 'screening')
    await page.locator('#screening').waitFor()
    assert(
      (await page.locator('.workspace-nav [data-section="screening"][aria-current="page"]').count()) === 1,
      '候选初筛分区导航未高亮',
    )
    assert(
      (await page.locator('#screening .screening').count()) === 1,
      '候选初筛未嵌入公开初筛视图',
    )
    assert(
      (await page.locator('a[href="/ledger/screening"], a[href^="/ledger/screening?"]').count()) === 0,
      '页面仍存在指向 /ledger/screening 的循环链接',
    )

    await gotoSection(page, base, '/ledger/products?section=allocation', 'allocation')
    await page.locator('#allocation').waitFor()
    await page.locator('#allocationCardTitle').waitFor()
    assert(
      (await page.locator('.workspace-nav [data-section="allocation"][aria-current="page"]').count()) === 1,
      '资金配置分区导航未高亮',
    )

    await gotoSection(page, base, '/ledger/products?section=holdings', 'holdings')
    await page.locator('#holding-reviews').waitFor()
    assert(
      (await page.locator('.workspace-nav [data-section="holdings"][aria-current="page"]').count()) === 1,
      '持仓复核分区导航未高亮',
    )
    assert(
      (await page.locator('.holding-view-switch').count()) === 1,
      '持仓复核缺少查看方式切换',
    )

    // 2. 旧初筛参数迁移与去循环链接
    await page.goto(base + '/ledger/screening?tab=history&page=2&term=90', {
      waitUntil: 'domcontentloaded',
    })
    await page.waitForFunction(() => location.pathname === '/ledger/products')
    await waitForSection(page, 'screening')
    const legacy = query(page.url())
    assert(legacy.get('tab') === 'history', '旧初筛 tab 参数未保留')
    assert(legacy.get('page') === '2', '旧初筛 page 参数未保留')
    assert(legacy.get('term') === '90', '旧初筛 term 参数未保留')

    // 3. 持仓旧锚点
    await gotoSection(page, base, '/ledger/products#holding-reviews', 'holdings')
    assert(new URL(page.url()).hash === '#holding-reviews', '持仓锚点被丢弃')

    await gotoSection(page, base, '/ledger/products?view=performance#holding-reviews', 'holdings')
    assert(query(page.url()).get('view') === 'performance', '收益排行 view 参数未保留')
    assert(
      (await page
        .locator('.holding-view-switch .r2-index-link[aria-current="true"]')
        .innerText()).includes('收益排行'),
      '收益排行未选中',
    )

    await gotoSection(page, base, '/ledger/products?section=holdings#events', 'holdings')
    await page.locator('#events').waitFor()
    assert(
      (await page
        .locator('.holding-view-switch .r2-index-link[aria-current="true"]')
        .innerText()).includes('产品事件'),
      '产品事件未选中',
    )

    // 显式 section 优先于旧锚点
    await gotoSection(page, base, '/ledger/products?section=allocation#events', 'allocation')
    assert((await page.locator('#events').count()) === 0, '显式分区未覆盖旧锚点')

    // 4. 决策与评估三分区与旧锚点
    await gotoSection(page, base, '/ledger/evaluation?section=proposals', 'proposals')
    await page.locator('#proposals').waitFor()

    await gotoSection(page, base, '/ledger/evaluation#decisions', 'decisions')
    await page.locator('#decisions').waitFor()

    await gotoSection(page, base, '/ledger/evaluation#automation', 'results')
    await page.locator('#automation').waitFor()
    assert(query(page.url()).get('view') === 'evaluations', '#automation 未落到结果评价')

    await gotoSection(page, base, '/ledger/evaluation#calibration', 'results')
    await page.locator('#calibration').waitFor()
    assert(query(page.url()).get('view') === 'calibration', '#calibration 未落到评价校准')

    await gotoSection(page, base, '/ledger/evaluation?section=results&view=calibration', 'results')
    assert(
      (await page
        .locator('.results-view-switch .r2-index-link[aria-current="true"]')
        .innerText()).includes('评价校准'),
      '结果区未选中评价校准',
    )

    // 5. 无效 section
    await page.goto(base + '/ledger/products?section=bogus', { waitUntil: 'domcontentloaded' })
    await waitForSection(page, 'allocation')
    assert(query(page.url()).get('notice') === 'invalid-section', '无效分区未写入 notice')
    await page.locator('.r2-inline-notice').waitFor()
    await page.getByRole('button', { name: '知道了' }).click()
    await page.waitForFunction(
      () => !new URL(location.href).searchParams.has('notice'),
    )

    await page.goto(base + '/ledger/evaluation?section=bogus&view=calibration', {
      waitUntil: 'domcontentloaded',
    })
    await waitForSection(page, 'proposals')
    assert(query(page.url()).get('notice') === 'invalid-section', '无效评估分区未写入 notice')

    // 6. 取消提案确认 = 零 POST，且不触发原生弹窗
    await page.route('**/api/dashboard/sections**', async (route) => {
      const response = await route.fetch()
      const payload = await response.json()
      payload.workspace?.holding_reviews?.push({ product_code: 'E2E0', product_name: '测试持仓产品名称' })
      payload.decision_proposals = {
        generated_for: todayShanghai(),
        proposals: [proposalFixture],
        pending: [proposalFixture],
        accepted: [],
        executed: [],
        history: [],
        summary: { pending: 1, accepted: 0, executed: 0, rejected: 0, expired: 0 },
      }
      await route.fulfill({ response, json: payload })
    })
    const writes = []
    page.on('request', (request) => {
      if (
        request.method() !== 'GET' &&
        request.url().includes('/api/decision-proposals/')
      ) {
        writes.push(`${request.method()} ${request.url()}`)
      }
    })

    await page.goto(base + '/ledger/evaluation?section=proposals', {
      waitUntil: 'networkidle',
    })
    await page.locator('[data-testid="proposal-adopt"]').waitFor()

    await page.locator('[data-testid="proposal-reject"]').click()
    await page.locator('.confirm-dialog').waitFor()
    await page.getByRole('button', { name: '取消', exact: true }).click()
    await page.locator('.confirm-dialog').waitFor({ state: 'detached' })
    assert(writes.length === 0, `取消拒绝产生了写请求：${writes.join(', ')}`)

    await page.locator('[data-testid="proposal-adopt"]').click()
    await page.locator('.confirm-dialog').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.confirm-dialog').waitFor({ state: 'detached' })
    assert(writes.length === 0, `Esc 取消采纳产生了写请求：${writes.join(', ')}`)

    const nativeDialogs = await page.evaluate(() => window.__nativeDialogs)
    assert(
      Array.isArray(nativeDialogs) && nativeDialogs.length === 0,
      `提案弹窗仍调用原生 confirm/prompt：${JSON.stringify(nativeDialogs)}`,
    )

    // 7. 基础可读性与横向溢出（1280 宽）
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    )
    assert(overflow <= 1, `1280 宽出现横向溢出：${overflow}px`)
    const tiny = await page.locator('.workspace-nav').evaluate((root) => {
      return [root, ...root.querySelectorAll('*')]
        .filter((element) => {
          const style = getComputedStyle(element)
          const hasText = Array.from(element.childNodes).some(
            (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
          )
          return hasText && Number.parseFloat(style.fontSize) < 12
        })
        .map((element) => element.textContent?.trim().slice(0, 30))
    })
    assert(tiny.length === 0, `分区导航存在低于 12px 的文字：${tiny.join(' / ')}`)

    // 8. 真正调用策略写接口，确认 v9 工作区可重算且不展示旧配置金额。
    strategyStore.transition({ operationKey: 'e2e-activate', expectedSeq: 0, mode: 'v9' })
    const compatibleProducts = await page.request.get(base + '/api/dashboard/products')
    const compatiblePayload = await compatibleProducts.json()
    assert(compatibleProducts.ok() && compatiblePayload.strategy_recommendation?.mode === 'v9' &&
      compatiblePayload.strategy_recommendation?.allocation_and_holding_reviews === 'legacy', '旧产品 API 缺少 v9 兼容标记')
    await page.goto(base + '/ledger/products?section=allocation&channel=TEST&code=E2E001', { waitUntil: 'networkidle' })
    await page.locator('[data-testid="strategy-workspace"]').waitFor()
    assert(await page.locator('#allocationCardTitle').count() === 0, 'v9 仍展示旧策略配置金额')
    const responsePromise = page.waitForResponse(response => response.url().endsWith('/api/r2-strategy/recompute'))
    await page.getByRole('button', { name: '重算当前策略', exact: true }).click()
    const recompute = await responsePromise
    assert(recompute.ok(), `v9 重算失败 ${recompute.status()} ${(await recompute.text()).slice(0, 500)}`)
    await page.getByText('本金＋已到账收益', { exact: true }).waitFor()
    const captures = path.join(root, 'run', 'acceptance-ui')
    mkdirSync(captures, { recursive: true })
    for (const width of [1280, 1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      for (const theme of ['light', 'dark']) {
        await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme)
        await page.waitForTimeout(350)
        const contrasts = await page.locator('#allocation button:not(:disabled), .r2-head-actions .button').evaluateAll(elements => {
          const rgb = value => (value.match(/[\d.]+/g) || []).slice(0, 3).map(Number)
          const light = values => values.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0)
          return elements.filter(e => e.getClientRects().length).map(e => {
            const style = getComputedStyle(e)
            let parent = e, bg = style.backgroundColor
            while (/rgba.*0\)$/.test(bg) && parent.parentElement) { parent = parent.parentElement; bg = getComputedStyle(parent).backgroundColor }
            const a = light(rgb(style.color)), b = light(rgb(bg))
            return { text: e.textContent.trim().slice(0, 25), color: style.color, background: bg, ratio: (Math.max(a,b)+.05)/(Math.min(a,b)+.05) }
          })
        })
        assert(contrasts.every(item => item.ratio >= 4.5), '按钮对比不足 ' + theme + ': ' + JSON.stringify(contrasts.filter(item => item.ratio < 4.5)))
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
        assert(overflow <= 1, '策略工作区横向溢出 ' + width + ' ' + theme + ': ' + overflow)
        const tiny = await page.locator('#allocation').evaluate(root => [...root.querySelectorAll('*')].filter(element => {
          const style = getComputedStyle(element)
          return element.getClientRects().length && [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) && parseFloat(style.fontSize) < 12
        }).map(element => element.textContent?.slice(0, 30)))
        assert(tiny.length === 0, '策略工作区存在小字 ' + tiny.join(' / '))
        await page.screenshot({ path: path.join(captures, 'allocation-' + width + '-' + theme + '.png'), fullPage: true })
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 })
    // 候选初筛入口即预取策略快照，资金配置标签直接显示可分配金额，不需要先进入该分区。
    await gotoSection(page, base, '/ledger/products?section=screening', 'screening')
    const allocationMeta = page.locator('.workspace-nav [data-section="allocation"] .workspace-nav-meta')
    await allocationMeta.waitFor()
    assert(
      ((await allocationMeta.textContent()) || '').includes('可分配 ¥'),
      '候选初筛未预取资金配置金额',
    )
    await gotoSection(page, base, '/ledger/products?section=holdings', 'holdings')
    await page.locator('[data-testid="strategy-workspace"]').waitFor()
    assert(await page.locator('.holding-review-body').count() === 0, 'v9 证据待核时不应回退到旧复核')

    // 9. 11 个合成持仓批次覆盖退出、待核、锁定和持有，验证可处理入口。
    let strategyStale = false
    let referenceReturnPct = 0.0380187244
    await page.route('**/api/r2-strategy/workspace', async route => {
      const response = await route.fetch(); const payload = await response.json()
      payload.stale = strategyStale
      payload.result.monitoring.rows = Array.from({length: 11}, (_, i) => ({ lot_id: 'synthetic-lot-' + i, product_code: 'E2E' + i, identity: i === 10 ? null : {source:'cmb',channel:'TEST',code:'E2E' + i}, state: ['exit_required','exit_at_open','exit_rules_pending','evidence_pending','hold'][i % 5], action:'观察',planned_action:'verify_holding',yield_1m: i % 2 ? '2.50' : '2.10',performance_date:'2026-11-07',next_verify_date:'2026-11-09',summary:'合成验收数据：此批次用于检查交互，不是银行事实。',requires_user_action:true,fingerprint:'synthetic' }))
      Object.assign(payload.result.monitoring.rows[3], { identity: null, yield_1m: null, performance_date: null })
      Object.assign(payload.result.monitoring.rows[0], { amount: 1000, exit_conditions: {
        status: 'met', operator: 'all', checks: { recent_return: 'met', monthly_yield: 'met', declining_windows: 'met' },
        recent_return_threshold_pct: 0.04410959, monthly_yield_threshold_pct: 2.3,
        performance: { '6m': '3.00', '3m': '2.50', '1m': '2.10' },
        recent: { start_date: '2026-10-30', end_date: '2026-11-06', days: 7, return_pct: 0.01 },
      } })
      Object.assign(payload.result.monitoring.rows[4], { yield_1m: '2.30', observation: {
        version: 2, state: 'watch', threshold_pct: 2.5, recent_return_threshold_pct: 2.15 * 7 / 365, reasons: ['recent_yield_weak'],
        metrics: { version: 2, basis: 'cumulative_change_over_start_unit', recent: { status: 'available', reason: null,
          start_date: '2026-10-30', end_date: '2026-11-06', days: 7, return_pct: 1.23 * 7 / 365, annualized_pct: 1.23,
          interval_count: 5, zero_count: 3, negative_count: 1 }, trend: { status: 'pending', reason: 'month_end_missing' } },
      } })
      Object.assign(payload.result.monitoring.rows[9], { observation: {
        version: 1, state: 'pending', threshold_pct: 2.5, reasons: [], metrics: null,
      } })
      Object.assign(payload.result.monitoring.rows[1], { product_code: 'E2E0', amount: 2500, yield_1m: '2.10' })
      const met = payload.result.monitoring.rows[0].exit_conditions
      Object.assign(payload.result.monitoring.rows[1], { exit_conditions: met, redemption: { earliest_redeem_date: '2027-01-19' } })
      Object.assign(payload.result.monitoring.rows[2], { exit_conditions: met })
      Object.assign(payload.result.monitoring.rows[4], { exit_conditions: {
        ...met, status: 'not_met', checks: { ...met.checks, monthly_yield: 'not_met' },
      } })
      Object.assign(payload.result.monitoring.rows[5], { state: 'hold', exit_conditions: {
        ...met, status: 'not_met', checks: { recent_return: 'not_met', monthly_yield: 'not_met', declining_windows: 'not_met' },
        performance: { '6m': '2.10', '3m': '2.30', '1m': '2.50' },
        recent: { ...met.recent, return_pct: 0.086364 },
      } })
      Object.assign(payload.result.monitoring.rows[6], { exit_conditions: {
        ...met, status: 'pending', checks: { recent_return: 'pending', monthly_yield: 'pending', declining_windows: 'pending' }, recent: null,
      } })
      Object.assign(payload.result.monitoring.rows[7], { exit_conditions: {
        ...met, status: 'pending', checks: { ...met.checks, recent_return: 'pending' }, recent: null,
      } })
      Object.assign(payload.result.monitoring.rows[8], { product_code: 'E2E3', identity: null, yield_1m: null, performance_date: null })
      Object.assign(payload.result.monitoring.rows[9], { yield_1m: '10.10' })
      await route.fulfill({response,json:payload})
    })
    await page.route('**/api/r2-strategy/holding-weekly-nav', async route => {
      const workspace = await (await route.fetch({ url: base + '/api/r2-strategy/workspace' })).json()
      await route.fulfill({ json: { date: workspace.business_date, status: 'checked', products: [
        { code: 'E2E7', channel: 'TEST', status: 'calculated', return_pct: referenceReturnPct, below_threshold: referenceReturnPct < 0.04410959,
          start_date: '2026-10-30', end_date: '2026-11-06', source_url: 'https://cfweb.paas.cmbchina.com/' },
      ] } })
    })
    await page.goto(base + '/ledger/products?section=holdings', {waitUntil:'networkidle'})
    await page.locator('[data-testid="strategy-workspace"]').waitFor()
    await page.getByRole('heading', { name: '持仓产品复核' }).waitFor()
    const holdingRows = page.locator('.strategy-table-wrap tbody tr')
    assert(await holdingRows.count() === 9, '主表应按产品合并持仓')
    const merged = holdingRows.filter({ has: page.getByRole('rowheader', { name: 'E2E0 测试持仓产品名称', exact: true }) })
    await merged.getByText('¥3,500.00', { exact: true }).waitFor()
    await merged.getByText('准备退出', { exact: true }).waitFor()
    const holdingTags = merged.getByRole('list', { name: '三项续持指标' })
    assert(await holdingTags.getByRole('listitem').count() === 3, '默认显示三项续持指标标签')
    await holdingTags.getByText('7日收益 0.010000% 未达标', { exact: true }).waitFor()
    await holdingTags.getByText('1月年化 未达标', { exact: true }).waitFor()
    await holdingTags.getByText('6/3/1月趋势 未达标', { exact: true }).waitFor()
    const exitNotMet = holdingRows.filter({ has: page.getByRole('rowheader', { name: 'E2E5', exact: true }) })
    await exitNotMet.getByText('7日收益 0.086364% 达标', { exact: true }).waitFor()
    await exitNotMet.getByText('1月年化 达标', { exact: true }).waitFor()
    await exitNotMet.getByText('6/3/1月趋势 达标', { exact: true }).waitFor()
    await exitNotMet.getByText('达到续持门槛', { exact: true }).waitFor()
    assert(await exitNotMet.getByRole('button', { name: '生成退出提案' }).count() === 0, '续持达标的持仓不能提供退出提案按钮')
    const pending = holdingRows.filter({ has: page.getByRole('rowheader', { name: 'E2E6', exact: true }) })
    for (const name of ['7日收益', '1月年化', '6/3/1月趋势']) {
      await pending.getByText(`${name} 待核`, { exact: true }).waitFor()
    }
    await merged.getByText('查看退出条件与阈值', { exact: true }).click()
    await merged.getByText('6月 / 3月 / 1月年化 3.00% / 2.50% / 2.10%', { exact: true }).waitFor()
    await merged.getByText('7日总收益率 < 0.04410959%', { exact: true }).waitFor()
    await merged.getByText('1月年化 < 2.3%', { exact: true }).waitFor()
    const reference = holdingRows.filter({ has: page.getByRole('rowheader', { name: 'E2E7', exact: true }) })
    await reference.getByText('7日收益 0.038019% 未达标（参考）', { exact: true }).waitFor()
    await reference.getByText('退出条件待核', { exact: true }).waitFor()
    await reference.getByText('查看退出条件与阈值', { exact: true }).click()
    await reference.getByRole('link', { name: '招行公开净值' }).waitFor()
    await reference.getByText('2026-10-30 至 2026-11-06 · 低于阈值', { exact: false }).waitFor()
    assert(await reference.getByRole('button', { name: '生成退出提案' }).count() === 0, '公开复算只展示参考值')
    await page.getByText('未匹配同份额证据', { exact: true }).waitFor()
    assert(!await merged.getByRole('button', { name: '生成退出提案' }).isVisible(), '默认不展开赎回安排')
    const holdingGeometry = () => page.locator('.strategy-holdings-table').evaluate(table => ({
      columns: [...table.tHead.rows[0].cells].map(cell => [cell.getBoundingClientRect().x, cell.getBoundingClientRect().width]),
      rowText: [...table.tBodies[0].rows[0].cells].slice(0, 5).map(cell => {
        const text = document.createRange()
        text.selectNodeContents(cell)
        return text.getBoundingClientRect().y - cell.parentElement.getBoundingClientRect().y
      }),
    }))
    const redemption = merged.getByText('查看赎回安排', { exact: true })
    for (const theme of ['light','dark']) {
      await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme)
      await page.waitForTimeout(350)
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${theme} 持仓页横向溢出`)
      const before = await holdingGeometry()
      await redemption.click()
      await merged.getByText('¥2,500.00 · 锁定中 · 到期核验退出', { exact: true }).waitFor()
      assert(JSON.stringify(await holdingGeometry()) === JSON.stringify(before), `${theme} 展开赎回安排后表格列或摘要位置变化`)
      await page.screenshot({path:path.join(captures,'holdings-11-1280-' + theme + '.png'),fullPage:true})
      await redemption.click()
      assert(JSON.stringify(await holdingGeometry()) === JSON.stringify(before), `${theme} 折叠赎回安排后表格位置变化`)
    }
    await redemption.click()
    const warning = page.locator('.strategy-holdings-table tbody tr').filter({ hasText: 'E2E4' })
    await warning.getByText('收益预警 · 观察', { exact: true }).waitFor()
    assert(await warning.getByRole('button', { name: '生成退出提案' }).count() === 0, '收益预警不能提供退出提案按钮')
    await warning.getByText('查看收益证据', { exact: true }).click()
    await warning.getByText('7日涨跌幅 0.023589%', { exact: true }).waitFor()
    await warning.getByText('预警参考线 0.04123288%', { exact: true }).waitFor()
    await warning.getByText('零、负收益次数仅作展示，不单独触发预警。', { exact: true }).waitFor()
    await warning.getByText('5个披露区间：零收益3次，负收益1次', { exact: true }).waitFor()
    await warning.getByText('月度趋势：完整月份端点不足', { exact: true }).waitFor()
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme)
      await page.setViewportSize({ width: 1280, height: 900 })
      const visual = await page.locator('.strategy-holdings-table').evaluate(table => {
        const rgb = value => (value.match(/[\d.]+/g) || []).slice(0, 3).map(Number)
        const light = values => values.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0)
        return [...table.querySelectorAll('.strategy-exit-tag, .strategy-observation-watch, .strategy-observation summary, .strategy-observation small')]
          .filter(e => e.getClientRects().length).map(e => {
            const style = getComputedStyle(e)
            let parent = e, bg = style.backgroundColor
            while (/rgba.*0\)$/.test(bg) && parent.parentElement) { parent = parent.parentElement; bg = getComputedStyle(parent).backgroundColor }
            const a = light(rgb(style.color)), b = light(rgb(bg))
            return { text: e.textContent.trim().slice(0, 40), size: parseFloat(style.fontSize), ratio: (Math.max(a,b)+.05)/(Math.min(a,b)+.05) }
          })
      })
      assert(visual.every(row => row.size >= 12 && row.ratio >= 4.5), '预警字号或对比度不达标 ' + theme + ': ' + JSON.stringify(visual))
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), '预警展开后页面横向溢出')
      await page.screenshot({ path: path.join(captures, 'holding-observation-1280-' + theme + '.png'), fullPage: true })
    }
    const yieldSort = page.getByRole('button', { name: '近 1 月年化', exact: true })
    for (const direction of ['ascending', 'descending']) {
      await yieldSort.click()
      assert(await page.getByRole('columnheader', { name: '近 1 月年化' }).getAttribute('aria-sort') === direction, '排序方向应可读')
      const values = (await holdingRows.locator('td:nth-child(3)').allTextContents()).map(value => value.trim())
      const expected = values.filter(value => value.includes('%')).sort((a, b) =>
        (parseFloat(a) - parseFloat(b)) * (direction === 'ascending' ? 1 : -1))
      assert(values.join('|') === [...expected, '未获取到'].join('|'), '年化应按数值排序，缺失项置底')
    }
    await merged.getByText('¥2,500.00 · 锁定中 · 到期核验退出', { exact: true }).waitFor()
    await page.route('**/api/r2-strategy/proposals', async route => route.fulfill({json:{created:[],blockers:['fees_unverified']}}))
    await merged.getByRole('button',{name:'生成退出提案',exact:true}).click()
    await page.getByText('退出提案暂不可生成：费用待核', {exact:true}).waitFor()

    for (const value of [0.086364, 0.04410959]) {
      referenceReturnPct = value
      await page.reload({ waitUntil: 'networkidle' })
      await reference.getByText(`7日收益 ${value.toFixed(6)}% 达标（参考）`, { exact: true }).waitFor()
      await reference.getByText('退出条件待核', { exact: true }).waitFor()
      assert(await reference.getByRole('button', { name: '生成退出提案' }).count() === 0, '参考达标状态不得改变策略退出结论')
    }

    // 10. 持仓账本按批次显示同一产品的不同赎回状态，旧快照不展示标记。
    await page.route('**/api/dashboard/sections**', async route => {
      const response = await route.fetch()
      const payload = await response.json()
      if (payload.workspace?.holdings) {
        payload.workspace.holdings = [0, 1, 2, 4, 7].map(i => ({
          id: i + 1, lot_id: 'synthetic-lot-' + i, product_code: 'E2E' + (i === 1 ? 0 : i),
          product_name: '验收持仓 ' + i, amount: 2500, risk_level: 'R2', term_days: 90,
          purchase_date: '2026-11-07', maturity_date: '2027-01-19',
        }))
      }
      await route.fulfill({ response, json: payload })
    })
    await gotoSection(page, base, '/ledger/trades?section=holdings', 'holdings')
    const tradeHoldings = page.locator('#holdings .rw-table')
    const lot = i => tradeHoldings.getByRole('row').filter({ hasText: '验收持仓 ' + i })
    await lot(0).getByText('准备退出', { exact: true }).waitFor()
    const lockedMark = lot(1).getByRole('link', { name: /到期复核退出/ })
    await lockedMark.waitFor()
    await lot(1).getByText('最早赎回 2027-01-19', { exact: true }).waitFor()
    await lot(2).getByText('赎回窗口待核', { exact: true }).waitFor()
    await lot(7).getByText('退出条件待核', { exact: true }).waitFor()
    assert(await lot(4).locator('.r2-exit-mark').count() === 0, '未触发退出的批次不能显示退出标记')
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme)
      await page.waitForTimeout(350)
      const visual = await tradeHoldings.locator('.r2-exit-mark, .holding-exit-date').evaluateAll(elements => {
        const luminance = color => color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => {
          const channel = value / 255
          return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4
        }).reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0)
        return elements.map(element => {
          const style = getComputedStyle(element)
          let background = element
          while (getComputedStyle(background).backgroundColor === 'rgba(0, 0, 0, 0)' && background.parentElement) {
            background = background.parentElement
          }
          const a = luminance(style.color), b = luminance(getComputedStyle(background).backgroundColor)
          return { text: element.textContent.trim(), size: parseFloat(style.fontSize), ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) }
        })
      })
      assert(visual.every(item => item.size >= 12 && item.ratio >= 4.5), '退出标记字号或对比度不达标 ' + theme + ': ' + JSON.stringify(visual))
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), '退出标记导致页面横向溢出')
      await tradeHoldings.scrollIntoViewIfNeeded()
      await page.screenshot({ path: path.join(captures, 'trade-holdings-exit-1280-' + theme + '.png') })
    }
    await lockedMark.focus()
    await lockedMark.press('Enter')
    await page.locator('.strategy-holdings-table .r2-exit-mark').filter({ hasText: /^准备退出$/ }).first().waitFor()
    strategyStale = true
    await gotoSection(page, base, '/ledger/trades?section=holdings', 'holdings')
    await page.getByText('暂无有效的当前巡检，请在持仓复核中重算。', { exact: true }).waitFor()
    assert(await tradeHoldings.locator('.r2-exit-mark').count() === 0, '过期快照不得展示退出标记')

    // 11. 设置标签通过真实接口读取、修改、持久化并交给下一次初筛。
    await gotoSection(page, base, '/ledger/products?section=settings', 'settings')
    const settings = page.locator('#settings')
    const exitRate = settings.locator('[name="exit.recent_return_threshold_pct"]')
    const entryRate = settings.locator('[name="screening.min_monthly_yield"]')
    const save = settings.getByRole('button', { name: '保存策略设置' })
    await exitRate.waitFor()
    assert(await save.isDisabled(), '无修改时允许保存策略')
    await exitRate.fill('0.05')
    await entryRate.fill('3')
    await save.click()
    await settings.getByRole('link', { name: '前往刷新初筛' }).waitFor()
    await page.reload()
    await exitRate.waitFor()
    assert(await exitRate.inputValue() === '0.05' && await entryRate.inputValue() === '3', '重载后策略参数没有保留')
    const previousScreening = screening.status().current_run.id
    assert(screening.status().screening_policy_stale, '未提示旧初筛按历史参数生成')
    const refreshed = screening.manual('e2e-policy-settings')
    await page.waitForFunction(async id => {
      const response = await fetch('/api/r2-screening/status')
      return (await response.json()).current_run?.id === id
    }, refreshed.run.id)
    assert(screening.status().current_run.id !== previousScreening &&
      !screening.status().screening_policy_stale &&
      screening.status().current_run.input.screening_policy.min_monthly_yield === 3, '初筛未使用保存的准入线')
    await settings.getByRole('button', { name: '填入默认值' }).click()
    assert(await exitRate.inputValue() === '0.04410959', '填入的默认参数不符')
    await settings.getByRole('button', { name: '撤销修改' }).click()
    assert(await exitRate.inputValue() === '0.05', '撤销没有恢复上次保存值')
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme)
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.waitForTimeout(250)
      const layout = await settings.evaluate(element => ({
        overflow: document.documentElement.scrollWidth - innerWidth,
        smallest: Math.min(...[...element.querySelectorAll('legend, label, small, input, button')].map(item => parseFloat(getComputedStyle(item).fontSize))),
      }))
      assert(layout.overflow <= 1 && layout.smallest >= 12, '策略设置页面宽度或字号不合规 ' + theme)
      await page.screenshot({ path: path.join(captures, 'strategy-settings-1280-' + theme + '.png'), fullPage: true })
    }

    assert(errors.length === 0, `页面运行出错：${errors.join(' / ')}`)
    console.log('e2e-r2-strategy: 全部通过')
  } finally {
    await browser.close()
    await new Promise((resolve) => server.close(resolve))
    screeningStore.close?.()
    repository.close()
    try {
      rmSync(directory, { recursive: true, force: true })
    } catch (error) {
      // Windows 可能在 SQLite/浏览器句柄释放前短暂锁定临时目录；断言已全部
      // 完成后，清理失败不应把通过的 E2E 改判为失败。
      if (!['EPERM', 'EBUSY'].includes(error.code)) throw error
      console.warn(`e2e-r2-strategy: 临时目录清理失败（${error.code}）：${directory}`)
    }
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
