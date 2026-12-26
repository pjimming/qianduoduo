'use strict';

const http = require('node:http');
const { ROOT, STATIC_DIR } = require('./config');
const { handleCaughtError } = require('./http/errors');
const { isAllowedOrigin } = require('./http/middleware/origin');
const { createRouter } = require('./http/router');
const {
  API_ROUTE_PATTERNS,
  routeKey,
} = require('./http/routes');
const { sendError } = require('./http/response');
const { createStaticService } = require('./http/static');
const { createOperationsService } = require('./modules/operations/service');
const { createOperationsRoutes } = require('./modules/operations/routes');
const { createResearchService } = require('./modules/research/service');
const { createMarketBriefService } = require('./modules/market-briefs/service');
const { createMarketBriefRoutes } = require('./modules/market-briefs/routes');
const { createStockStrengthRoutes } = require('./modules/stock-strength/routes');
const { createB1Routes } = require('./modules/b1/routes');
const { createStockStrengthService } = require('./modules/stock-strength/service');

const staticService = createStaticService(STATIC_DIR);
const researchService = createResearchService({
  rootDir: ROOT,
  staticService,
});
function registerModuleRoutes(router, definitions, migrated) {
  for (const definition of definitions) {
    const key = routeKey(definition.method, definition.path);
    if (migrated.has(key)) {
      throw new Error(`重复注册 API：${key}`);
    }
    router.add(definition.method, definition.path, definition.handler);
    migrated.add(key);
  }
}

function createRequestHandler(options = {}) {
  const operations = createOperationsService();
  const router = createRouter();
  const marketBriefs = options.marketBriefs || createMarketBriefService();
  const migrated = new Set();

  registerModuleRoutes(
    router,
    [
      ...createOperationsRoutes(operations),
      ...createMarketBriefRoutes(marketBriefs),
      ...createB1Routes(),
      ...createStockStrengthRoutes(options.stockStrength || createStockStrengthService(), options.stockStrengthJob),
    ],
    migrated,
  );
  const unmigrated = API_ROUTE_PATTERNS
    .map(([method, pattern]) => routeKey(method, pattern))
    .filter((key) => !migrated.has(key));
  if (unmigrated.length) {
    throw new Error(`存在未迁移 API：${unmigrated.join(', ')}`);
  }

  const fallback = async (request, response, context) => {
    if (context.pathname === '/favicon.ico') {
      response.writeHead(204);
      response.end();
      return;
    }
    if (!context.pathname.startsWith('/api/')) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        sendError(response, 405, '请求方法不支持');
        return;
      }
      if (researchService.ownsAsset(context.pathname)) {
        researchService.serveAsset(request, response, context.pathname);
      } else {
        staticService.serveStatic(request, response, context.pathname);
      }
      return;
    }
    sendError(response, 404, '接口不存在');
  };

  return async (request, response) => {
    try {
      if (
        !['GET', 'HEAD'].includes(request.method || '') &&
        !isAllowedOrigin(request)
      ) {
        sendError(response, 403, '拒绝跨站写入请求');
        return;
      }
      await router.handle(request, response, fallback);
    } catch (error) {
      handleCaughtError(response, error);
    }
  };
}

function createServer(options = {}) {
  return http.createServer(createRequestHandler(options));
}

function createApp(options = {}) {
  return { server: createServer(options) };
}

module.exports = {
  API_ROUTE_PATTERNS,
  createApp,
  createRequestHandler,
  createServer,
  isAllowedOrigin,
};
