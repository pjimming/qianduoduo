'use strict'
const { Worker } = require('node:worker_threads')
function evaluate(archive = false) {
  return new Promise((resolve, reject) => {
    const task = new Worker(require.resolve('./worker'), { workerData: { archive } })
    const timer = setTimeout(() => task.terminate(), archive ? 90000 : 45000)
    task.once('message', resolve)
    task.once('error', reject)
    task.once('exit', () => {
      clearTimeout(timer)
      reject(Error('扫描进程提前退出'))
    })
  })
}
module.exports = { evaluate }
