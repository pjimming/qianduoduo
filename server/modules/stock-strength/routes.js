'use strict';

const { sendJson } = require('../../http/response');

const patterns = [
  ['GET', '/api/stock-strength/dates'],
  ['GET', /^\/api\/stock-strength\/\d{4}-\d{2}-\d{2}$/],
];

function createStockStrengthRoutes(service) {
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
        sendJson(response, 200, await service.daily(pathname.split('/').at(-1), { includeFocus: true }));
      },
    },
  ];
}

module.exports = { createStockStrengthRoutes, patterns };
