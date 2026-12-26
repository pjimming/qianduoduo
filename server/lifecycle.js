'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('./app');
const { createStockStrengthScheduler } = require('./jobs/stock-strength');
const { createB1Scheduler } = require('./jobs/b1-snapshots');
const { createSafeLogger } = require('./infrastructure/logging/logger');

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

function startServer(options = {}) {
  const logger = createSafeLogger(options.logger || console);
  const pidFile =
    options.pidFile || process.env.QDD_SERVER_PID_FILE || '';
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

  const marketJobsEnabled = options.automation !== false;
  const stockStrength = marketJobsEnabled ? createStockStrengthScheduler({ logger }) : null;
  const b1Snapshots = marketJobsEnabled ? createB1Scheduler({ logger }) : null;
  const server = createServer({
    marketBriefs: options.marketBriefs,
    stockStrength: options.stockStrength,
    stockStrengthJob: stockStrength,
  });
  const host = options.host || process.env.HOST || '127.0.0.1';
  const port = Number(options.port ?? process.env.PORT ?? 8765);
  let closing = null;
  let stopFileTimer = null;
  const stopFile = options.stopFile || process.env.QDD_STOP_FILE || '';

  function stop({ exitProcess = false, exitCode = 0 } = {}) {
    if (closing) return closing;
    closing = Promise.allSettled([stockStrength?.stop(), b1Snapshots?.stop()])
      .then(() => closeServer(server))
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
      stockStrength?.start();
      b1Snapshots?.start();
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
    ready,
    stop,
    getStatus: () => ({
      listening: server.listening,
      closing: Boolean(closing),
    }),
  };
}

module.exports = { closeServer, startServer };
