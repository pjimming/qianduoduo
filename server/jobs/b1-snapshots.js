'use strict'
const { evaluate } = require('../modules/b1/evaluate')
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })

// 生产工作台独立运行。启动补缺，盘后等待东财落盘，不依赖其它行情任务或页面访问。
function createB1Scheduler({ now = Date.now, run = () => evaluate(true), logger = console } = {}) {
  let timer, running, completed, lastSlot, lastError, stopped = false
  function tick() {
    const time = now()
    const date = day.format(time)
    if (stopped || running || completed === date) return running
    const close = Date.parse(date + 'T16:00:00+08:00')
    // 盘前按小时补缺，盘后按十分钟重试。休市时以本地基准日线为准，不造新日期。
    const slot = date + (time < close ? '-pre-' + Math.floor(time / 3600000) : '-post-' + Math.floor(time / 600000))
    if (slot === lastSlot) return
    lastSlot = slot
    running = Promise.resolve().then(run).then(result => {
      if (result.error) throw Error(result.error)
      if (result.date === date) completed = date
      if (result.updated) logger.log?.('B1 收盘快照已更新至 ' + result.date)
      lastError = undefined
    }).catch(error => {
      if (error.message !== lastError) logger.warn?.('B1 快照稍后重试：' + error.message)
      lastError = error.message
    }).finally(() => { running = undefined })
    return running
  }
  return {
    tick,
    start() {
      if (timer || stopped) return
      timer = setInterval(tick, 60000)
      timer.unref()
      tick()
    },
    stop() {
      stopped = true
      clearInterval(timer)
      return running
    },
  }
}
module.exports = { createB1Scheduler }
