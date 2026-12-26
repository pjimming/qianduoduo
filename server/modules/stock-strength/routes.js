'use strict';

const { sendJson } = require('../../http/response');
const { readJsonBody } = require('../../http/middleware/json-body');

const patterns = [
  ['GET', '/api/stock-strength/dates'],
  ['GET', /^\/api\/stock-strength\/\d{4}-\d{2}-\d{2}$/],
  ['GET', '/api/stock-strength/job'],
  ['POST', '/api/stock-strength/job/run'],
];

function createStockStrengthRoutes(service, job) {
  return [
    {
      method: 'GET', path: patterns[0][1],
      async handler(request, response) {
        sendJson(response, 200, await service.dates());
      },
    },
    {
      method: 'GET', path: patterns[1][1],
      async handler(request, response, { pathname }) {
        sendJson(response, 200, await service.daily(pathname.split('/').at(-1), { includeFocus: true, includeHighs: true, includeStreaks: true }));
      },
    },
    {
      method: 'GET', path: patterns[2][1],
      async handler(request, response) {
        sendJson(response, 200, job ? await job.status() : {
          running: false, canRun: false, history: [], error: '当前服务未启用收盘任务',
        });
      },
    },
    {
      method: 'POST', path: patterns[3][1],
      async handler(request, response) {
        const body = await readJsonBody(request, 1024);
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) {
          return sendJson(response, 400, { error: '仅可重新执行当日任务，不接受日期或其他参数' });
        }
        if (!job) return sendJson(response, 503, { error: '当前服务未启用收盘任务' });
        sendJson(response, 202, job.rerun());
      },
    },
  ];
}

module.exports = { createStockStrengthRoutes, patterns };
