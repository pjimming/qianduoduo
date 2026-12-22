import assert from 'node:assert/strict'
import { closingBrief } from './stock-strength.mjs'

const dates = ['2026-12-22', '2026-12-21']
export const stockStrengthFixture = {
  async dates() { return { dates } },
  async daily(date) {
    const baseline = date === dates[1]
    const quote = { date, r1: 1, r5: 6, r20: 20 }
    const boards = [1, 2, 3, 4, 5].map(i => ({
      ...quote, code: 'BK100' + i, name: '主线' + i, rank5: i, rank20: 6 - i, r5: 6 - i, r20: i,
      category: baseline ? undefined : i % 2 ? '行业' : '概念',
      up: 9, trading: 10, size: 10 + i, cashRatio: 1.3, strong: i <= 2 ? 1 : 0,
    }))
    const stocks = boards.slice(0, 2).map((b, i) => ({
      ...quote, name: '样本' + i, code: '00000' + i, price: i ? 12 : 9, r1: i ? -3 : 2,
      hits: [{ board: b.code, name: b.name, days: i ? 20 : 5, rank: 1 }],
    }))
    if (baseline) Object.assign(stocks[0], { name: '上期样本', code: '000002' })
    else {
      stocks[0].hits.push({ board: boards[3].code, name: boards[3].name, days: 20, rank: 1 })
      boards[3].strong = 1
      stocks[1].hits.push({ board: boards[1].code, name: boards[1].name, days: 5, rank: 1 })
    }
    const report = {
      focusCodes: baseline ? null : ['000000'],
      hot: baseline ? undefined : { asOf: date + 'T08:00Z', list: Array.from({ length: 100 }, (_, i) => ({
        name: '人气股' + i, rank: i + 1, code: i ? String(600000 + i) : '000001', tags: ['概念']
      })) },
      date, source: '测试行情', checked: 3, boards, stocks,
      delta: baseline ? { baseline: true } : {
        since: dates[1], boards: { added: [], removed: [] },
        stocks: { added: ['000000'], removed: ['上期样本(000002)'] },
      },
    }
    report.closingBrief = closingBrief(report, baseline ? undefined : await stockStrengthFixture.daily(dates[1]))
    if (!baseline) Object.assign(report.closingBrief, {
      sections: [{ label: '今日判断', text: '入选范围稳定，个股出现分化。' }],
      overlap: { since: dates[1], added: [{ name: '样本0', code: '000000', judgment: '两个周期均有入选。',
        changes: ['行业 · 主线1　5 日 未入榜 → 第 1 名', '概念 · 主线4　20 日 未入榜 → 第 1 名'] }],
        kept: [], priorUp: 0, currentUp: 0,
        removed: [{ name: '样本1', code: '000001', stillListed: true, lostCategories: ['行业'],
          changes: ['行业 · 主线1　5 日 第 18 名 → 未进前 20', '概念 · 主线2　20 日 第 2 名 → 第 1 名（升 1 位）'] }],
        analysis: '重合名单出现更替。', matched: false },
      watch: ['重合股能否过半上涨？'],
      review: {
        date: dates[1], judgment: '主线1、主线2可能同步走强。', conclusion: '仅主线1符合预期。',
        items: [
          { point: '主线1进入前五', status: '已验证', evidence: '5 日第 1。' },
          { point: '样本1继续上涨', status: '需修正', evidence: '当日下跌 3%。', revision: '样本1未能延续涨势。' },
          { point: '主线3上涨股过半', status: '待验证', evidence: '缺少可比数据。' },
        ],
      },
    })
    return report
  },
}

export async function stockStrengthSmoke(page, base, assertFontFloor) {
  await page.locator('a[href="/investment/stock-strength"]').click()
  const rows = page.locator('.strength .stocks tbody tr')
  await rows.first().waitFor()
  assert.equal(await rows.count(), 2)
  const focus = page.getByRole('button', { name: '当前关注 1' })
  assert.equal(await rows.locator('.focus-mark').count(), 1)
  assert.match(await rows.filter({ hasText: '关注' }).innerText(), /000000/)
  await focus.click()
  assert.equal(await rows.count(), 1)
  assert.match(await rows.innerText(), /样本0/)
  await page.getByRole('button', { name: /行业与概念重合/ }).click()
  await page.locator('.stocks .hit small').first().waitFor()
  assert.equal(await rows.locator('.focus-mark').count(), 1)
  await page.getByRole('button', { name: '重置', exact: true }).click()
  await rows.nth(1).waitFor()
  assert.equal(await focus.getAttribute('aria-pressed'), 'false')
  const brief = page.locator('.strength .brief')
  assert.equal(await brief.locator('time').innerText(), dates[0])
  assert.match(await brief.innerText(), /连续入榜的 1 只股票/)
  assert.match(await brief.innerText(), /个股出现分化/)
  assert.match(await brief.locator('.review').innerText(), /仅主线1符合预期/)
  assert.match(await brief.locator('.next-checks').innerText(), /重合股能否过半上涨/)
  const originalBrief = await brief.innerText()
  await assertFontFloor(page, '.strength', '主线与强势股')
  assert.equal(await page.locator('.hot li').count(), 5)
  await page.getByRole('button', { name: '查看全部 100 名' }).click()
  assert.equal(await page.locator('.hot li').count(), 100)
  await page.getByRole('button', { name: '收起榜单' }).click()
  const categories = page.getByRole('group', { name: '板块类型' })
  const shared = page.getByRole('button', { name: /行业与概念重合/ })
  assert.match(await shared.innerText(), /重合 1/)
  const recap = await brief.locator('.shared-brief').innerText()
  assert.match(recap, /新增 1 · 持续 0 · 退出 1/)
  assert.match(recap, /重合名单出现更替/)
  assert.doesNotMatch(recap, /第 18 名|升 1 位|样本1|逐只排名/)
  await brief.getByRole('button', { name: '查看本期重合股' }).click()
  await rows.locator('small').first().waitFor()
  assert.equal(await rows.count(), 1)
  assert.deepEqual(await rows.locator('small').allTextContents(), ['行业', '概念'])
  assert.equal(new URL(page.url()).searchParams.get('overlap'), '1')
  await page.getByLabel('个股排名周期').selectOption('5')
  assert.equal(await rows.count(), 0)
  assert.match(await shared.innerText(), /重合 0/)
  await page.getByLabel('个股排名周期').selectOption('0')
  await shared.click()
  await rows.nth(1).waitFor()
  await categories.getByRole('button', { name: '行业 3' }).click()
  assert.deepEqual(await page.locator('.boards .pick').allTextContents(), ['主线1', '主线3', '主线5'])
  assert.equal(await rows.count(), 1)
  assert.match(await rows.innerText(), /000000/)
  await page.locator('.boards .pick').first().click()
  await categories.getByRole('button', { name: '概念 2' }).click()
  assert.equal(await page.getByLabel('筛选板块').inputValue(), '')
  assert.deepEqual(await page.locator('.boards .ranked').allTextContents(), ['2', '4', '4', '2'])
  assert.equal(await rows.count(), 2)
  assert.match((await rows.allTextContents()).join(' '), /000001/)
  await shared.click()
  await rows.locator('small').first().waitFor()
  assert.equal(await rows.count(), 1)
  assert.match(await rows.innerText(), /000000/)
  assert.equal(await brief.innerText(), originalBrief)
  await page.getByRole('button', { name: '重置', exact: true }).click()
  await rows.nth(1).waitFor()
  assert.equal(await rows.count(), 2)
  assert.equal(await categories.getByRole('button', { name: '总榜 5' }).getAttribute('aria-pressed'), 'true')
  await page.getByRole('button', { name: '20 日排序' }).click()
  assert.equal(await page.locator('.boards .pick').first().innerText(), '主线5')
  const header = (table, name) => page.locator('.strength .' + table + ' thead').getByRole('button', { name, exact: true })
  const activeSort = table => page.locator('.strength .' + table + ' th[aria-sort]').getAttribute('aria-sort')
  await header('boards', '20 日涨幅').click()
  assert.equal(await activeSort('boards'), 'ascending')
  assert.equal(await page.locator('.boards .pick').first().innerText(), '主线1')
  await header('boards', '成分股').click()
  assert.equal(await page.locator('.boards .pick').first().innerText(), '主线5')
  await header('stocks', '收盘价（元）').click()
  assert.equal(await activeSort('stocks'), 'descending')
  assert.match(await rows.first().innerText(), /000001/)
  await header('stocks', '收盘价（元）').press('Enter')
  assert.equal(await activeSort('stocks'), 'ascending')
  assert.match(await rows.first().innerText(), /000000/)
  assert.equal(await activeSort('boards'), 'descending')
  for (const direction of ['ascending', 'descending']) {
    await header('stocks', '人气排名').click()
    assert.equal(await activeSort('stocks'), direction)
    assert.match(await rows.first().innerText(), /000001/)
  }
  await page.getByRole('button', { name: '主线1', exact: true }).click()
  assert.equal(await rows.count(), 1)
  assert.equal(await brief.innerText(), originalBrief)
  await page.getByRole('button', { name: '全榜移出 1' }).waitFor()
  await page.getByRole('button', { name: '重置', exact: true }).click()
  assert.equal(await page.locator('.stocks th[aria-sort]').innerText(), '5 日涨幅')
  await page.getByRole('button', { name: '新增 1' }).click()
  assert.match(await rows.innerText(), /000000/)
  await page.getByRole('button', { name: '持续 1' }).click()
  assert.match(await rows.innerText(), /000001/)
  await page.getByRole('button', { name: '移出 1' }).click()
  assert.match(await page.locator('.removed').innerText(), /上期样本/)
  await page.getByLabel('股票名称或代码').fill('888888')
  await page.getByText('没有匹配的移出股票').waitFor()
  await brief.getByRole('link', { name: dates[1] + ' 原文' }).click()
  await page.getByText('首期基线，暂无增减对比').waitFor()
  await page.getByText('未能读取东方财富「关注」分组').waitFor()
  assert.equal(await rows.locator('.focus-mark').count(), 0)
  assert.equal(new URL(page.url()).searchParams.get('date'), dates[1])
  assert.equal(await rows.count(), 2)
  assert.equal(await page.locator('.hot').count(), 0)
  assert.equal(await brief.count(), 0)
  assert.equal(await header('stocks', '人气排名').count(), 0)
  await page.getByLabel('个股排名周期').selectOption('20')
  assert.match(await rows.first().innerText(), /20日 第1名/)
  assert.equal(await rows.count(), 1)
  await page.goto(base + '/investment/stock-strength?date=2026-12-19')
  await page.getByRole('alert').waitFor()
  assert.equal(await rows.count(), 0)
  await page.route('**/api/stock-strength/dates', route => route.fulfill({ json: { dates: [] } }))
  await page.goto(base + '/investment/stock-strength')
  await page.getByText(/暂无筛选快照/).waitFor()
  await page.unroute('**/api/stock-strength/dates')
  await page.getByRole('button', { name: '刷新快照' }).click()
  await rows.first().waitFor()
}
