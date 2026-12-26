'use strict';

const { sendJson } = require('../../http/response');

function createOperationsRoutes(operations) {
  return [
    {
      method: 'GET',
      path: '/api/health',
      handler(request, response) {
        sendJson(response, 200, operations.health());
      },
    },
  ];
}

module.exports = {
  createOperationsRoutes,
};
