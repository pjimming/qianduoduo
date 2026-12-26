'use strict';

const { patterns: marketBriefPatterns } = require('../modules/market-briefs/routes');
const { patterns: stockStrengthPatterns } = require('../modules/stock-strength/routes');
const { patterns: b1Patterns } = require('../modules/b1/routes');

const API_ROUTE_PATTERNS = Object.freeze([
  ['GET', '/api/health'],
  ...marketBriefPatterns,
  ...stockStrengthPatterns,
  ...b1Patterns,
]);

function routeKey(method, pattern) {
  const normalizedPattern =
    pattern instanceof RegExp
      ? `/${pattern.source
          .replace(/\(\?:/g, '(')
          .replace(/[()]/g, '')}/${pattern.flags}`
      : String(pattern);
  return `${String(method).toUpperCase()} ${
    normalizedPattern
  }`;
}

module.exports = {
  API_ROUTE_PATTERNS,
  routeKey,
};
