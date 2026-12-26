# 钱多多工作区记忆

本文件只记录长期有效的约束、架构、数据口径和运行契约。任务是否完成、当前优先级、阻塞、测试数量、覆盖率、报告数量和服务快照从 `TODO.md`、Git、代码、数据库、API 和当次测试读取。

## 1. 工作区边界

钱多多是本地 A 股投资工作台，负责市场筛选、投资资料、股票研究和报告发布。应用首页为 `/investment/briefs`。

## 2. 应用与架构

- 前端为 Vue 3 + Vite + TypeScript + Vue Router；后端为 Node.js 24+ 模块化单体。
- 钱多多应用界面以本机桌面浏览器为默认目标，按至少 1280px 核验；移动端适配和验收仅在用户明确要求时纳入。
- `server.js` 是生命周期入口和兼容导出；`server/app.js` 装配应用；HTTP、业务域和基础设施分别位于 `server/http/`、`server/modules/`、`server/infrastructure/`。
- 保持现有 API 路径、方法、响应结构、SQLite schema、业务算法和账户口径兼容。业务读取使用只读查询；写操作由业务用例拥有事务边界。
- Codex 任务名称、时间、模型和完整提示词以 `codex-automations/README.md` 和本机实际任务定义为准；本文件只记录稳定职责。
- 切换 Codex 供应商后须同步核对定时任务模型与历史会话恢复元数据，不能只修改全局 `config.toml`；修复前备份，保留聊天正文和归档状态。
## 3. 投研与报告

- 收盘调度状态与最近 60 次尝试在 `run/stock-strength/job.json` 原子保存。GET `/api/stock-strength/job` 只返回执行摘要，POST `/api/stock-strength/job/run` 仅接受空对象，在工作日北京时间 16:00 后重跑当天平台任务。定时与手动共用执行锁和重试规则。历史快照和 Codex 调度不受影响。

- A 股主线与强势股由钱多多生产服务的 `server/jobs/stock-strength.js` 在工作日北京时间 16:00 独立运行 `scripts/stock-strength.mjs`。深交所日历及收盘校验通过后，直接下载东方财富当日 `day64` 板块和沪深京日线包，历史窗口存于 `run/stock-strength/market/`，当日成分表仍由东方财富客户端同步。日线下载不使用桌面操作，不修改客户端文件。同花顺 A 股人气日榜前 100 名用于观察市场偏好，不限制个股范围。东方财富行业和概念合并排名，先排除去重后 A 股成分不足 10 只的板块，再按 5 日、20 日涨幅分别递补至前 5，每个入榜板块再按这两个周期各取前 20 只，不足时按实际数量列出。筛选快照 `run/stock-strength/YYYY-MM-DD.json` 与上次相同规则的成功结果对比，平台入口为 `/investment/stock-strength`。新快照保存板块 category（东方财富成分表类型 2 为行业、3 为概念），页面分类联动个股，不改变总榜名次、增减及简报。旧快照只在读取时按当前成分表代码和名称匹配分类，不回写。不访问证券账户、持仓。从 2026-12-22 起，每个交易日收盘筛选成功后，脚本将「收盘简报」与当日榜单一起保存，显示在「投资 → 主线与强势股」顶部。简报仅使用当日完整榜单和同规则上期快照。平台自动处理 60 秒后重试一次、两期统计与上期验证材料，仅当 `run/stock-strength/job.json` 当日 READY 时交给工作日 16:10 启动的 Codex 任务。Codex 以 `node scripts/stock-strength-analysis.mjs` 读取材料，通过同命令加 `--submit` 提交判断，由平台代码校验、备份、仅更新当天 closingBrief 并回读，解释核心变化、依据、局限及下一期验证点，不回补历史。复盘使用深交所日历上一个交易日（closingBrief.review.date），与最近成功榜单（delta.since）分开。原样逐条核对上期 watch，保存已验证、需修正或待验证及依据，需修正时附新判断。缺失时说明原因，不跨日替代。closingBrief.overlap 按当日与 delta.since 同规则上期的行业和概念重合名单独立计算。各期先合并 5 日、20 日，再按股票代码求两类交集。名单只作兼容统计，强势股保留独立筛选。工作台「主线持续性」表格直接取所选日期快照 boards，覆盖 5 日和 20 日榜按代码去重的全部板块。Codex 提交 continuity.analysis，平台自动写入 closingBrief.continuity.boards 全部当日板块代码，拒绝部分或重复名单。旧版双板块解读只读兼容，表格仍展示全榜，不回写历史。工作台简报正文约 300～400 字，材料不足可缩短。先判断主线，结合当日、5 日及 20 日涨幅、上涨面、同批表现、此前 4 日累计涨幅估算和成交额相对此前 5 日均值的倍数比较新旧方向，检验一个反证，复盘上期条件并保留一个次日改判条件。合并通知仍为三四句。排名与完整名单留在榜单，简报及通知不列名次变化或逐股点评。排名对比仅作内部核对，历史简报保持原件。outsideRanks 仅保存上期相应板块、周期入榜且本期未进前 20 的排名证据，不扩大股票池。区分退出类别、板块退出主线榜及个股无有效排名。与每日市场简报、研究报告及 Pages 发布隔离。详见[收盘筛选](codex-automations/market-daily-brief.md#收盘筛选)。

- 个股、主题、产业链、候选对比和公司事件研究以 `serenity-skill` 为唯一工作流；先读 `SKILL.md`，再按需读取 references 和 assets。
- 每日市场简报入口为 `/investment/briefs`，按需读取投资科学公开 API，不调用 Serenity，也不再自行采集、整理或生成日报。日期来自源站 `/api/daily-market-analyses/dates`；正文来自 `/api/daily-market-analyses/YYYY-MM-DD` 的 `analyses`，支持早盘（morning_brief）、午盘（midday_brief）、收盘（market_overview），只显示当天已发布报告对应的时段按钮；默认最新日期，优先收盘分析，当前或链接指定时段缺失时切换至当天最新可用时段并同步链接；当天没有报告时显示未发布状态。可用 `?date=YYYY-MM-DD&period=midday_brief` 深链定位。正文保持源站 Markdown 内容，通过 DOMPurify 安全渲染；标注来源和北京时间发布时间，未发布或接口失败明确显示并允许重试，不用旧本地稿伪装成功。后端固定主机转发，不携带 Cookie 或凭证，仅短时内存缓存，不写入研究报告。Codex 任务 `a` 已暂停；`market-briefs/*.md` 保留为历史归档，原八章模板只约束历史手工稿，不约束接口原文。简报不进入报告清单、独立报告库或 GitHub Pages。
- 股票报告唯一可编辑源是 `report/*.html`；独立归档页是 `research/index.html`，应用阅读页是 `/investment/research/:slug`。
- 新报告默认使用 `report/report-template.css` v1：`<body class="rp-doc">`、`<main class="rp-wrap">`、`<link rel="stylesheet" href="report-template.css" data-report-template="v1">` 和一处非空 `<style>` 覆盖；示例见 `docs/templates/report-template-example.html`。构建只对带模板标记的报告内联模板 CSS，并把 `data-report-toc` 目录和 `data-report-layout` 双栏在应用阅读器中折叠为单列；未标记的历史报告走原回退。
- 三处报告卡片共用 `scripts/report-cards.css`：应用库、`research/index.html` 与悬浮导航使用同一 `.report-card` 字段语义（分类、日期、优先级、标题、摘要、发布时间、当前项），样式差异仅由 `.report-card--compact` 控制。
- `npm run research:publish` 重建报告库导航、`src/data/stockReports.json`、Vue 文档、检索索引和媒体。生成物不手工编辑。
- 报告以事实、解释和推断分离为核心；Serenity 证据阶梯、市场叙事与资金结构、五红灯和退出条件按 AGENTS 与 skill 执行。
- GitHub Pages 只发布报告库、源报告和科技图谱三视图；本地数据、截图、服务端代码、Vue 构建物和市场简报不进入公开产物。

## 4. 运行、测试与 Git

- 生产入口为 `http://127.0.0.1:8765`，开发入口为 `http://127.0.0.1:5173`。日常使用 `npm run prod:deploy|status|start|stop|restart`。
- 生产由当前用户 Windows 计划任务 `QianDuoDuo-Production` 独立托管：只有登录触发一次；安装器从 `scripts/production-bootstrap-template.vbs` 在 `C:\ProgramData\QianDuoDuoProduction` 生成 ASCII 路径启动器，由 `wscript.exe //B` 隐藏运行 PowerShell 拉起 Supervisor，不得周期巡检或弹出控制台窗口。任务动作、用户或触发器不匹配时 `prod:status` 不得声称自启已启用。旧 Startup 快捷方式必须移到 `run/legacy-startup/`，不得只是改名为 `.legacy-disabled` 后留在 Startup 目录，以免登录时触发“选取应用”弹窗。
- Supervisor 存活期间负责 Node 异常退出与递增退避重启；按用户要求不额外巡检或自动恢复 Supervisor。`prod:stop` 只写持久 `run/host.stop` 并停止运行时，不注销已安装任务；登录启动必须尊重停止意图，`prod:start` 清除意图后通过计划任务拉起。
- 运行时 PID 文件可能在注销后残留并被其他程序复用；`scripts/runtime-process.ps1` 统一校验进程类型、Supervisor 的脚本/工作区/端口、Node 的父进程及 PID 文件写入时点。普通权限读不到提权任务命令行时，Supervisor 必须匹配元数据中保存的实际进程创建时间；不能仅凭 PID 存活或历史来源字段认定运行。`prod:status` 的独立托管正常同时要求有效任务、真实运行时和 Health 正常。
- 后端检查按改动范围运行 `npm run check`、`npm test`、`npm run build`；涉及 HTTP、生命周期或 UI 时运行 `npm run test:e2e`；财务不变量使用覆盖率测试；依赖变化运行 `npm audit --omit=dev`。
- 应用仓库为 `https://github.com/pjimming/qianduoduo.git`，主分支 `main` 跟踪 `origin/main`。推送失败时保留本地提交并报告哈希与原因。

## 5. 自动化任务

- `a` 已暂停：应用按需读取投资科学早盘、午盘、收盘分析，不再定时采集、成稿、构建或自动提交。
