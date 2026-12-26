import { briefFixtureService, marketBriefSmoke } from './e2e-market-briefs.mjs'
import { stockStrengthFixture, stockStrengthSmoke, stockJobFixture } from './e2e-stock-strength.mjs'
/**
 * 端到端冒烟：用本机 Chrome/Edge 验证
 * - 报告库 → 正文检索 → 报告直达（无 iframe）
 * - 报告目录、键盘切换、返回报告库后的样式清理
 * - 首页简报和强势股能正常加载
 *
 * 运行前会执行 npm run build（见 package.json 的 pretest:e2e）。
 */

import { chromium } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const { createServer } = require('../server.js')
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

async function assertFontFloor(page, selector, label) {
  const offenders = await page.locator(selector).evaluate((root) => {
    return [root, ...Array.from(root.querySelectorAll('*'))]
      .filter((element) => {
        const style = getComputedStyle(element)
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          !element.getClientRects().length
        ) {
          return false
        }
        const hasDirectText = Array.from(element.childNodes).some(
          (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
        )
        return hasDirectText && Number.parseFloat(style.fontSize) < 12
      })
      .slice(0, 8)
      .map((element) => ({
        tag: element.tagName.toLowerCase(),
        text: element.textContent?.trim().slice(0, 40) || '',
        size: getComputedStyle(element).fontSize,
      }))
  })
  assert(
    offenders.length === 0,
    `${label}存在低于 12px 的信息文字：${JSON.stringify(offenders)}`,
  )
}

async function assertResponsiveHomeLink(page, selector, expectedHref, label) {
  const link = page.locator(selector)
  assert((await link.count()) === 1, `${label}应有且仅有一个首页链接`)
  assert(await link.isVisible(), `${label}的首页链接不可见`)
  assert(
    (await link.getAttribute('href')) === expectedHref,
    `${label}的首页链接路径不正确`,
  )

  await link.focus()
  const state = await link.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return {
      focused: document.activeElement === element,
      fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
      insideViewport:
        rect.left >= -1 &&
        rect.top >= -1 &&
        rect.right <= window.innerWidth + 1 &&
        rect.bottom <= window.innerHeight + 1,
    }
  })
  assert(state.focused, `${label}的首页链接不可键盘聚焦`)
  assert(state.fontSize >= 12, `${label}的首页链接字号低于 12px`)
  assert(state.insideViewport, `${label}的首页链接超出当前视口`)

  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
    `${label}出现横向溢出`,
  )
}

async function assertNoLargeLightSurface(page, selector, label) {
  const surfaces = await page.locator(selector).first().evaluate((root) => {
    const isLightPaint = (value) => {
      for (const match of value.matchAll(
        /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/g,
      )) {
        const alpha = match[4] === undefined ? 1 : Number(match[4])
        if (
          alpha >= 0.45 &&
          Number(match[1]) >= 210 &&
          Number(match[2]) >= 210 &&
          Number(match[3]) >= 210
        ) {
          return true
        }
      }
      return false
    }

    return [root, ...Array.from(root.querySelectorAll('*'))]
      .filter((element) => {
        if (
          !(element instanceof HTMLElement) &&
          !(element instanceof SVGElement)
        ) {
          return false
        }
        if (
          element.closest('svg') ||
          element.tagName === 'IMG' ||
          element.closest('[aria-hidden="true"]')
        ) {
          return false
        }
        const rect = element.getBoundingClientRect()
        const style = getComputedStyle(element)
        if (
          rect.width * rect.height < 5000 ||
          style.display === 'none' ||
          style.visibility === 'hidden'
        ) {
          return false
        }
        return (
          isLightPaint(style.backgroundColor) ||
          isLightPaint(style.backgroundImage)
        )
      })
      .slice(0, 6)
      .map((element) => ({
        tag: element.tagName.toLowerCase(),
        className:
          typeof element.className === 'string'
            ? element.className
            : element.getAttribute('class') || '',
        background: getComputedStyle(element).backgroundColor,
        backgroundImage: getComputedStyle(element).backgroundImage.slice(0, 160),
      }))
  })
  assert(
    surfaces.length === 0,
    `${label}仍存在大面积浅色表面：${JSON.stringify(surfaces)}`,
  )
}

async function main() {
  if (!existsSync(path.join(root, 'dist', 'index.html'))) {
    throw new Error('缺少 dist/index.html，请先执行 npm run build')
  }
  if (!executablePath) {
    throw new Error('没有找到 Chrome/Edge，可设置 CHROME_PATH 后重试')
  }

  const server = createServer({
    marketBriefs: briefFixtureService,
    stockStrength: stockStrengthFixture,
    stockStrengthJob: stockJobFixture(),
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const consoleErrors = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => consoleErrors.push(error.message))

  try {
    await marketBriefSmoke(page, base, assertFontFloor)
    await stockStrengthSmoke(page, base, assertFontFloor)

    await page.goto(`${base}/investment/research`, { waitUntil: 'networkidle' })
    await page.waitForSelector('.library-page')
    const cards = await page.locator('.report-card').count()
    const reportManifest = JSON.parse(
      readFileSync(path.join(root, 'src', 'data', 'stockReports.json'), 'utf8'),
    )
    const expectedReports = Number(reportManifest.count ?? reportManifest.reports?.length)
    assert(
      cards === expectedReports,
      `报告库应有 ${expectedReports} 张卡片，实际 ${cards}`,
    )
    const legacyReport = await fetch(
      `${base}/research/stocks/${encodeURIComponent(reportManifest.reports[0].file)}`,
    )
    assert(legacyReport.status === 404, '旧静态报告地址仍然可访问')
    const legacyNav = await fetch(`${base}/research/scripts/report-nav.js`)
    assert(legacyNav.status === 404, '旧静态报告导航仍然可访问')

    await page.fill('.library-search input', '合同负债')
    await page.waitForSelector('.body-hit', { timeout: 15000 })
    const hits = await page.locator('.body-hit').count()
    assert(hits > 0, '正文检索没有返回结果')

    await page.locator('.body-hit').first().click()
    await page.waitForSelector('.rp-doc')
    assert(
      (await page.locator('.back-to-top').count()) === 0,
      '报告阅读页不应显示全局回到顶部悬浮球',
    )
    assert(new URL(page.url()).hash.length > 1, '正文命中没有跳到章节锚点')
    assert(
      (await page.locator('iframe').count()) === 0,
      '报告页不应出现 iframe',
    )
    assert(
      (await page.locator('style[data-report-doc]').count()) === 1,
      '报告样式没有按篇挂载',
    )
    assert(
      (await page.locator('.rp-doc [data-report-page-home]').count()) === 0,
      '应用内报告正文重复显示静态首页链接',
    )
    assert(
      (await page
        .locator('.reader-topbar-actions a[href*="/research/stocks/"]')
        .count()) === 0,
      '报告阅读页仍存在静态原文入口',
    )
    assert(
      !(await page.locator('.reader-topbar-actions').innerText()).includes('原文'),
      '报告顶部操作区仍显示“原文”',
    )

    const reportMobilePage = await browser.newPage({
      viewport: { width: 390, height: 844 },
    })
    reportMobilePage.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text())
    })
    reportMobilePage.on('pageerror', (error) => consoleErrors.push(error.message))
    try {
      await reportMobilePage.goto(page.url(), { waitUntil: 'networkidle' })
      await reportMobilePage.waitForSelector('.rp-doc')
      assert(
        (await reportMobilePage
          .locator('.reader-topbar-actions a[href*="/research/stocks/"]')
          .count()) === 0,
        '移动端报告阅读页仍存在静态原文入口',
      )
      await assertFontFloor(reportMobilePage, '.reader-topbar', '报告阅读页移动端')
      assert(
        await reportMobilePage.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth + 1,
        ),
        '报告阅读页移动端出现横向溢出',
      )
    } finally {
      await reportMobilePage.close()
    }

    const staticReportPage = await browser.newPage({
      viewport: { width: 1280, height: 900 },
    })
    staticReportPage.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text())
    })
    staticReportPage.on('pageerror', (error) => consoleErrors.push(error.message))
    try {
      const staticReportUrl = pathToFileURL(
        path.join(root, 'report', reportManifest.reports[0].file),
      ).href
      await staticReportPage.goto(staticReportUrl, { waitUntil: 'load' })
      await assertResponsiveHomeLink(
        staticReportPage,
        '[data-report-page-home]',
        '../research/index.html',
        '桌面端静态报告',
      )
      await staticReportPage.setViewportSize({ width: 390, height: 844 })
      await staticReportPage.reload({ waitUntil: 'load' })
      await assertResponsiveHomeLink(
        staticReportPage,
        '[data-report-page-home]',
        '../research/index.html',
        '移动端静态报告',
      )
      await Promise.all([
        staticReportPage.waitForURL(/\/research\/index\.html$/u),
        staticReportPage.locator('[data-report-page-home]').click(),
      ])
      await staticReportPage.waitForSelector('.report-grid')
      assert(
        (await staticReportPage.title()).includes('股票调研报告库'),
        '静态报告返回首页后没有进入独立报告库',
      )
    } finally {
      await staticReportPage.close()
    }

    const techMapPage = await browser.newPage({
      viewport: { width: 1280, height: 900 },
    })
    techMapPage.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text())
    })
    techMapPage.on('pageerror', (error) => consoleErrors.push(error.message))
    try {
      for (const viewport of [
        { width: 1280, height: 900, label: '桌面端' },
        { width: 390, height: 844, label: '移动端' },
      ]) {
        await techMapPage.setViewportSize(viewport)
        for (const view of ['index.html', 'tree.html', 'table.html']) {
          await techMapPage.goto(
            pathToFileURL(
              path.join(root, 'public', 'research', 'techmap', view),
            ).href,
            { waitUntil: 'load' },
          )
          await techMapPage.waitForSelector('#vn')
          await assertResponsiveHomeLink(
            techMapPage,
            '#vn [data-research-home]',
            '../../../research/index.html',
            `${viewport.label}科技图谱 ${view}`,
          )
          assert(
            (await techMapPage
              .locator('#vn a:not([data-research-home])')
              .count()) === 3,
            `${viewport.label}科技图谱 ${view} 的版本切换不完整`,
          )
          assert(
            (await techMapPage.locator('#vn a[aria-current="page"]').count()) === 1,
            `${viewport.label}科技图谱 ${view} 缺少当前版本标记`,
          )
          await assertFontFloor(techMapPage, '#vn', `科技图谱 ${view}`)
        }
      }

      await techMapPage.goto(
        pathToFileURL(
          path.join(root, 'public', 'research', 'techmap', 'index.html'),
        ).href,
        { waitUntil: 'load' },
      )
      await Promise.all([
        techMapPage.waitForURL(/\/research\/index\.html$/u),
        techMapPage.locator('#vn [data-research-home]').click(),
      ])
      await techMapPage.waitForSelector('.report-grid')
      assert(
        (await techMapPage.title()).includes('股票调研报告库'),
        '科技图谱返回首页后没有进入独立报告库',
      )
    } finally {
      await techMapPage.close()
    }

    const firstSlug = await page.locator('.rp-doc').getAttribute('data-report-slug')
    await page.waitForSelector('.reader-outline-rail')
    const outlineItems = await page.locator('.reader-outline-list a').count()
    assert(outlineItems >= 4, `目录项过少：${outlineItems}`)

    await page.locator('.report-switcher-trigger').click()
    await page.waitForSelector('.report-switcher-pop')
    await page.locator('.report-switcher-search input').fill('AI短剧')
    const shortDramaReport = page.locator('.report-switcher-item').filter({
      has: page.locator('.report-switcher-title').filter({ hasText: 'AI短剧' }),
    }).first()
    await shortDramaReport.click()
    await page.waitForFunction(
      (slug) =>
        document.querySelector('.rp-doc')?.getAttribute('data-report-slug') !== slug,
      firstSlug,
      { timeout: 10000 },
    )
    const secondSlug = await page.locator('.rp-doc').getAttribute('data-report-slug')

    await page.keyboard.press('Escape')
    await page.waitForSelector('.reader-outline-rail', { state: 'detached' })

    await page.locator('.rp-doc h1').click()
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(
      (slug) =>
        document.querySelector('.rp-doc')?.getAttribute('data-report-slug') !== slug,
      secondSlug,
      { timeout: 10000 },
    )

    await page.locator('.reader-back-link').click()
    await page.waitForSelector('.library-page')
    assert(
      (await page.locator('style[data-report-doc]').count()) === 0,
      '离开报告后样式没有卸载',
    )
    await page.goto(`${base}/`, { waitUntil: 'networkidle' })
    assert(
      new URL(page.url()).pathname === '/investment/briefs',
      '根路径应重定向到每日简报',
    )
    await page.waitForSelector('#market-brief-date')

    assert(await page.locator('#nav-group-wealth, a[href^="/ledger"]').count() === 0, '仍显示已下线的理财入口')
    await page.goto(base + '/ledger/overview?section=capital&date=2026-11-05#capital', { waitUntil: 'networkidle' })
    assert(new URL(page.url()).pathname === '/investment/briefs', '旧入口未回到简报')
    const landing = new URL(page.url())
    assert(!landing.searchParams.has('section') && !landing.hash, '旧入口保留了账户参数')
    await page.waitForSelector('#market-brief-date')
    await assertFontFloor(page, '.sidebar', '投资导航')
    const links = await page.locator('#nav-group-investment a').evaluateAll(
      (items) => items.map((item) => item.pathname),
    )
    assert(links.length === 6 && links.every((path) => path.startsWith('/investment/')), '投资导航不完整')
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '桌面首页横向溢出')
    const desktopThemeModes = page.locator(
      '.sidebar-appearance .theme-mode-switch',
    )
    await desktopThemeModes.locator('[data-theme-preference="dark"]').click()
    await page.waitForFunction(
      () => document.documentElement.dataset.theme === 'dark',
    )
    const darkSemanticColors = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement)
      return {
        accent: style.getPropertyValue('--green').trim(),
        gain: style.getPropertyValue('--gain').trim(),
        loss: style.getPropertyValue('--loss').trim(),
      }
    })
    assert(
      darkSemanticColors.accent === '#91d5d5' &&
        darkSemanticColors.gain === '#78d7a4' &&
        darkSemanticColors.loss === '#ff8b81',
      `石墨青灰或涨跌色没有正确生效：${JSON.stringify(darkSemanticColors)}`,
    )
    assert(
      (await page.evaluate(() =>
        localStorage.getItem('qianduoduo:theme:v1'),
      )) === 'dark',
      '深色主题没有写入本地偏好',
    )
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForSelector('.briefs-page')
    assert(
      (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark',
      '刷新后没有恢复深色主题',
    )
    assert(
      (await page
        .locator(
          '.sidebar-appearance [data-theme-preference="dark"]',
        )
        .getAttribute(
        'aria-pressed',
      )) === 'true',
      '刷新后主题按钮状态与页面不一致',
    )
    await assertFontFloor(page, '.sidebar-appearance', '主题切换')
    await assertNoLargeLightSurface(page, '.app-main', '简报深色主题')
    await page
      .locator('.sidebar-appearance [data-theme-preference="light"]')
      .click()
    await page.waitForFunction(
      () => document.documentElement.dataset.theme === 'light',
    )
    const lightSemanticColors = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement)
      return {
        gain: style.getPropertyValue('--gain').trim(),
        loss: style.getPropertyValue('--loss').trim(),
      }
    })
    assert(
      lightSemanticColors.gain === '#238b63' &&
        lightSemanticColors.loss === '#c24f43',
      `浅色主题涨跌色没有正确生效：${JSON.stringify(lightSemanticColors)}`,
    )
    assert(
      (await page.evaluate(() =>
        localStorage.getItem('qianduoduo:theme:v1'),
      )) === 'light',
      '切回浅色主题没有写入本地偏好',
    )
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForSelector('.briefs-page')
    assert(
      (await page.evaluate(() => document.documentElement.dataset.theme)) ===
        'light',
      '刷新后没有恢复浅色主题',
    )
    await page
      .locator('.sidebar-appearance [data-theme-preference="system"]')
      .click()
    const systemMode = await page.evaluate(() => ({
      preference: localStorage.getItem('qianduoduo:theme:v1'),
      resolvedPreference: document.documentElement.dataset.themePreference,
    }))
    assert(
      systemMode.preference === 'system' &&
        systemMode.resolvedPreference === 'system',
      '跟随系统模式没有写入本地偏好',
    )
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForFunction(
      () => document.documentElement.dataset.theme === 'dark',
    )
    await page.emulateMedia({ colorScheme: 'light' })
    await page.waitForFunction(
      () => document.documentElement.dataset.theme === 'light',
    )
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForSelector('.briefs-page')
    const restoredSystemMode = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      preference: document.documentElement.dataset.themePreference,
    }))
    assert(
      restoredSystemMode.theme === 'light' &&
        restoredSystemMode.preference === 'system',
      '刷新后没有恢复跟随系统模式',
    )
    await page
      .locator('.sidebar-appearance [data-theme-preference="dark"]')
      .click()
    await page.waitForFunction(
      () => document.documentElement.dataset.theme === 'dark',
    )

    await page.goto(`${base}/investment/briefs`, { waitUntil: 'networkidle' })
    await page.waitForSelector('.briefs-page')
    await assertNoLargeLightSurface(page, '.app-main', '每日简报深色主题')

    await page.goto(`${base}/investment/research`, { waitUntil: 'networkidle' })
    await page.waitForSelector('.library-page')
    await assertNoLargeLightSurface(page, '.app-main', '报告库深色主题')
    await page.locator('.report-card').first().click()
    await page.waitForSelector('.rp-doc')
    await assertNoLargeLightSurface(page, '.rp-doc', '报告正文深色主题')
    await page.locator('.report-switcher-trigger').click()
    await page.waitForSelector('.report-switcher-pop')
    await assertNoLargeLightSurface(
      page,
      '.report-switcher-pop',
      '报告切换器深色主题',
    )
    await page.keyboard.press('Escape')
    await page.goto(`${base}/investment/tech-map`, { waitUntil: 'networkidle' })
    await page.waitForSelector('.tm-view')
    await assertNoLargeLightSurface(page, '.app-main', '科技图谱深色主题')
    await page.goto(`${base}/investment/tech-map?view=tree`, {
      waitUntil: 'networkidle',
    })
    await page.waitForSelector('.tm-tree-view')
    await assertNoLargeLightSurface(page, '.app-main', '科技图谱树状深色主题')
    await page.goto(`${base}/investment/tech-map?view=table`, {
      waitUntil: 'networkidle',
    })
    await page.waitForSelector('.tm-table-view')
    await assertNoLargeLightSurface(page, '.app-main', '科技图谱表格深色主题')


    assert(consoleErrors.length === 0, consoleErrors.join('\n'))
    console.log('E2E 通过，已验证简报、强势股、报告、科技图谱、主题切换与旧入口。')
  } finally {
    await browser.close()
    await new Promise((resolve) => server.close(resolve))
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : error)
  process.exitCode = 1
})
