# DSH 收盘简报历史配置

以下为旧任务记录。当前工作台通过公开 API 读取简报，任务配置见 [定时任务](README.md)。

### 1. 钱多多A股收盘简报（DSH）

- cron：`0 18 * * *`
- 业务文档：`codex-automations/market-daily-brief.md`，关联 `codex-automations/market-brief-api-catalog.md`
- prompt：

```text
【定时任务】钱多多A股收盘简报（每天 18:00，Asia/Shanghai）。
本轮为自动触发：禁止复用本会话历史做业务判断，禁止自行执行业务步骤。
请调用 subagent 工具（不要用 subagent_fork）派发一个全新子代理，并在其 prompt 中写明：
1. 工作区：D:\codex\钱多多财富工作台；
2. 完整读取 codex-automations/market-daily-brief.md 与 codex-automations/market-brief-api-catalog.md；
3. 严格执行 market-daily-brief.md「提示词」代码块中的要求，<WORKSPACE> 一律替换为上述工作区路径；写文件、发布、提交按文档的授权与验收步骤执行；
4. 完成后只返回：执行结果、生成或更新的文件路径、关键日期、失败项及原因、需要用户确认的事项；不要返回长日志或全文。
子代理返回后，用不超过 150 字向用户汇总；若失败，报告失败点与已完成部分，不要自行重试写操作。
```
