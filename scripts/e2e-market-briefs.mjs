import assert from 'node:assert/strict'
import { metrics } from '../src/views/b1-pattern.ts'
import { chartPoints } from '../server/modules/b1/chart-service.js'

const dates = ['2026-11-11', '2026-11-10']
const fixture = (date, type, unsafe = false) => ({
  analysis_type: type, title: '源站标题', published_at: `${date}T17:26:06+08:00`,
  content_markdown: `# ${date} ${type.replaceAll('_', '')}原文\n\n## 接口正文\n\n原文内容保持不变。\n\n| 指数 | 涨跌幅 |\n| --- | --- |\n| 上证指数 | 0.46% |\n\n${unsafe ? '<script>window.briefInjected=true</script><img src="https://invalid.example/pixel" onerror="window.briefInjected=true"><iframe src="https://invalid.example"></iframe>' : ''}\n\n[安全链接](https://example.com) [危险链接](javascript:alert(1))`,
})

export const briefFixtureService = {
  dates: async () => ({ dates, source: '投资科学' }),
  daily: async date => ({ trade_date: date, source: '投资科学', analyses: dates.includes(date)
    ? ['morning_brief', 'midday_brief', 'market_overview'].map(type => fixture(date, type)) : [] }),
}

export async function marketBriefSmoke(page, base, assertFontFloor) {
  await page.goto(`${base}/investment/briefs`, { waitUntil: 'networkidle' })
  await page.getByRole('heading', { level: 1, name: '2026-11-11 marketoverview原文' }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('date'), dates[0])
  assert.equal(await page.locator('#market-brief-date option').count(), 2)
  assert.equal(await page.locator('.briefs-periods button').count(), 3)
  assert.deepEqual(
    await page.locator('#nav-group-investment .sidebar-link').evaluateAll(links => links.map(a => a.pathname)),
    ['/investment/briefs', '/investment/stock-strength', '/investment/trading-manual', '/investment/scoring', '/investment/tech-map', '/investment/research'],
  )
  assert.ok((await page.locator('.briefs-source').innerText()).includes('投资科学'))
  assert.equal(await page.locator('.brief-markdown table').count(), await page.locator('.brief-table-scroll table').count())
  assert.equal(await page.locator('.brief-markdown script,.brief-markdown img,.brief-markdown iframe').count(), 0)
  assert.equal(await page.evaluate(() => window.briefInjected), undefined)
  assert.equal(await page.locator('.brief-markdown a[href^="javascript:"]').count(), 0)
  assert.equal(await page.locator('.brief-markdown a[href="https://example.com"]').getAttribute('rel'), 'noopener noreferrer')

  for (const [label, type] of [['早盘分析', 'morning_brief'], ['午盘分析', 'midday_brief'], ['收盘分析', 'market_overview']]) {
    await page.getByRole('button', { name: label, exact: true }).click()
    await page.getByRole('heading', { level: 1, name: `${dates[0]} ${type.replaceAll('_', '')}原文` }).waitFor()
    await page.waitForFunction(t => new URL(location.href).searchParams.get('period') === t, type)
    assert.equal(await page.getByRole('button', { name: label, exact: true }).getAttribute('aria-pressed'), 'true')
  }
  await page.selectOption('#market-brief-date', dates[1])
  await page.getByRole('heading', { level: 1, name: `${dates[1]} marketoverview原文` }).waitFor()
  await page.goto(`${base}/investment/briefs?date=${dates[1]}&period=midday_brief`, { waitUntil: 'networkidle' })
  await page.getByRole('heading', { level: 1, name: `${dates[1]} middaybrief原文` }).waitFor()
  await page.reload({ waitUntil: 'networkidle' })
  assert.equal(await page.title(), `${dates[1]} middaybrief原文 · 每日市场简报`)

  for (const theme of ['light', 'dark']) {
    await page.evaluate(t => { document.documentElement.dataset.theme = t }, theme)
    await assertFontFloor(page, '.briefs-page', `三时段简报 ${theme}`)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  }

  // 只显示已发布时段；当前时段缺失时选择当天最新可用报告并同步深链。
  await page.route('**/api/market-briefs/2026-11-11', route => route.fulfill({ json: {
    trade_date: dates[0], analyses: [fixture(dates[0], 'morning_brief')],
  } }))
  await page.goto(`${base}/investment/briefs?date=${dates[0]}`, { waitUntil: 'networkidle' })
  await page.getByRole('heading', { level: 1, name: `${dates[0]} morningbrief原文` }).waitFor()
  assert.deepEqual(await page.locator('.briefs-periods button').allTextContents().then(labels => labels.map(label => label.trim())), ['早盘分析'])
  assert.equal(await page.getByRole('button', { name: '早盘分析', exact: true }).getAttribute('aria-pressed'), 'true')
  assert.equal(new URL(page.url()).searchParams.get('period'), 'morning_brief')
  await page.goto(`${base}/investment/briefs?date=${dates[0]}&period=midday_brief`, { waitUntil: 'networkidle' })
  await page.getByRole('heading', { level: 1, name: `${dates[0]} morningbrief原文` }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('period'), 'morning_brief')
  await page.selectOption('#market-brief-date', dates[1])
  await page.getByRole('heading', { level: 1, name: `${dates[1]} morningbrief原文` }).waitFor()
  await page.getByRole('button', { name: '午盘分析', exact: true }).click()
  await page.selectOption('#market-brief-date', dates[0])
  await page.getByRole('heading', { level: 1, name: `${dates[0]} morningbrief原文` }).waitFor()
  assert.equal(await page.locator('.briefs-periods button').count(), 1)
  await page.unroute('**/api/market-briefs/2026-11-11')

  await page.route('**/api/market-briefs/2026-11-11', route => route.fulfill({ json: {
    trade_date: dates[0], analyses: [],
  } }))
  await page.goto(`${base}/investment/briefs?date=${dates[0]}`, { waitUntil: 'networkidle' })
  await page.getByText(`${dates[0]} 的市场分析尚未发布`, { exact: true }).waitFor()
  assert.equal(await page.locator('.briefs-periods').count(), 0)
  assert.equal(await page.locator('.brief-markdown').count(), 0)
  await page.unroute('**/api/market-briefs/2026-11-11')

  // 故障与恶意内容使用独立测试页，避免预期502/CSP日志污染全站零错误检查。
  const safetyContext = await page.context().browser().newContext()
  const safetyPage = await safetyContext.newPage()
  try {
    await safetyPage.route('**/api/market-briefs/dates', route => route.fulfill({ status: 502, json: { error: '源站暂时不可用' } }))
    await safetyPage.goto(`${base}/investment/briefs`, { waitUntil: 'networkidle' })
    await safetyPage.getByRole('alert').getByText('源站暂时不可用').waitFor()
    assert.equal(await safetyPage.locator('.briefs-periods').count(), 0)
    await safetyPage.unroute('**/api/market-briefs/dates')
    await safetyPage.route('**/api/market-briefs/2026-11-11', route => route.fulfill({ json: {
      trade_date: dates[0], analyses: [fixture(dates[0], 'market_overview', true)],
    } }))
    await safetyPage.getByRole('button', { name: '重新读取', exact: true }).click()
    await safetyPage.getByRole('heading', { level: 1, name: `${dates[0]} marketoverview原文` }).waitFor()
    assert.equal(await safetyPage.locator('.brief-markdown script,.brief-markdown img,.brief-markdown iframe,.brief-markdown [onerror]').count(), 0)
    assert.equal(await safetyPage.evaluate(() => window.briefInjected), undefined)
    await safetyPage.route('**/api/b1/history', route => route.fulfill({ json: { days: [] } }))
    await safetyPage.route('**/api/b1/history', route => route.fulfill({ status: 503, json: { error: '快照不可用' } }), { times: 1 })
    await safetyPage.goto(`${base}/investment/scoring`)
    const scan = safetyPage.locator('.scan')
    await scan.getByRole('alert').waitFor()
    assert.match(await scan.innerText(), /快照读取失败/)
    assert.equal(await scan.locator('tbody tr').count(), 0)
    await scan.getByRole('button', { name: '刷新快照' }).click()
    await scan.getByText(/暂无快照/).waitFor()
    assert.equal(await scan.getByRole('alert').count(), 0)
  } finally { await safetyContext.close() }

  await page.goto(`${base}/investment/briefs?date=${dates[0]}`, { waitUntil: 'networkidle' })
  await page.getByRole('heading', { level: 1, name: `${dates[0]} marketoverview原文` }).waitFor()

  // 日期并发切换时，较慢旧请求不能覆盖新日期。
  await page.route('**/api/market-briefs/2026-11-10', async route => {
    await new Promise(resolve => setTimeout(resolve, 150))
    await route.fulfill({ json: await briefFixtureService.daily(dates[1]) }).catch(() => {})
  })
  await page.selectOption('#market-brief-date', dates[1])
  await page.selectOption('#market-brief-date', dates[0])
  await page.getByRole('heading', { level: 1, name: `${dates[0]} marketoverview原文` }).waitFor()
  await page.waitForTimeout(200)
  assert.equal(await page.locator('.briefs-heading h1').innerText(), `${dates[0]} marketoverview原文`)
  await page.unroute('**/api/market-briefs/2026-11-10')

  await page.route('**/api/market-briefs/dates', route => route.fulfill({ json: { dates: [] } }))
  await page.goto(`${base}/investment/briefs`, { waitUntil: 'networkidle' })
  await page.getByText('暂时没有市场分析', { exact: true }).waitFor()
  assert.equal(await page.locator('.brief-markdown').count(), 0)
  assert.equal(await page.locator('.briefs-periods').count(), 0)
  await page.unroute('**/api/market-briefs/dates')

  await tradingManualSmoke(page, assertFontFloor)
}

async function tradingManualSmoke(page, assertFontFloor) {
  await page.locator('#nav-group-investment a[href="/investment/trading-manual"]').click()
  const manual = page.locator('.handbook')
  await manual.getByRole('heading', { level: 1, name: /交易手册/ }).waitFor()
  assert.equal(await manual.locator('section').count(), 8)
  assert.match(await manual.locator('#screen').innerText(), /B1\.5/)
  await manual.locator('nav a[href$="#formulas"]').click()
  assert.deepEqual(await manual.locator('#formulas h3').allTextContents(), ['my_macd', 'my_vol', '单针', '黄白线', '砖型图'])
  for (const summary of await manual.locator('#formulas summary').all()) await summary.click()
  assert.equal(await manual.locator('#formulas code:visible').count(), 5)
  assert.match(await manual.locator('#formulas code').last().innerText(), /红柱高度 >= 绿柱高度 \* 2 \/ 3/)
  for (const theme of ['dark', 'light']) {
    await page.evaluate(t => { document.documentElement.dataset.theme = t }, theme)
    await assertFontFloor(page, '.handbook', '交易手册 ' + theme)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await manual.locator('nav a[href$="#score"]').click()
  assert.match(await manual.locator('#score').innerText(), /量价分.*同日排序/)
  await page.waitForFunction(() => Math.abs(document.querySelector('#score').getBoundingClientRect().top - 88) < 5)
  assert.equal(await manual.locator('a[href^="http"]').count(), 0)
  assert.equal(await manual.locator('.rubric').count(), 5)
  assert.equal(await manual.locator('input').count(), 0)
  assert.equal(await manual.locator('.rubric tbody tr').count(), 15)
  assert.doesNotMatch(await manual.innerText(), /算例|示例|例如/)
  const values = Object.fromEntries(metrics.map(m => [m.name, m.unit === '信号' ? 0 : m.tiers[0][0]]))
  const pattern = {start:'2026-10-10',end:'2026-10-22',low:8,peak:13,stop:9,risk:[],values,required:20,
    volumePrice:{up:1,down:3,dry:3,heavy:0,paired:true,lastUpAge:4}}
  const row = { name: '本地测试', code: '600001', industry: '测试行业', white: 10, yellow: 9, j: 0,
    cap: 50, close: 10, values:{}, reason: '', pattern }
  const partial = { ...row, code: '600002', pattern:null }
  const rest = Array.from({ length: 12 }, (_, i) => ({
    ...row, code: String(600003 + i), cap: 100 + i,
    pattern: { ...pattern, risk:['高位放量阴线'], values:{...values, 结构排查:2},
      volumePrice:{...pattern.volumePrice,lastUpAge:2} },
  }))
  let scans = 0
  await page.route('**/api/b1/scan', route => {
    scans++
    return route.fulfill({ json: { rows: [] } })
  })
  function freeze(item) {
    return { latestClose: item.close, changePct: 0, ...item, scores:[10,10,10,10,10], total:50 }
  }
  const older = []
  for (let day = Date.UTC(2026,10,6); older.length < 28; day -= 86400000) {
    const date = new Date(day)
    if ([0,6].includes(date.getUTCDay())) continue
    older.push({
      date: date.toISOString().slice(0,10), asOf: '2026-11-10', memberDate: '2026-11-10', capitalDate: '2026-11-10',
      backfilled: true, total: 3, checked: 3, rows: [freeze(row)],
    })
  }
  await page.route('**/api/b1/history', route => route.fulfill({ json: { days: [{
    date: '2026-11-10', asOf: '2026-11-10', capitalDate: '2026-11-11', memberDate: '2026-11-11',
    total: 15, checked: 14, rows: [partial, row, ...rest].map(freeze),
  }, {
    date: '2026-11-09', asOf: '2026-11-10', memberDate: '2026-11-10', capitalDate: '2026-11-10',
    backfilled: true, total: 3, checked: 3, rows: [
      { ...row, latestClose: 9, changePct: -10 },
      { ...partial, latestClose: null, changePct: null },
      { ...rest[0], latestClose: 11, changePct: 10 },
    ].map(freeze),
  }, ...older] } }))
  await manual.locator('a[href="/investment/scoring"]').click()
  await scoringSmoke(page, assertFontFloor)
  assert.equal(scans, 0, '打开页面及刷新只读取收盘快照')
  await page.unroute('**/api/b1/scan')
  await page.unroute('**/api/b1/history')
}

async function klineSmoke(page, scan, assertFontFloor) {
  const requests = []
  await page.route('**/api/b1/kline?*', async route => {
    const {code,date,mode} = Object.fromEntries(new URL(route.request().url()).searchParams)
    requests.push({code,date,mode})
    const n = Date.parse(date)
    const bars = Array.from({length:310},(_,i)=>{
      const close = 20+(i%9)/10
      const stamp = new Date(n-(309-i)*86400000).toISOString().slice(0,10)
      return {date:Number(stamp.replaceAll('-','')),open:20.15,close,high:21,low:19.9,vol:2000+i}
    })
    await route.fulfill({json:{code,date,mode,tags:['本地测试行业'],points:chartPoints(bars)}})
  })
  const chart = page.locator('dialog.chart')
  const plot = chart.locator('svg')
  assert.equal(await scan.locator('.kline').count(), 0)
  await scan.locator('.name').first().click()
  await plot.waitFor()
  assert.deepEqual(requests[0],{code:'600001',date:'2026-11-09',mode:'qfq'})
  assert.deepEqual(await chart.locator('.legend b').allTextContents(),
    ['黄白线 (14,28,57,114)','my_vol','砖型图','KDJ (9,3,3)','单针 (3,21)','my_macd'])
  assert.equal(await plot.locator('[data-panel]').count(),6)
  assert.ok(await plot.locator('path').evaluateAll(paths=>paths.every(p=>!(/NaN|Infinity/.test(p.getAttribute('d'))))))
  await assertFontFloor(page,'dialog.chart','K 线图')
  assert.ok(await chart.evaluate(el=>el.scrollWidth<=el.clientWidth))
  await page.keyboard.press('ArrowLeft')
  assert.match(await chart.locator('.quote').innerText(),/2026-11-08/)
  await chart.getByRole('button',{name:'60 日'}).click()
  await plot.hover({position:{x:150,y:100}})
  await chart.locator('.crosshair').waitFor()
  assert.doesNotMatch(await chart.locator('.quote').innerText(),/2026-11-09/)
  await chart.getByRole('button',{name:'截至最新'}).click()
  await plot.locator('.entry').waitFor()
  assert.equal(requests.at(-1).date,'2026-11-10')
  await chart.getByRole('button',{name:'不复权'}).click()
  await plot.waitFor()
  assert.equal(requests.at(-1).mode,'raw')
  await chart.getByRole('button',{name:'下一只'}).click()
  await plot.waitFor()
  assert.equal(requests.at(-1).code,'600003')
  const list = chart.getByRole('complementary', { name: '股票列表' })
  assert.equal(await list.getByRole('button').count(),3)
  await list.getByRole('button',{name:/600002/}).click()
  await plot.waitFor()
  assert.deepEqual(requests.at(-1),{code:'600002',date:'2026-11-10',mode:'raw'})
  await page.keyboard.press('ArrowUp')
  await plot.waitFor()
  assert.match(await list.locator('[aria-current=true]').innerText(), /600003/)
  assert.equal(requests.at(-1).code,'600003')
  await list.getByRole('searchbox').fill('600001')
  assert.equal(await list.getByRole('button').count(),1)
  await list.getByRole('button').click()
  await plot.waitFor()
  assert.match(await chart.locator('h2').innerText(), /600001/)
  await page.keyboard.press('Escape')
  await chart.waitFor({state:'detached'})
  assert.match(await scan.locator('.days [aria-pressed="true"]').innerText(),/11-09/)
}

async function scoringSmoke(page, assertFontFloor) {
  const scoring = page.locator('.scoring')
  await scoring.getByRole('heading', { level: 1, name: '选股' }).waitFor()
  assert.equal(new URL(page.url()).pathname, '/investment/scoring')
  assert.equal(await page.locator('.handbook').count(), 0)
  assert.equal(await page.locator('#nav-group-investment .is-active').getAttribute('href'), '/investment/scoring')
  assert.equal(await scoring.getByRole('spinbutton').count(), 0)
  const signals = scoring.locator('dialog').getByRole('combobox')
  assert.equal(await signals.count(), 0)
  const scan = scoring.locator('.scan')
  await scan.getByRole('status').waitFor()
  assert.equal(await scan.getByRole('button', { name: '最新筛选' }).count(), 0)
  assert.match(await scan.locator('.days [aria-pressed="true"]').innerText(), /11-10/)
  assert.match(await scan.innerText(), /通过 1 只.*不选 12 只.*待核 1 只/)
  assert.match(await scan.locator('.warning').innerText(), /2026-11-10.*2026-11-11/)
  assert.match(await scan.locator('th[aria-sort]').innerText(), /量价分/)
  assert.match(await scan.locator('tbody tr').first().innerText(), /600014.*82\.0.*94.*不选/s)
  await scan.getByRole('button', { name: '形态分', exact: true }).click()
  assert.match(await scan.locator('tbody tr').first().innerText(), /600001.*75\.0/s)
  const days = scan.locator('.days button')
  assert.equal(await days.count(),30)
  assert.equal(await scan.getByRole('combobox').count(),0)
  assert.ok(await days.evaluateAll(items => items.every(el => el.offsetHeight && el.scrollWidth <= el.clientWidth)))
  const oldest = await days.last().locator('time').getAttribute('datetime')
  await days.last().click()
  assert.ok((await scan.innerText()).includes('入选日 ' + oldest))
  assert.equal(await days.last().getAttribute('aria-pressed'), 'true')
  assert.equal(await scan.locator('tbody tr').count(), 1)
  await scan.getByRole('button', { name: '刷新快照' }).click()
  await scan.getByRole('button', { name: '刷新快照' }).waitFor()
  assert.equal(await days.last().getAttribute('aria-pressed'), 'true')
  await scan.getByRole('button', { name: /11-09/ }).click()
  assert.equal(await days.last().getAttribute('aria-pressed'), 'false')
  assert.match(await scan.innerText(), /历史回算.*2026-11-10/)
  await klineSmoke(page,scan,assertFontFloor)
  const gain = scan.getByRole('button', { name: '距今涨幅' })
  await gain.click()
  assert.deepEqual(await scan.locator('.change').allTextContents(), ['+10.00%', '-10.00%', '—'])
  await gain.click()
  assert.deepEqual(await scan.locator('.change').allTextContents(), ['-10.00%', '+10.00%', '—'])
  await scan.getByRole('button', { name: '刷新快照' }).click()
  await scan.getByRole('button', { name: '刷新快照' }).waitFor()
  assert.match(await scan.locator('.days [aria-pressed="true"]').innerText(), /11-09/)
  await scan.getByRole('button', { name: /11-10/ }).click()
  assert.equal(await scan.locator('th[aria-sort]').getAttribute('aria-sort'), 'ascending')
  const totalHeader = scan.getByRole('button', { name: '形态分', exact: true })
  await totalHeader.click()
  await totalHeader.click()
  assert.equal(await scan.locator('th[aria-sort]').getAttribute('aria-sort'), 'ascending')
  assert.match(await scan.locator('tbody tr').first().innerText(), /600003/)
  await scan.getByRole('button', { name: '下一页' }).click()
  assert.match(await scan.locator('tbody tr').last().innerText(), /600002/)
  await scan.locator('.name').last().click()
  const chart = page.locator('dialog.chart')
  await chart.locator('svg').waitFor()
  assert.equal(await chart.locator('.stock-list button').count(), 14)
  assert.match(await chart.locator('[aria-current=true]').innerText(), /600002/)
  await chart.locator('.stock-list button').first().click()
  await chart.locator('svg').waitFor()
  assert.match(await chart.locator('h2').innerText(), /600003/)
  await chart.getByRole('button',{name:'关闭 K 线'}).click()
  await chart.waitFor({state:'detached'})
  await scan.getByRole('button', { name: /市值/ }).click()
  assert.match(await scan.locator('tbody tr').first().innerText(), /600014/)
  await scan.getByRole('button', { name: '代码' }).click()
  assert.match(await scan.locator('tbody tr').first().innerText(), /600001/)
  await totalHeader.click()
  await scan.getByRole('button', { name: '不选' }).click()
  await scan.getByRole('button', { name: '查看明细' }).first().click()
  assert.match(await scoring.locator('.result').innerText(), /94 分[\s\S]*不选/)
  assert.match(await scoring.locator('.workspace').innerText(), /高位放量阴线/)
  assert.equal(await scoring.locator('.matched').count(), 0)
  await scoring.getByRole('button', { name: /返回列表/ }).click()
  await scan.getByRole('button', { name: '通过' }).click()
  await scan.getByRole('button', { name: '查看明细' }).click()
  const dialog = scoring.getByRole('dialog')
  await dialog.waitFor()
  assert.equal(await dialog.getByRole('spinbutton').count(), 0)
  assert.match(await dialog.innerText(), /入选日量价分 75\.0.*放量实体阳线 1 天.*缩量 3 天/s)
  assert.match(await dialog.innerText(), /基础分 75\.0.*风险扣分.*距最近放量实体阳线 4 个交易日/s)
  assert.match(await scoring.locator('.result').innerText(), /100 分/)
  await dialog.getByRole('button', { name: '调整指标' }).click()
  await scoring.getByRole('spinbutton', { name: /启动量比/ }).fill('1')
  assert.match(await dialog.innerText(), /入选日量价分 75\.0/)
  assert.match(await scoring.locator('.result').innerText(), /88 分[\s\S]*不选/)
  assert.equal(await dialog.getByRole('button',{name:'查看 K 线'}).count(),0)
  assert.equal(await scoring.getByRole('spinbutton', { name: /启动量比/ }).inputValue(),'1')
  await page.unroute('**/api/b1/kline?*')
  assert.equal(await scan.locator('tbody .shape').innerText(), '100')
  await scoring.getByRole('button', { name: '恢复原值' }).click()
  assert.match(await scoring.locator('.result').innerText(), /100 分/)
  await dialog.getByRole('button', { name: /返回列表/ }).click()
  await scan.getByRole('button', { name: '待核' }).click()
  await scan.getByRole('button', { name: '查看明细' }).click()
  assert.equal(await scoring.locator('.matched').count(), 0)
  assert.match(await scoring.locator('.workspace').innerText(), /缺少入选日行情/)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await scan.getByRole('button', { name: '全部' }).click()
  await scan.getByRole('searchbox').fill('600001')
  assert.equal(await scan.locator('tbody tr').count(), 1)
  assert.match(await scan.locator('tbody tr').innerText(), /75\.0/)
  for (const theme of ['dark', 'light']) {
    await page.evaluate(t => { document.documentElement.dataset.theme = t }, theme)
    await assertFontFloor(page, '.scoring', '选股 ' + theme)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  assert.doesNotMatch(await scoring.innerText(), /算例|示例|例如/)
  await scan.getByRole('button', { name: '刷新快照' }).click()
  await scan.getByRole('button', { name: '刷新快照' }).waitFor()
  assert.equal(await scan.locator('tbody tr').count(), 1)
  await scoring.getByRole('button', { name: '手动评分' }).click()
  await dialog.waitFor()
  const indicators = scoring.getByRole('spinbutton')
  assert.equal(await indicators.count(), 11)
  assert.equal(await signals.count(), 4)
  assert.ok(await indicators.evaluateAll(inputs => inputs.every(input => input.value === '')))
  for (const [i, n] of [2.5, 15, 0.6, 1.5, 0.8, 1, 1, 2, 0, -1.5, 1].entries()) {
    await indicators.nth(i).fill(String(n))
  }
  assert.match(await scoring.locator('.result').innerText(), /11 \/ 15/)
  for (const signal of await signals.all()) await signal.selectOption({ index: 1 })
  assert.match(await scoring.locator('.result').innerText(), /100 分[\s\S]*20%～25%/)
  assert.equal(await scoring.locator('.chosen').count(), 15)
  await signals.nth(2).selectOption({ label: '未形成' })
  assert.match(await scoring.locator('.result').innerText(), /95 分[\s\S]*不选/)
  await signals.nth(2).selectOption({ index: 1 })
  const ratio = scoring.getByRole('spinbutton', { name: /地量比/ })
  await ratio.fill('0.9')
  assert.match(await scoring.locator('.result').innerText(), /98 分/)
  await ratio.fill('0')
  assert.equal(await ratio.getAttribute('aria-invalid'), 'true')
  assert.equal(await scoring.locator('.matched').count(), 0)
  await ratio.fill('')
  assert.match(await scoring.locator('.result').innerText(), /14 \/ 15/)
  await scoring.getByRole('button', { name: '清空' }).click()
  assert.equal(await scoring.locator('.chosen').count(), 0)
  await scoring.getByRole('button', { name: '手动填分' }).click()
  const fields = scoring.getByRole('spinbutton')
  for (const [i, n] of [20, 15, 30, 20, 15].entries()) await fields.nth(i).fill(String(n))
  assert.match(await scoring.locator('.result').innerText(), /100 分/)
  assert.equal(await scoring.locator('.matched').count(), 0)
  for (const invalid of ['16', '-1', '1.5']) {
    await fields.last().fill(invalid)
    assert.equal(await fields.last().getAttribute('aria-invalid'), 'true')
    assert.equal(await scoring.locator('.matched').count(), 0)
  }
  await scoring.getByRole('button', { name: '清空' }).click()
  assert.equal(await fields.first().inputValue(), '')
  await scoring.getByRole('checkbox').first().check()
  assert.match(await scoring.locator('.review-head').innerText(), /1 \/ 6/)
  await scoring.getByRole('button', { name: '重置勾选' }).click()
  assert.equal(await scoring.locator('input:checked').count(), 0)
  await dialog.getByRole('button', { name: /返回列表/ }).click()
}
