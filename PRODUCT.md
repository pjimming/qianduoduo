# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

钱多多面向跟踪 A 股行情、筛选个股、查阅研究资料的个人投资者。

## Product Purpose

帮助用户核对市场变化、比较板块与公司表现，并追溯研究证据。

## Positioning

本地个人投资工作台。

## Operating Context

- 在投资区按日期读简报、按主题或代码找报告、在科技图谱查看产业位置，并通过原文确认出处。

## Capabilities and Constraints

- 通过主线与强势股、交易手册和选股页面开展日常复盘。
- 本地数据保持私有。公开静态归档承载股票报告、报告库和图谱。每日市场简报按需读取投资科学公开 API，提供早盘、午盘与收盘分析；历史本地 Markdown 保留归档。

## Brand Commitments

名称为「钱多多」，以中文为主要界面语言。用户指定专业金融终端与现代 SaaS 工作台相结合，保留紧凑的数据对照，减少装饰和嵌套。关键财务信息优先显示。

## Evidence on Hand

- [项目功能与路由](README.md#页面)、[日常操作](USAGE.md#日常使用)。
- [项目边界与可读性要求](AGENTS.md)、[应用路由](src/router/index.ts)、[页面与组件](src/views)及本次[审计证据](UI_AUDIT.md)。

## Product Principles

1. 展示行情日期、数据范围和来源。
2. 缺失、过期或加载失败时明确提示。
3. 研究事实与推断分别表达，保留原文入口。

## Accessibility & Inclusion

支持浅色、深色和跟随系统。信息文字至少 12px，正文对比度至少 4.5:1，大号文字、图标和界面边界至少 3:1。应用默认只面向桌面浏览器，按至少 1280px 核验；用户明确要求时再纳入移动端。宽表在自身容器内滚动。状态同时使用文字或可区分形状。主要任务包含键盘和焦点路径。
