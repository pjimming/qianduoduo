'use strict'
const { evaluate } = require('./evaluate')
const { readScoredHistory } = require('./pattern-history')
const { getChart } = require('./chart-service')
const { sendJson } = require('../../http/response')
const patterns = [['GET', '/api/b1/scan'], ['GET', '/api/b1/history'], ['GET','/api/b1/kline']]
function createB1Routes(run = evaluate, history = readScoredHistory, chart = getChart) {
  let pending
  return [{ method: 'GET', path: patterns[0][1], async handler(request, response) {
    pending ??= Promise.resolve().then(run).catch(() => ({ error: '本地扫描失败，请重试' }))
      .finally(() => { pending = undefined })
    const result = await pending
    sendJson(response, result.error ? 503 : 200, result)
  } }, { method: 'GET', path: patterns[1][1], async handler(request, response) {
    try {
      sendJson(response, 200, { days: await history() })
    } catch {
      sendJson(response, 503, { error: '本地 B1 快照读取失败' })
    }
  } }, { method: 'GET', path: patterns[2][1], async handler(request, response, { requestUrl }) {
    const params = requestUrl.searchParams
    try {
      const {status,body} = await chart({code:params.get('code'), date:params.get('date'), mode:params.get('mode') ?? 'qfq'})
      sendJson(response,status,body)
    } catch {
      sendJson(response,503,{error:'东财本地日线读取失败，请检查行情文件后重试'})
    }
  } }]
}
module.exports = { createB1Routes, patterns }
