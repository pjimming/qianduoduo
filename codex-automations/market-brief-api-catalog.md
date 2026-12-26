# 每日市场分析接口目录

## 收盘筛选行情来源

供 `scripts/stock-strength.mjs` 收盘筛选和「主线与强势股」页收盘简报使用，与投资科学简报接口分开。自 2026-12-22 起，简报取自校验通过的当日快照及 delta.since 指向的同规则上期快照。按股票代码求交集核对当日涨跌，按板块代码和各周期排名比较进退。字段 `closingBrief` 包含同日 `date`、`headline` 和 `sections`，随当日快照先保存数据对比。平台在 `run/stock-strength/job.json` 保存最近一次调度状态及 READY 时的当日材料。平台于工作日北京时间 16:00 开始处理数据，Codex 于 16:10 读取当日材料，只提交分析文字，`scripts/stock-strength-analysis.mjs --submit` 比对材料后调用 `scripts/stock-strength-brief.mjs` 备份原件、原子替换当日简报并回读，榜单字段保持不变。复盘日期单独取深交所 recentSessions 返回的倒数第二日，落在 closingBrief.review.date。watch 保存逐条可核对的下一交易日条件，review.items 保留前一交易日原条件 point、status、evidence 和需修正时的 revision。review.judgment 取原简报第一段，conclusion 记录复盘结论。无可比条件时 items 为空并写 note，旧版简报可缺少 review 和 watch。closingBrief.overlap 保存 since、added、kept、removed、priorUp、currentUp 和 analysis。退出项的 stillListed 表示是否仍在当期强势股总榜。工作台简报正文约 300～400 字，headline 表达主线倾向，sections 只含一段比较新旧方向并检验反证的今日判断，「主线持续性」按当日快照 boards 展示 5 日与 20 日榜合并去重的全部板块。提交 continuity.analysis（两三句全榜解读），平台自动补齐 closingBrief.continuity.boards 全部板块代码。旧版双板块解读兼容读取，不限制表格范围，watch 只留一个可核验的改判条件。读取分析材料时从同日快照提取 boardMetrics，priorFour 按 (r5 − r1) × 100 / (100 + r1) 估算此前 4 日累计涨幅（%），缺少 r5 或分母无效时为空。cashRatio 为当日成交额与此前 5 日均值之比。旧版 overlap.analysis 保留兼容，简报和通知不再展示重合名单。材料中的 retained 对比连续入选同一组合的股票，trackedInTotal 跟踪上期组合在今日总榜的表现，缺样待核。各组合可能重复计股，不能直接相加。新写入的重合股成员仅保留代码、名称及退出项的 stillListed。逐股排名变化只作分析依据，旧版明细可读取。新快照 outsideRanks 记录上期入榜股在原板块同周期未入前 20 时的可核实名次或缺失原因，依据同一批行情、同一排序计算，不参与入选。旧快照缺少该字段时仅说明可证实的范围。matched 表示有旧板块类型按当前成分表匹配。首期或分类缺失时用 note 说明，仅在可核对时列 current。历史简报允许缺少 overlap。结果由原有 `GET /api/stock-strength/YYYY-MM-DD` 返回，不另调外部接口。

- 深交所 `https://www.szse.cn/api/report/exchange/onepersistenthour/monthList?month=YYYY-MM` 查 `jyrq` 与 `jybz`。未核实日期不能判为交易日。
- 东方财富终端的 `CDownloadDataEngine` 从 `http://dfcftdownload.caifutong.com.cn/day64/{bk,sh,sz}/YYYYMMDD.dat` 获取公开日线包。`bk` 为板块，`sh` 为上海，`sz` 包含深圳和北京。此为客户端实际使用的 HTTP 地址，未提供稳定性保证。`scripts/eastmoney-market.mjs` 仅访问这三个固定路径，不携带账户信息，不跟随重定向。`scripts/eastmoney-day64.py` 用标准库限量解压 LZMA，核对包内日期、市场、记录数、价格与量额，遇未知格式停止。
- 按深交所近 30 个交易日构造窗口。当日包每次重新请求。历史优先从 `run/stock-strength/market/` 读取，再读 `D:/dfcf/data/ClosedDownload/day64/`，缺失或损坏则下载对应日期。钱多多按日期原子更新独立缓存，不改写东方财富行情库。`D:/dfcf/data/hs_bk_crc_data_new.dat` 提供当天行业和概念成分。板块日线及沪、深、京各市场个股日线覆盖率均须达到 95%。
- 东方财富成分表使用类型 2、3（行业和概念）。板块按收盘价与 5、20 个交易日前收盘价计算涨幅，未满相应窗口时不参与该榜。全市场覆盖率校验后按去重 A 股成分数过滤，少于 10 只的跳过，两周期分别递补。新快照 minBoardMembers 为 10，历史无此字段的快照不参与新规则增减对比。
- 同花顺 `https://dq.10jqka.com.cn/fuyao/hot_list_data/out/hot_list/v1/stock?stock_type=a&type=day&list_type=normal` 返回 A 股人气日榜。接口没有单独的榜单日期，按 HTTP Date 核验当日收盘后响应时间并记录采集时刻。检查前 100 名连续、代码唯一，仅保存名次、名称、代码及概念标签。同一标签每只股票只计一次。不可用实时榜回填历史日期。
- 腾讯 `https://qt.gtimg.cn/q=` 分批请求成分股，核对交易日、收盘价与公开日线覆盖。字段 63、70 为 5 日、20 日涨幅，独立排名。任一必需来源异常均停止发布，不使用过期快照代替。

## 每日简报来源

关联 R2 巡检输出口径（2026-11-26）：`r2-2` 正文第一行和卡片标题必须直接说明有 N 项待办需处理或暂无待办、无需处理；有待办先列具体动作与入口，正常等待、低置信度评估及未到期观察/稍后提醒不计待办；无法核实时明确待办状态未核实。此调整不恢复任务 `a`，不改变市场简报接口或内容。

当前入口使用投资科学公开数据；原独立采集接口目录已退役，可从 Git 历史查询。不得保存或透传登录凭证，不将源站分析视为工作台自行核验的结论。

## QDD-MB-37：可用日期

- 最近验证：2026-11-11，匿名 HTTP 200。
- GET https://touzikexue.com/api/daily-market-analyses/dates
- Header：Accept: application/json；无 Cookie、Authorization、分页或日期参数。
- 响应：`dates`，YYYY-MM-DD 数组，去重后倒序展示。
- 本地转发：GET /api/market-briefs/dates；内存缓存60秒。
- 日期格式异常或源站错误显示读取失败；空数组显示暂无分析，不回退本地旧稿。

## QDD-MB-38：每日三时段分析

- 最近验证：2026-11-11，匿名 HTTP 200；未发布日期可返回404。
- GET https://touzikexue.com/api/daily-market-analyses/{YYYY-MM-DD}
- Header：Accept: application/json；无登录或专用请求头。`_ts` 非必要，不记录示例令牌。
- 响应：`trade_date` 必须等于请求日；`analyses[]` 包含 `analysis_type`、`title`、`content_markdown`、`published_at`、`generated_at`、`validation_status`。
- 类型：morning_brief早盘、midday_brief午盘、market_overview收盘；只展示已发布、非空正文。源站validation_status仅为来源字段，不代表本地事实核验。
- 本地转发：GET /api/market-briefs/{YYYY-MM-DD}；内存缓存30秒、合并同键并发请求、最多100个缓存键。
- 10秒超时、2MiB响应上限、固定主机且不跟随跳转；日期不符或格式错误拒绝展示，仅显示当天已发布报告的时段按钮；当前时段缺失时切换到当天最新可用时段，并同步选中项与链接；当天全无报告时显示未发布状态，网络失败提供重试。正文标注实际时段，不使用本地稿冒充。

内容仅在本地应用呈现，不写R2账本、报告库或GitHub Pages；源站新内容无需构建即可读取。

关联 R2 巡检口径（2026-11-16）：收益披露 T+N 按工作日计数，跳过周末和中国大陆法定放假日（周末调休上班不计入）；收益日不计作第 1 日。最终披露日当天仍 waiting，次日仍缺才提示。周末收益沿用周一合并披露起点，再加产品工作日 T+N；覆盖只消除缺口，不改写金额归属。日历覆盖不足时日期仅为估算、保持待核，不据此判漏记。市场简报接口及暂停任务 a 不变。

R2退出规则同步（2026-11-24）：退出决策须同时满足：近7个自然日总收益率<0.04410959%、有效同份额近1月年化<2.3%，且同一披露日近6月年化>近3月年化>近1月年化。三项同时满足后，已可赎份额自动生成待采纳退出提案，锁定份额保留到期退出意图；缺证据待核，等于阈值或窗口年化相等不触发。此规则仅用于R2巡检与决策，不参与市场简报接口或内容。

R2 自动任务停用同步：旧策略样本外观察已按用户要求停用：`r2-4` 为 `PAUSED`，周快照不再自动采集 TD-YIELD-002 样本或触发参数复核；日常/周五巡检不创建或重开单窗口高分、667828A 排名及4/8样本里程碑提醒。历史规格、cohort、台账和报告保留，仅在用户明确恢复后重新启用。当前 v9 策略、收益对账与后端公开初筛继续运行；Codex 周产品快照任务 `r2` 已关闭（PAUSED）。

关联 R2 巡检口径（2026-11-24）：工作日巡检 `r2-2` 对 v9 持仓近7日收益待核项执行 `node scripts/r2-weekly-nav-check.cjs`。按招行渠道和份额去重，报告公开净值的实际7个自然日区间、复算总收益率、当前退出阈值及待核原因。补查值供巡检核对，平台原判定继续显示。公开净值复算不写入个人收益、对账事实、消息中心或交易提案。

R2 周快照任务 `r2` 已于 2026-11-30 按用户要求关闭（PAUSED），不再自动抓取周 CSV；历史快照保留。后端公开初筛继续在工作日北京时间 09:30 自动更新，供当前 v9 策略使用。
