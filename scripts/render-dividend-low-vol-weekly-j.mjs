import { readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'

const data = JSON.parse(execFileSync(process.execPath, ['scripts/backtest-dividend-low-vol.mjs', 'D:/dfcf', '--weekly-j'], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 }))
const pct = n => (100 * n).toFixed(2) + '%'
const table = (head, rows) => `<div class="rp-table-wrap"><table><thead><tr>${head.map(x => `<th scope="col">${x}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map((x, i) => i === 0 ? `<th scope="row">${x}</th>` : `<td>${x}</td>`).join('')}</tr>`).join('\n')}</tbody></table></div>`
let section = `<section id="weekly-j" aria-labelledby="weekly-j-title">
<h3 id="weekly-j-title">半仓持有＋半仓周线 J 极值｜对比全仓持有</h3>
<p>2026-12-08 补测，行情截止沿用原报告的 2026-11-25。下列收益全部为<strong>整个账户</strong>的收益：期初 50% 买入并一直持有，另 50% 初始留现金，仅在完整周线 J≤0 时买入，持有至完整周线 J≥100 时卖出，成交采用当周最后一个交易日收盘价。两部分各自保留盈亏，不定期重置为各占 50%；空仓只指可交易的半仓。全仓对照在同一起点收盘一次买入并持有至期末。</p>
<p><strong>结论：</strong>长段四只 ETF 中，只有 512890 的组合年化超过全仓持有（12.39% 对 11.34%，高 1.05 个百分点）；其余三只年化落后。该规则在本次长段四只及近段六只样本中均降低最大回撤，收益提升则未跨标的稳定成立。近段 515100、159307、512890、515300 超过持有，但与长段重叠，不能视为独立验证。它更像降低市场暴露的持有方式，尚不能据此认定具有普适超额收益。</p>
<p>周线按周一至周五的实际交易日聚合最高、最低和最后收盘；节假日缩短周照常使用最后交易日。使用复权 OHLC 计算 KDJ(9,3,3)：第 9 周起，RSV=100×(本周收盘−9周最低)/(9周最高−9周最低)，K=(2×上周K+RSV)/3，D=(2×上周D+K)/3，J=3K−2D；K、D 初值 50，高低相同时 RSV=50。先用上市以来历史预热，起点不继承此前策略持仓，尚未结束的最后一周不触发信号。这里卖出信号也按完整周线确认，不使用周中变化的临时 J 值。</p>
<p>单边成本为佣金 3 bp＋滑点 5 bp，现金收益 0，期末按市值计价、不强制平仓；可分割份额，不计最低佣金和整手约束。分红沿用原报告的除息日开盘再投假设，512890 的拆分在复牌日处理。原始场内价格用于成交，分红、拆分用于调整持有份额及指标；未将现金分红漏出账户。实际到账和再投时点可能不同。</p>
<p><strong>成交时点限制：</strong>最终周线 J 值在收盘后才能完全确认，同收盘价成交包含理想化同步成交假设，不能视为无前视偏差的可执行业绩。对照列将同一完整周信号推迟至下一交易日开盘，底仓仍按相同起点收盘买入；另列单边 20 bp 成本压力测试。两者均展示组合年化。</p>
<p>覆盖原报告技术策略使用的六只 ETF（四条指数路线），未把 28 只产品快照全部当作长历史样本。长段 2021-08-02—2026-11-25；近段统一为 2025-01-02—2026-11-25，同一行两种策略使用完全相同的价格和日期。全仓对照此次按期初收盘成交，与原表的期初开盘买入存在口径差异。</p>`
for (const start of ['2021-08-02', '2025-01-02']) {
  const rows = data.rows.filter(r => r.main.start === start)
  section += `<h4>${start === '2021-08-02' ? '长段' : '近段'}｜${start}—2026-11-25</h4>`
  section += table(['ETF', '组合累计', '持有累计', '组合年化', '持有年化', '年化差/百分点', '组合最大回撤', '持有最大回撤', '组合平均仓位', '下一开盘年化', '20bp年化'], rows.map(r => [r.code, pct(r.main.total), pct(r.hold.total), pct(r.main.cagr), pct(r.hold.cagr), ((r.main.cagr - r.hold.cagr) * 100).toFixed(2), pct(r.main.drawdown), pct(r.hold.drawdown), pct(r.main.exposure), pct(r.nextOpen.cagr), pct(r.cost20.cagr)]))
}
section += `<details class="etf-details"><summary>展开逐笔交易与期末状态（仅列发生交易的半仓）</summary><p>逐笔价格为不复权实际收盘价；J 来自复权周线。底仓仅期初买入，以下不重复列出。期末持仓不模拟卖出。</p>`
for (const r of data.rows) {
  section += `<h4>${r.code}｜起点 ${r.main.start}｜${r.main.rounds.length} 笔闭合交易，期末${r.main.openPosition ? '策略仓持有' : '策略仓现金'}</h4>`
  section += table(['信号／成交日', '方向', '收盘价／元', '周线 J'], r.main.trades.map(t => [t.date, t.side, t.price.toFixed(3), t.j.toFixed(4)]))
}
section += `</details><p class="rp-src">数据读取及核验日 2026-12-08：512890、515450、563020 读取 D:/dfcf 本地东方财富日线并与公开行情逐日核对 OHLC；515300、515100、159307 使用东方财富公开不复权日线，分红拆分取天天基金公开记录。<a href="https://quote.eastmoney.com/sh512890.html">东方财富场内行情</a> · <a href="https://fundf10.eastmoney.com/fhsp_563020.html?fund=563020">分红记录</a> · <a href="https://support.futunn.com/topic149?from_platform=1&amp;lang=zh-cn">KDJ 指标说明</a>。年化按实际经过天数/365.25 计算，最大回撤按逐日账户权益（含现金）计算。复现并回填本节：<code>node scripts/render-dividend-low-vol-weekly-j.mjs</code>；只计算：<code>node scripts/backtest-dividend-low-vol.mjs D:/dfcf --weekly-j</code>。规则为用户指定，不进行事后参数寻优；历史回测不代表未来收益。</p></section>`
const path = 'report/A股红利低波ETF-横向比较-2026-11-25.html'
let html = await readFile(path, 'utf8')
const block = `<!-- weekly-j:start -->\n${section}\n<!-- weekly-j:end -->\n`
if (html.includes('<!-- weekly-j:start -->')) html = html.replace(/<!-- weekly-j:start -->[\s\S]*?<!-- weekly-j:end -->\n?/, block)
else html = html.replace('    <details class="etf-details" id="exit">', block + '    <details class="etf-details" id="exit">')
await writeFile(path, html)
console.log(`Updated weekly J results: ${data.rows.length} comparisons`)
