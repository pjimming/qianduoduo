'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRouter } = require('../../server/http/router');
const {
  API_ROUTE_PATTERNS,
} = require('../../server/http/routes');

test('explicit API route manifest has unique method and path patterns', () => {
  const keys = API_ROUTE_PATTERNS.map(
    ([method, pattern]) => `${method} ${String(pattern)}`,
  );
  assert.equal(keys.length, new Set(keys).size);
  assert.deepEqual(
    keys.filter((key) => !/\/api\/(health|b1|market-briefs|stock-strength)\b/.test(key.replaceAll('\\', ''))),
    [],
  );
  assert.equal(keys.includes('GET /api/health'), true);
  assert.equal(keys.includes('GET /api/b1/history'), true);
  assert.equal(keys.includes('POST /api/stock-strength/job/run'), true);
  assert.equal(keys.includes('GET /api/market-briefs/dates'), true);
});

test('router matches exact actions and regex parameters without fallback', () => {
  const handler = () => 'route';
  const fallback = () => 'fallback';
  const router = createRouter();
  for (const [method, pattern] of API_ROUTE_PATTERNS) {
    router.add(method, pattern, handler);
  }

  assert.equal(
    router.match('GET', '/api/stock-strength/2026-11-11')?.handler,
    handler,
  );
  assert.equal(
    router.match('GET', '/api/market-briefs/2026-11-11')?.handler,
    handler,
  );
  assert.equal(router.match('POST', '/api/stock-strength/2026-11-11'), null);

  const fallbackRouter = createRouter();
  assert.equal(
    fallbackRouter.match('GET', '/api/not-registered'),
    null,
  );
  assert.equal(typeof fallback, 'function');
});
