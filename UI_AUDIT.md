Method: dual-agent baseline (A: UI-AUDIT-20261106-03 · B: UI-AUDIT-20261106-04), followed by a desktop verification pass

# 钱多多前端设计与技术审计

2026-11-06 · 工作区基线 `2406de2`。以下保留投资页面的历史审计结果。

## Critique 评分

站点综合 **21/40**，属于可用且需要明显改进。评分 0–4，满分表示完成度很高。列依次为状态可见、贴近真实任务、用户控制、一致性、错误防护、识别优先、效率、简洁、错误恢复和帮助。本轮十项均适用，综合分是对跨页关键任务的独立判断。

| 页面 | 状态 | 任务 | 控制 | 一致 | 防错 | 识别 | 效率 | 简洁 | 恢复 | 帮助 | 总分 /40 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 科技图谱 | 3 | 3 | 3 | 2 | 2 | 2 | 3 | 2 | 2 | 2 | 24 |
| 调研报告库 | 2 | 2 | 2 | 2 | 2 | 2 | 3 | 1 | 1 | 2 | 19 |
| 每日市场简报 | 1 | 3 | 3 | 3 | 1 | 3 | 3 | 2 | 3 | 2 | 24 |
| 应用内报告阅读 | 3 | 3 | 1 | 2 | 1 | 3 | 2 | 2 | 2 | 2 | 21 |

### 共享问题

| ID | 级别 | 问题与证据 | 改进 |
| --- | --- | --- | --- |
| A04 | **P1** | 图谱小于 12px 的直接文本元素在脑图/树状/表格分别采到 21/1185/1296 个（含首屏下方，最低样本 10.5px）。抽样 AIGC 报告三处图中数据为 11.5px。通用 `readability.css` 与其后的覆盖存在历史小字号。 [techmap.css](src/styles/techmap.css#L344) · [readability.css](src/styles/readability.css) · [抽样报告](report/AIGC-行业调研-2026-11-06.html#L118) | 按主区、侧栏、表格、SVG 和报告逐项核查渲染大小。先覆盖可复现的不足 12px 文本，再逐步收敛到字号变量。用 `typeset`。 |
| A05 | **P2** | Vite 审计构建到系统临时目录。独立全文索引为 1,168.55 kB，gzip 457.84 kB，全局 CSS 约 170.32 kB。索引通过独立模块按需加载。当前证据说明构建体积，未测用户感知延迟。 [InvestmentResearchView.vue](src/views/InvestmentResearchView.vue#L58) · [main.ts](src/main.ts) | 记录首个全文查询与全局样式的加载成本，再评估分片、缓存和样式路由拆分。用 `optimize`。 |
| A06 | **P3** | 减少动态效果时，通用 CSS 把动画和过渡时长统一压到 0.01ms。Chrome 验证滚动转为即时。 [panels.css](src/styles/readability.css) | 分辨需要取消的位移与需要保留的状态反馈，对组件逐项覆盖。用 `animate`。 |

### 按页面记录

| 页面 | ID / 严重程度 | 问题、证据与影响 | 改进建议 |
| --- | --- | --- | --- |
| 科技图谱 `/investment/tech-map` | M01 **P1** | 图谱节点元数据和说明低于 12px，画布默认缩放进一步降低实际阅读大小。 [techmap.css](src/styles/techmap.css#L344) · [TechMapCanvas.vue](src/components/techmap/TechMapCanvas.vue#L656) | 保证初始阅读尺寸。缩放变化时保留可在树状或表格中读取的同一节点信息。用 `typeset`。 |
| 科技图谱 | M02 **P2** | 视图切换、搜索、打印、全屏、展开和缩放同时占据工具区，视图标签无法通过右方向键切换焦点。脑图节点展开仅有点击，树状与表格提供另一条浏览路径。 [InvestmentTechMapView.vue](src/views/InvestmentTechMapView.vue#L126) · [TechMapCanvas.vue](src/components/techmap/TechMapCanvas.vue#L723) | 突出视图和搜索。按操作频率分组其他动作，补方向键和焦点反馈，确保键盘能展开与进入同一节点。用 `distill`、`harden`。 |
| 调研报告库 `/investment/research` | L01 **P2** | 分类按钮共 28 个。选“电子材料”后搜“利润革命”，元数据结果为零，正文仍命中 AIGC。返回库会丢失搜索状态。 [InvestmentResearchView.vue](src/views/InvestmentResearchView.vue#L17) | 提供常用分类与“更多”，区分正文和元数据范围，在返回时恢复筛选和滚动位置。用 `clarify`、`layout`。 |
| 调研报告库 | L02 **P2** | 正文索引失败缺少可见错误与重试。用户易把未加载当作无命中。 [InvestmentResearchView.vue](src/views/InvestmentResearchView.vue#L58) | 分开加载中、已查无结果和暂时不可用，提供重试并保留查询词。用 `harden`。 |
| 每日市场简报 `/investment/briefs` | B01 **P1** | 拦截并延迟 Markdown 1.2 秒，切至 11-04 时纸面日期先更新而正文仍为 11-05。阻断请求时同时出现“已按日期加载原文”与“简报读取失败”。 [InvestmentBriefsView.vue](src/views/InvestmentBriefsView.vue#L68) · [页内状态](src/views/InvestmentBriefsView.vue#L210) | 将展示日期绑定到已加载正文，明确标记过渡状态并提供重试，保留日期深链。用 `harden`。 |
| 每日市场简报 | B02 **P2** | 页眉在日期区后还展示 Markdown 加载说明，正文固定八章，当前页面缺少面向读者的章内导航。 [InvestmentBriefsView.vue](src/views/InvestmentBriefsView.vue#L153) | 把日期导航和数据状态合为一组，提供关键章节锚点，保留日期、来源、表格单位与原章节。用 `layout`。 |
| 应用内报告阅读 `/investment/research/:slug` | R01 **P1** | 在抽样报告中，1280px 时宽表容器 700px、内容 980px，1440px 时容器 860px。两次聚焦表格后按右方向键均切到下一篇，原生横滚被截获。涉及 WCAG 2.1.1 的键盘可操作性。 [InvestmentReportView.vue](src/views/InvestmentReportView.vue#L138) | 左右切篇快捷键避开表格与其他原生可交互元素，保留独立目录和可聚焦表格。用 `harden`。 |

## 后续交付顺序

按 [UI_REDESIGN_PLAN.md](UI_REDESIGN_PLAN.md) 执行。先确认设计系统，再以收益概览、产品与配置分别试点。按页面批次处理误提交、日期归属和键盘问题，相关回归作为该页交付条件。最后进行 `polish`。
