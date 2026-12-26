# 钱多多投资工作台

钱多多在本机提供 A 股市场简报、强势股筛选、交易手册、选股、研究报告与科技图谱。首页打开[每日简报](http://127.0.0.1:8765/investment/briefs)。

[安装部署](SETUP.md) · [使用说明](USAGE.md) · [文档地图](docs/README.md) · [定时任务](codex-automations/README.md) · [当前事项](TODO.md)

## 页面

| 入口 | 路径 |
| --- | --- |
| 每日简报 | `/investment/briefs` |
| 主线与强势股 | `/investment/stock-strength` |
| 交易手册 | `/investment/trading-manual` |
| 选股 | `/investment/scoring` |
| 股票调研报告 | `/investment/research` |
| A 股科技图谱 | `/investment/tech-map` |

## 技术架构

前端使用 Vue 3、Vue Router、Vite 和 TypeScript。Node.js 后端采用模块化单体，`server/app.js` 装配 HTTP 路由，`server/lifecycle.js` 管理启停和市场任务。健康检查使用 `GET /api/health`。股票筛选和 B1 快照可独立运行，测试可通过 `automation: false` 关闭调度。

## 启动

要求 Node.js 24 或更高版本。

```powershell
npm install
```

日常生产模式双击 `start.bat`，或运行：

```powershell
npm start
```

页面为 `http://127.0.0.1:8765`。

开发模式双击 `start-dev.bat`，或运行：

```powershell
npm run dev:all
```

开发页为 `http://127.0.0.1:5173`。Vite 将 `/api` 代理到 `8765`，前后端文件变化会相应热更新或重启。

也可以分终端启动：

```powershell
npm run server
npm run dev
```

## 生产守护

首次部署或发布新版本：

```powershell
npm run prod:deploy
```

日常运维：

```powershell
npm run prod:status
npm run prod:start
npm run prod:restart
npm run prod:stop
npm run prod:install
npm run prod:uninstall
```

生产由当前用户 Windows 计划任务 `QianDuoDuo-Production` 独立托管：只在用户登录时通过无控制台的 `wscript.exe` 启动器隐藏运行一次，拉起 Supervisor 后退出，不执行定时健康巡检，也不会周期弹出 PowerShell。运行期间由 Supervisor 负责 Node 子进程异常退出后的递增退避重启。

`prod:deploy` 构建、测试、安装/更新计划任务并通过任务启动生产；`prod:install` 和 `prod:uninstall` 用于单独管理托管。`prod:stop` 写入持久停止意图后仍保留已安装任务，但登录任务不会拉起服务；`prod:start` 清除停止意图并通过计划任务启动。服务只监听 `127.0.0.1`。

生产文件：

- 守护脚本：`scripts/daemon.ps1`
- 独立登录托管：`scripts/production-host.ps1`
- 隐藏启动模板：`scripts/production-bootstrap-template.vbs`
- 部署脚本：`scripts/deploy-production.ps1`
- PID：`run/daemon.pid`、`run/server.pid`
- 托管状态：`run/host.json`、`run/host-state.json`、`run/supervisor.json`
- 停止意图：`run/host.stop`
- 日志：`logs/host.log`、`logs/daemon.log`、`logs/server-*.out.log`、`logs/server-*.err.log`

## 环境变量

复制 `.env.example` 为 `.env`，按需配置：

```dotenv
VITE_API_BASE_URL=
VITE_API_PROXY_TARGET=http://127.0.0.1:8765
```

- `VITE_API_BASE_URL`：生产 API 前缀；留空表示与页面同源。
- `VITE_API_PROXY_TARGET`：开发服务器代理目标。
## A 股收盘筛选

在「投资 → 主线与强势股 → 运行记录」查看执行时间、结果与失败原因。工作日 16:00 后可手动重新执行今日任务，复用通过校验的当日榜单，不触发 Codex。

钱多多后端在工作日北京时间 16:00 独立执行[主线板块与强势股筛选](codex-automations/market-daily-brief.md#收盘筛选)。平台核验交易日、下载东方财富板块和沪深京日线，校验后生成榜单、重合股变化及两期统计，失败等 60 秒重试一次。Codex 于 16:10 读取平台结果，判断主线、复盘并发送一条通知。同花顺 A 股人气日榜前 100 名用于观察市场偏好，不限制个股范围。东方财富行业和概念合并排名，先排除去重后 A 股成分不足 10 只的板块，再按 5 日、20 日涨幅分别递补至前 5，每个入榜板块再按这两个周期各取前 20 只，不足时按实际数量列出。从 2026-12-22 起，每个交易日收盘筛选成功后，脚本将「收盘简报」与当日榜单一起保存，显示在「投资 → 主线与强势股」顶部。工作台收盘简报正文约 300～400 字。「主线持续性」展示当日 5 日榜与 20 日榜按代码去重的全部板块，可按此前 4 日、当日、5 日和 20 日涨幅、上涨占比及成交额倍数排序。点击板块名可查看强势股。简报同时检验反证，复盘上期并给出一个次日改判条件。通知仍为三四句。排名与完整名单留在榜单，简报及通知不列名次变化或逐股点评。可按日期回看。工作台服务须在线，东方财富须同步当天板块成分表。Codex 离线时仍可查看榜单与统计，判断和通知需 Codex 运行。下载日线无需操作客户端窗口，不连接证券账户。

## 每日市场简报

每日市场简报入口为 `/investment/briefs`，按需读取投资科学公开 API，不调用 Serenity，也不再自行采集、整理或生成日报。日期来自源站 `/api/daily-market-analyses/dates`；正文来自 `/api/daily-market-analyses/YYYY-MM-DD` 的 `analyses`，支持早盘（morning_brief）、午盘（midday_brief）、收盘（market_overview），只显示当天已发布报告对应的时段按钮；默认最新日期，优先收盘分析，当前或链接指定时段缺失时切换至当天最新可用时段并同步链接；当天没有报告时显示未发布状态。可用 `?date=YYYY-MM-DD&period=midday_brief` 深链定位。正文保持源站 Markdown 内容，通过 DOMPurify 安全渲染；标注来源和北京时间发布时间，未发布或接口失败明确显示并允许重试，不用旧本地稿伪装成功。后端固定主机转发，不携带 Cookie 或凭证，仅短时内存缓存，不写入研究报告。Codex 任务 `a` 已暂停；`market-briefs/*.md` 保留为历史归档，原八章模板只约束历史手工稿，不约束接口原文。简报不进入报告清单、独立报告库或 GitHub Pages。

## 股票研究与报告

股票、主题、产业链、候选对比和公司事件研究统一使用 `serenity-skill`。默认生成静态 HTML 报告并进入报告库；用户明确要求“只分析、不要生成文件”时才省略。

- 报告源文件：`report/*.html`
- 统一正文模板：`report/report-template.css`（v1，示例 `docs/templates/report-template-example.html`）
- 共享卡片样式：`scripts/report-cards.css`；独立归档页样式 `scripts/report-library.css`
- 独立归档：`research/index.html`
- 应用阅读页：`/investment/research/:slug`
- 报告清单：`src/data/stockReports.json`
- 构建产物：`src/data/reportDocs/`、`src/data/reportSearch.json`、`public/research/media/`

新报告在 `<head>` 引入 `report-template.css` 并加 `data-report-template="v1"`，正文使用 `rp-hero`、`rp-section`、`rp-table-wrap` 等模板类，根节点为 `body.rp-doc`。应用报告库、独立归档和悬浮导航共用 `.report-card` 卡片；历史报告未加模板标记时继续按原样式渲染。

发布命令：

```powershell
npm run research:publish
```

命令会重建导航、清单、Vue 文档、检索索引和媒体，执行构建并重启本地服务。页面需要同时通过浅色/深色、桌面/移动和质量闸门后再提交。

GitHub Pages：

```powershell
npm run pages:build
```

公开站点只包含报告库、全部源报告、报告导航和科技图谱三视图。入口为 `https://pjimming.github.io/qianduoduo/research/`。

## A 股科技图谱

入口为 `/investment/tech-map`，数据来自 `src/data/techmap.json`，提供脑图、树状和表格视图。图谱属于 A 股产业资料。

## 验证

```powershell
npm run check
npm test
npm run build
npm run test:e2e
npm audit --omit=dev
```

端到端测试使用本机 Chrome 或 Edge。可以用 `CHROME_PATH` 指定浏览器。托管测试使用 `npm run test:daemon` 与 `npm run test:host`，通过隔离目录和临时端口运行。
