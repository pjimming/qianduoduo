'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { openDatabase } = require('../lib/db');
const {
  createDailyBackup,
  pruneBackups,
} = require('../lib/backup');
const { todayShanghai } = require('../lib/metrics');
const {
  DEFAULT_PRODUCT_CSV,
  createServer,
} = require('./app');
const { DATA_TRUST_MODE, DEFAULT_DB } = require('./config');
const {
  createDashboardQueryService,
} = require('./modules/dashboard/service');
const {
  createAutomationRunner,
} = require('./jobs/automation-runner');
const { createAutomationScheduler } = require('./jobs/automation-scheduler');
const { createStockStrengthScheduler } = require('./jobs/stock-strength');
const { createB1Scheduler } = require('./jobs/b1-snapshots');
const { createStrategyRepository } = require('./modules/r2-strategy/repository');
const { createStrategyScheduler } = require('./jobs/r2-strategy-scheduler');
const { createStrategyRunner } = require('./jobs/r2-strategy-runner');
const { createStrategyService } = require('./modules/r2-strategy/service');
const { createSafeLogger } = require('./infrastructure/logging/logger');
const {
  terminateOcrProcesses,
} = require('./infrastructure/ocr');

const { readPolicy } = require('./modules/r2-strategy/policy-settings');
const { createScreeningRuntime } = require('./jobs/r2-screening');

function closeServer(server) {
  return new Promise((resolve, reject) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function runStartupMaintenance(repository, logger) {  try {
    const backup = createDailyBackup(repository.db, repository.dbPath, {
      dir: repository.backupDir,
    });
    pruneBackups(repository.backupDir, 45);
    if (backup.created) logger.log?.(`  每日备份：${backup.file}`);
  } catch (error) {
    logger.warn?.(`  每日备份失败：${error instanceof Error ? error.message : error}`);
  }
  try {
    const pruned = repository.tradeStore.pruneScreenshots({
      today: todayShanghai(),
      olderThanDays: 180,
    });
    if (pruned.removed > 0) {
      logger.log?.(`  已清理 ${pruned.removed} 张超过 180 天的成交截图原图`);
    }
  } catch (error) {
    logger.warn?.(`  截图清理失败：${error instanceof Error ? error.message : error}`);
  }
}

function startServer(options = {}) {
  const logger = createSafeLogger(options.logger || console);
  const repository = openDatabase({
    dbPath: options.dbPath || process.env.R2_DB_PATH || DEFAULT_DB,
    productCsvPath: options.productCsvPath || DEFAULT_PRODUCT_CSV,
    tradeInboxDir:
      options.tradeInboxDir || process.env.R2_TRADE_INBOX_DIR || undefined,
    dataTrustMode: options.dataTrustMode || DATA_TRUST_MODE,
    migrationPolicy: options.migrationPolicy || 'auto',
    logger,
  });
  const recoveredRuns = repository.automationStore.recoverInterruptedRuns();
  if (recoveredRuns > 0) {
    logger.warn?.(`  已标记 ${recoveredRuns} 条中断的自动任务为失败`);
  }

  if (options.maintenance !== false) {
    runStartupMaintenance(repository, logger);
  }

  const pidFile =
    options.pidFile || process.env.R2_SERVER_PID_FILE || '';
  if (pidFile) {
    try {
      fs.mkdirSync(path.dirname(pidFile), { recursive: true });
      fs.writeFileSync(pidFile, String(process.pid), 'ascii');
    } catch (error) {
      logger.warn?.(
        `  Server PID 文件写入失败：${
          error instanceof Error ? error.message : error
        }`,
      );
    }
  }

  const automationRunner =
    options.automationRunner ||
    createAutomationRunner({
      repository,
      logger,
      timeoutMs: options.automationTimeoutMs || 30000,
      dataTrustMode: options.dataTrustMode || DATA_TRUST_MODE,
      migrationPolicy: options.migrationPolicy || 'auto',
    });
  let strategyScheduler = null;
  const screening = createScreeningRuntime({
    ...options,
    screeningOptions: {
      ...options.screeningOptions,
      readScreeningPolicy: () => readPolicy(repository.db).settings.screening,
      onPublished: (event) => {
        try { options.screeningOptions?.onPublished?.(event); }
        catch (error) { logger.warn?.(`  初筛外部发布回调失败：${error instanceof Error ? error.message : error}`); }
        strategyScheduler?.run('screening_published');
      },
    },
  }, repository.dbPath, logger);
  const strategyRepository = createStrategyRepository(repository.db, {
    transactionManager: repository.transactionManager,
  });
  const strategy = createStrategyService({ repository, screening, strategyRepository });
  const dashboardQuery = createDashboardQueryService(repository, {
    automationRunner,
    screening,
    strategyState: strategyRepository.state,
  });
  try {
    dashboardQuery.projectDashboard();
  } catch (error) {
    logger.warn?.(
      `  启动状态投影失败：${error instanceof Error ? error.message : error}`,
    );
  }
  const scheduler = createAutomationScheduler({
    repository,
    runner: automationRunner,
    logger,
    taskTimeoutMs: options.automationTimeoutMs || 30000,
    onCycleComplete: () => dashboardQuery.projectDashboard(),
  });
  if (options.automation !== false) scheduler.start();
  const marketJobsEnabled = options.automation !== false && path.resolve(repository.dbPath) === DEFAULT_DB;
  const stockStrength = marketJobsEnabled ? createStockStrengthScheduler({ logger }) : null;
  const b1Snapshots = marketJobsEnabled ? createB1Scheduler({ logger }) : null;
  strategyScheduler = createStrategyScheduler({
    strategy,
    runner: options.strategyRunner || createStrategyRunner({ dbPath: repository.dbPath,
      screeningPath: screening.workerDbPath, timeoutMs: options.strategyTimeoutMs ?? 330000 }),
    logger,
    intervalMs: options.strategyIntervalMs || 300000,
    startupDelayMs: options.strategyStartupDelayMs ?? 5000,
    onDerived: () => dashboardQuery.projectDashboard(),
  });
  const server = createServer({
    stockStrengthJob: stockStrength,
    screening,
    repository,
    dashboardQuery,
    automationRunner,
  });
  const host = options.host || process.env.HOST || '127.0.0.1';
  const port = Number(options.port ?? process.env.PORT ?? 8765);
  let closing = null;
  let stopFileTimer = null;
  const stopFile = options.stopFile || process.env.R2_STOP_FILE || '';

  function stop({ exitProcess = false, exitCode = 0 } = {}) {
    if (closing) return closing;
    closing = Promise.allSettled([scheduler.stop(), screening.stop(), strategyScheduler.stop(), stockStrength?.stop(), b1Snapshots?.stop()])
      .then(() => {
        terminateOcrProcesses();
        return closeServer(server);
      })
      .catch((error) => {
        logger.error?.(error);
      })
      .then(() => {
        if (stopFileTimer) {
          clearInterval(stopFileTimer);
          stopFileTimer = null;
        }
        if (stopFile) {
          try {
            fs.rmSync(stopFile, { force: true });
          } catch {
            // The supervisor removes the marker as a fallback.
          }
        }
        try {
          screening.close();
        } catch (error) {
          logger.error?.(error);
        }
        try {
          repository.close();
        } catch (error) {
          logger.error?.(error);
        }
        if (options.installSignalHandlers !== false) {
          process.off('SIGINT', onSigint);
          process.off('SIGTERM', onSigterm);
        }
        if (exitProcess) process.exit(exitCode);
      });
    return closing;
  }

  const onSigint = () => stop({ exitProcess: true });
  const onSigterm = () => stop({ exitProcess: true });
  if (options.installSignalHandlers !== false) {
    process.on('SIGINT', onSigint);
    process.on('SIGTERM', onSigterm);
  }
  if (stopFile) {
    stopFileTimer = setInterval(() => {
      if (!fs.existsSync(stopFile)) return;
      stop({
        exitProcess: options.stopFileExitProcess !== false,
      });
    }, 250);
    stopFileTimer.unref?.();
  }

  const ready = new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      const address = server.address();
      const actualPort =
        address && typeof address === 'object' ? address.port : port;
      logger.log?.('');
      logger.log?.('  钱多多已启动');
      logger.log?.(`  打开：http://${host}:${actualPort}`);
      logger.log?.(`  数据库：${repository.dbPath}`);
      screening.start();
      stockStrength?.start();
        b1Snapshots?.start();
      if (options.automation !== false && options.strategyScheduler !== false) {
        strategyScheduler.start();
      }
      logger.log?.('  按 Ctrl+C 停止服务');
      logger.log?.('');
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      logger.error?.(`端口 ${port} 已被占用。可设置 PORT=其他端口后重试。`);
    } else {
      logger.error?.(error);
    }
  });

  return {
    server,
    repository,
    ready,
    stop,
    scheduler,
    strategy,
    strategyRepository,
    strategyScheduler,
    getStatus: () => ({
      listening: server.listening,
      closing: Boolean(closing),
      scheduler: scheduler.getStatus(),
      strategy: strategyScheduler.getStatus(),
    }),
  };
}

module.exports = {
  closeServer,
  createStrategyScheduler,
  runStartupMaintenance,
  startServer,
};
