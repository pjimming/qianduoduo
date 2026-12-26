'use strict';

function createOperationsService({ now = () => new Date() } = {}) {
  return {
    health: () => ({ ok: true, time: now().toISOString() }),
  };
}

module.exports = { createOperationsService };
