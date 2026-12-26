'use strict';

const { execFile } = require('node:child_process');
const { mkdir, readFile, writeFile, rename, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { promisify } = require('node:util');
const { ROOT } = require('../config');

const directory = join(ROOT, 'run', 'stock-strength');
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });
const today = () => day.format(Date.now());

async function readJob(dir, date) {
  try {
    const record = JSON.parse(await readFile(join(dir, 'job.json'), 'utf8'));
    return date === undefined || record.date === date ? record : null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

// Keep the analysis material private. Older files only recorded the last update.
function historyOf(record) {
  if (!record) return [];
  if (record.history) return record.history;
  const { date, status, updatedAt, attempt, message, evidence } = record;
  return [{ date, status: status === 'RETRY' ? 'FAILED' : status,
    attempt: status === 'RETRY' ? 1 : attempt, trigger: 'scheduled',
    startedAt: status === 'RUNNING' ? updatedAt : null,
    finishedAt: status === 'RUNNING' ? null : updatedAt, message,
    boards: evidence?.boardCount, stocks: evidence?.stockCount }];
}

function due(time, date) {
  return ![0, 6].includes(new Date(date).getUTCDay()) && time >= Date.parse(date + 'T16:00:00+08:00');
}

async function persist(dir, record) {
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, 'job.' + process.pid + '.tmp');
  try {
    await writeFile(tmp, JSON.stringify(record) + '\n');
    await rename(tmp, join(dir, 'job.json'));
  } finally {
    await rm(tmp, { force: true });
  }
}

async function screen(date, signal) {
  let stdout;
  try {
    ({ stdout } = await promisify(execFile)(process.execPath,
      ['--use-env-proxy', 'scripts/stock-strength.mjs'],
      { cwd: ROOT, windowsHide: true, signal, timeout: 240000 }));
  } catch (error) {
    throw Error(error.stderr?.trim().split('\n').at(-1) || '行情筛选超时或无法启动');
  }
  if (stdout.trim() === 'CLOSED ' + date) return 'CLOSED';
  if (!stdout.startsWith(date + '｜')) throw Error('筛选结果日期不符');
  return 'READY';
}

// A single production server owns this timer. Neither the ledger nor the
// Codex task participates in scheduling or in the market download.
function createStockStrengthScheduler({ dir = directory, now = Date.now, run = screen,
  prepare = async date => (await import('../modules/stock-strength/analysis.mjs')).prepareAnalysis(dir, date),
  sleep = wait, logger = console } = {}) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer, running, finished, lastError;

  async function execute(date, manual) {
    const record = await readJob(dir);
    const previous = !manual && record?.date === date ? record : null;
    if (['CLOSED', 'FAILED', 'READY'].includes(previous?.status)) {
      finished = date;
      return;
    }
    const history = historyOf(record);
    if (history[0]?.status === 'RUNNING') {
      Object.assign(history[0], { status: 'INTERRUPTED', message: '上次运行中断，未记录结束时间' });
    }
    const trigger = manual ? 'manual' : previous?.trigger ?? 'scheduled';
    const save = (status, attempt, fields = {}) => {
      const updatedAt = new Date(now()).toISOString();
      if (status === 'RUNNING') {
        history.unshift({ date, trigger, attempt, startedAt: updatedAt, status });
        history.splice(60);
      } else {
        Object.assign(history[0], {
          status: status === 'RETRY' ? 'FAILED' : status, finishedAt: updatedAt,
          message: fields.message, boards: fields.evidence?.boardCount, stocks: fields.evidence?.stockCount,
        });
      }
      return persist(dir, { date, status, trigger, attempt, updatedAt, ...fields, history });
    };
    const active = () => !signal.aborted && day.format(now()) === date;
    if (previous?.status === 'RETRY') {
      const remaining = Date.parse(previous.updatedAt) + 60000 - now();
      if (remaining > 0) await sleep(remaining, undefined, { signal });
    }
    for (let attempt = previous?.attempt === 2 ? 2 : 1; attempt <= 2 && active(); attempt++) {
      await save('RUNNING', attempt);
      if (!active()) return;
      try {
        const status = await run(date, signal);
        if (!active()) return;
        if (!['CLOSED', 'READY'].includes(status)) throw Error('未知筛选状态');
        const evidence = status === 'CLOSED' ? undefined : await prepare(date);
        if (status === 'READY' && evidence?.date !== date) throw Error('分析材料日期不符');
        if (!active()) return;
        await save(status, attempt, { evidence });
        finished = date;
        logger.log('主线与强势股 ' + date + ' ' + status);
        return;
      } catch (error) {
        if (!active()) return;
        const message = error.message.slice(0, 300);
        logger.warn('主线与强势股 ' + date + ' 第' + attempt + '次失败 ' + message);
        if (attempt === 2) {
          await save('FAILED', attempt, { message });
          finished = date;
          return;
        }
        await save('RETRY', 2, { message });
        await sleep(60000, undefined, { signal });
      }
    }
  }

  function tick(manual = false) {
    const time = now();
    const date = day.format(time);
    if (running || signal.aborted || (!manual && finished === date) || !due(time, date)) return running;
    lastError = undefined;
    running = execute(date, manual).catch(error => {
      if (!signal.aborted) {
        logger.warn('收盘任务状态异常 ' + error.message);
        lastError = '运行记录读写失败，请检查本地文件和可用空间';
      }
    }).finally(() => { running = null; });
    return running;
  }

  return {
    tick,
    async status() {
      const record = await readJob(dir);
      const time = now();
      const date = day.format(time);
      return { date, running: Boolean(running), canRun: !running && !signal.aborted && due(time, date),
        retrying: Boolean(running && record?.status === 'RETRY'), error: lastError,
        history: historyOf(record) };
    },
    rerun() {
      if (signal.aborted) throw Object.assign(Error('收盘调度已停止'), { statusCode: 503 });
      if (running) throw Object.assign(Error('任务正在运行或等待重试'), { statusCode: 409 });
      const time = now();
      const date = day.format(time);
      if (!due(time, date)) throw Object.assign(Error('仅工作日北京时间 16:00 后可执行当日任务'), { statusCode: 409 });
      tick(true);
      return { date, accepted: true };
    },
    start() {
      if (timer || signal.aborted) return;
      logger.log('主线与强势股调度已启动，工作日北京时间 16:00');
      timer = setInterval(tick, 15000);
      timer.unref();
      tick();
    },
    stop() {
      clearInterval(timer);
      controller.abort();
      return running;
    },
  };
}

module.exports = { createStockStrengthScheduler, readJob, directory, today };
