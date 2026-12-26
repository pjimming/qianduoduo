# 安装与部署

使用 Node.js 24 或以上版本和 npm。Windows 生产托管需要 PowerShell 和当前用户的计划任务权限。先在项目根目录安装依赖并构建。

```powershell
npm ci
npm run build
npm run server
```

打开 [本机首页](http://127.0.0.1:8765/)，通过 [Health](http://127.0.0.1:8765/api/health) 核对服务。生产托管和前台运行共用同一端口，切换前先关闭前台服务。

## 开发

```powershell
npm run dev:all
```

开发页是 `http://127.0.0.1:5173`，API 代理到 `8765`。

## 启动方式与生产守护

### 最小方式

双击 `start.bat`。脚本会构建并通过独立生产托管启动，浏览器随后打开；生产进程不再依附启动窗口。

### 当前机器的方式

当前机器使用生产守护：

```powershell
npm run prod:start
npm run prod:status
```

状态同时显示计划任务定义、唯一登录触发、实际 Supervisor/Server、独立来源、停止意图和最近一次隐藏启动结果。当前用户计划任务为 `QianDuoDuo-Production`；仅存在同名任务或旧 Startup 快捷方式不会被报告为有效自启。

### 独立托管完整部署

```powershell
npm run prod:deploy
```

它会构建、跑测试、注册/更新当前用户计划任务，再通过任务启动 Supervisor 并检查健康状态。首次安装或更新任务需要 UAC；当前用户必须能注册本机任务。

计划任务只在登录时由无控制台的 VBS 启动器隐藏运行一次，拉起 Supervisor 后退出，不弹出 PowerShell 控制台，也不执行分钟巡检。运行期间 Supervisor 对 Node 异常退出执行递增退避重启；Supervisor 本身消失时需显式运行 `prod:start`。机器重启并完成用户登录后，无需手动执行 `prod:start`。

### 停止与重启

```powershell
npm run prod:stop
npm run prod:restart
```

`prod:stop` 写入 `run/host.stop` 并停止运行时，计划任务仍保留但后续登录启动会隔离；`prod:start` 清除停止意图并通过任务恢复，`prod:restart` 依次执行两者。完全移除托管使用 `npm run prod:uninstall`。

---

## 投研与定时任务

报告源文件与发布步骤见 [README](README.md#股票研究与报告)。投研使用 `serenity-skill`。市场任务的职责及环境见[定时任务](codex-automations/README.md)。

## 分享前检查

仅分享已审查的源文件。排除本机 `data/`、`run/`、`logs/`、环境配置、个人截图和凭证。公开报告归档由 `npm run pages:build` 按白名单构建。
