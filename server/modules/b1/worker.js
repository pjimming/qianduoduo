'use strict'
const { parentPort, workerData } = require('node:worker_threads')
const { loadMarket } = require('./repository')
const { scan } = require('./service')
async function run() {
  const market = loadMarket(undefined, workerData.archive)
  if (!workerData.archive) return scan(market)
  const result = await require('./history').updateHistory(market)
  await require('./pattern-history').updatePatterns(market)
  return result
}
run().then(result => parentPort.postMessage(result)).catch(error => {
  parentPort.postMessage({ error: error.code ? '本地行情或快照文件读写失败，请检查数据和磁盘' : error.message })
})
