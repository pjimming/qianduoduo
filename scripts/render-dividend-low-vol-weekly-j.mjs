import { readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { auditReferenceTrades } from './dividend-low-vol-weekly-j-audit.mjs'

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
const longFull = data.rows.filter(r => r.full.start === '2021-08-02')
const recentFull = data.rows.filter(r => r.full.start === '2025-01-02')
const mainFull = longFull.find(r => r.code === '512890')
section += `<h3 id="weekly-j-full-title">全仓周线 J 极值｜与半仓策略、全仓持有比较</h3>
<p>2026-12-08 追加。<strong>初始 100% 现金，无长期底仓</strong>；空仓且完整周线 J≤0 时，动用全部可用现金买入；持仓且完整周线 J≥100 时，全部卖出，卖出所得含盈亏保留现金等待下一次信号。每次均全仓进出，不借款、不做空，现金收益为 0。KDJ 参数、预热、信号确认、收盘成交、分红再投及成本假设与上方半仓回测相同；期末未卖出的持仓仍按市值计入。</p>
<p><strong>结论：</strong>长段 ${longFull.length} 只中 ${longFull.filter(r => r.full.cagr > r.hold.cagr).length} 只年化超过全仓持有。512890 全仓 J 年化 ${pct(mainFull.full.cagr)}，半仓策略 ${pct(mainFull.main.cagr)}，全仓持有 ${pct(mainFull.hold.cagr)}；其他三只全仓 J 年化均落后持有。全仓 J 的四只长段最大回撤均低于持有，但平均仓位仅 ${pct(Math.min(...longFull.map(r => r.full.exposure)))}—${pct(Math.max(...longFull.map(r => r.full.exposure)))}，主要风险暴露显著不同。近段 ${recentFull.filter(r => r.full.cagr > r.hold.cagr).length}/${recentFull.length} 超过持有，样本与长段重叠。全仓择时放大了半仓机动部分的影响，并没有让收益优势跨产品稳定成立。</p>
<p>收盘价主结果仍包含信号确认与同收盘成交的理想化假设；下一开盘列使用信号之后首个交易日的开盘成交。两列以及 20 bp 压力测试均为全仓 J 账户整体年化。底仓策略指上方的「半仓长期持有＋半仓 J 择时」，持有对照指期初收盘全仓买入持有。</p>`
for (const rows of [longFull, recentFull]) {
  section += `<h4>全仓 J ${rows[0].full.start === '2021-08-02' ? '长段' : '近段'}｜${rows[0].full.start}—2026-11-25</h4>`
  section += table(['ETF', '全仓J累计', '全仓J年化', '半仓策略年化', '持有年化', '全仓J最大回撤', '持有最大回撤', '全仓J平均仓位', '下一开盘年化', '20bp年化'], rows.map(r => [r.code, pct(r.full.total), pct(r.full.cagr), pct(r.main.cagr), pct(r.hold.cagr), pct(r.full.drawdown), pct(r.hold.drawdown), pct(r.full.exposure), pct(r.fullNextOpen.cagr), pct(r.fullCost20.cagr)]))
}
const listing = data.rows.find(r => r.sample === 'listing' && r.code === '515450')
section += `<h3 id="weekly-j-515450-listing">515450 上市以来｜2020 年起的完整场内样本</h3>
<p>前述长段从 2021-08-02 开始，是沿用原报告的统一比较起点，不代表 515450 在此时才上市。<a href="https://www.sse.com.cn/disclosure/fund/announcement/c/new/2025-03-21/515450_20250321_B6G5.pdf">2025-03-21 基金产品资料概要第 1 页</a>列明：基金成立于 2020-01-17，上市交易日为 <strong>2020-02-26</strong>。本地东方财富日线首日与上市日一致，已与公开 OHLC 核对。现补充 <strong>${listing.full.start}—${listing.full.end}</strong> 的全部可交易历史；三种策略在同一起点从零开始，不把后续信号或上市前指数行情代入。</p>
<p>上市初期先积累 9 根周线后才按既定公式计算有效 J 值；全仓 J 初始全部现金，半仓策略初始只买底仓。按本次 KDJ 初始化与复权口径，首个实际 J≤0 买入日为 <strong>${listing.full.trades[0].date}</strong>，此前全仓 J 一直空仓。完整样本全仓 J 共 ${listing.full.rounds.length} 笔闭合交易，期末${listing.full.openPosition ? '仍持有' : '为现金'}。起点发生变化后，策略的持仓路径可能不同于 2021-08-02 重新从现金开始的样本，不能直接拼接两段收益。</p>`
section += table(['515450 策略', '累计收益', '年化收益', '最大回撤', '平均仓位'], [
  ['全仓周线 J', pct(listing.full.total), pct(listing.full.cagr), pct(listing.full.drawdown), pct(listing.full.exposure)],
  ['半仓持有＋半仓 J', pct(listing.main.total), pct(listing.main.cagr), pct(listing.main.drawdown), pct(listing.main.exposure)],
  ['全仓买入持有', pct(listing.hold.total), pct(listing.hold.cagr), pct(listing.hold.drawdown), pct(listing.hold.exposure)],
])
section += `<p><strong>完整区间的结论仍是降低回撤、牺牲收益：</strong>全仓 J 年化 ${pct(listing.full.cagr)}，低于全仓持有的 ${pct(listing.hold.cagr)}；平均仓位 ${pct(listing.full.exposure)}。将全仓 J 改为信号后下一交易日开盘成交，完整区间年化为 ${pct(listing.fullNextOpen.cagr)}；同收盘成交但单边成本提高至 20 bp 时为 ${pct(listing.fullCost20.cagr)}。现金等待期计入年化区间，没有只按持仓天数年化；其余假设沿用上文，历史回测不代表未来收益。</p>`
const audit = auditReferenceTrades(data)
const aligned = audit.row
const previous512890 = longFull.find(r => r.code === '512890')
section += `<h3 id="weekly-j-512890-aligned">512890 交易记录核对｜2020-01-10 起、单边 0.03%</h3>
<p>2026-12-08 按用户补充的回测条件核对：起点为 <strong>2020-01-10</strong>，每笔成交按成交额扣 <strong>0.03%（3 bp）</strong>，不另加滑点；终点继续采用本报告的 <strong>2026-11-25</strong>。收到的 11 笔历史回测记录，其全部买卖日期、不复权成交价及逐笔净收益均与 <strong>512890 华泰柏瑞</strong> 本地／公开行情及本模型匹配。它与前一节单独补测的 515450 南方是不同 ETF，不应混用收益数字。</p>
<p>这里的差距可具体拆开：①标的不同，515450 上市以来全仓 J 年化 ${pct(listing.full.cagr)} 不代表 512890；②此前 512890 长段从 2021-08-02 才从现金开始，少了 2020-09-30、2021-01-22、2021-07-30 买入的 3 笔交易，因此为 8 笔、累计 ${pct(previous512890.full.total)}、年化 ${pct(previous512890.full.cagr)}；③此前单边 8 bp 包含 5 bp 滑点，此处按用户确认仅扣 3 bp。对齐为同一 11 笔后，8 bp 累计 ${pct(aligned.full.total)}，3 bp 累计 ${pct(aligned.fullCost3.total)}，费用差带来的累计差为 ${((aligned.fullCost3.total - aligned.full.total) * 100).toFixed(2)} 个百分点，并非主要差距来源。</p>
<p><strong>逐笔信号无需更改。</strong>表内净收益为：卖价÷买价×(1−0.0003)÷(1＋0.0003)−1。11 笔全仓复投依次连乘后，累计收益为 <strong>${pct(audit.compounded)}</strong>；它对应整个 ${aligned.fullCost3.start}—${aligned.fullCost3.end} 区间的年化 <strong>${pct(aligned.fullCost3.cagr)}</strong>。年化包含空仓等待期，不用各笔收益简单相加，也不只按持仓天数年化。</p>`
section += table(['512890 同起止与费用', '累计收益', '年化收益', '最大回撤', '平均仓位'], [
  ['全仓周线 J · 3 bp', pct(aligned.fullCost3.total), pct(aligned.fullCost3.cagr), pct(aligned.fullCost3.drawdown), pct(aligned.fullCost3.exposure)],
  ['半仓持有＋半仓 J · 3 bp', pct(aligned.mainCost3.total), pct(aligned.mainCost3.cagr), pct(aligned.mainCost3.drawdown), pct(aligned.mainCost3.exposure)],
  ['全仓买入持有 · 3 bp', pct(aligned.holdCost3.total), pct(aligned.holdCost3.cagr), pct(aligned.holdCost3.drawdown), pct(aligned.holdCost3.exposure)],
])
section += `<details class="etf-details"><summary>展开用户 11 笔回测记录的逐笔核对（全部匹配）</summary>`
section += table(['买入日', '卖出日', '买入价／元', '卖出价／元', '用户净收益', '3bp复算净收益', '买入J', '卖出J'], audit.records.map(r => [r.buyDate, r.sellDate, r.buyPrice.toFixed(3), r.sellPrice.toFixed(3), r.reported.toFixed(2) + '%', pct(r.net), r.buyJ.toFixed(4), r.sellJ.toFixed(4)]))
section += `</details><p>上述对齐用于解释回测差异，未调整阈值或事后筛选交易。收盘信号按同收盘成交仍为理想化假设；本节主结果为了复现用户记录采用 3 bp，与前文含滑点的 8 bp 主表分别标注。未据此将 512890 的结果外推至所有红利低波 ETF。</p>`
section += `<details class="etf-details"><summary>展开周线 J 逐笔交易与期末状态（8 bp 主口径）</summary><p>半仓策略的机动仓和全仓 J 的信号、成交日、价格及期末持仓状态相同，交易金额不同：前者期初投入 50% 并保留长期底仓，后者期初投入 100% 且无底仓。逐笔价格为不复权实际收盘价；J 来自复权周线。期末持仓不模拟卖出。</p>`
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
