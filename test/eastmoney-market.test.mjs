import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dailyHistory, decodeArchives, downloadArchive } from '../scripts/eastmoney-market.mjs'
import { screenDate, recentSessions, checkDownloadedShares } from '../scripts/stock-strength.mjs'

// Synthetic day64 records for 2026-12-21, 100 per market. Open 100, high 102,
// low 99, close 101 in quote units. Volume 100000, cash delta +2000.
const packed = {
  "bk": "AV0AQAAAADKKQqAT2XwR5BLgETxBVgZCRE/oESAc418LBj9IrYxszWiw0oKgUjdy1yn27YgMDXKPieCzmmtCmpy2eaPy20o/IjqKSzke76kOSv1rBXdxSRsNsuvK6eJyBSdACKlW8aDbMIN1luta0fwJJ4k+CXvpXyCc5m4z/p+4t/cv07PPDwymrD1njuZCsyFDA7IB8fyc9RBQHCs3xfKvaSB2u9JtyzM1A9ADojdKpatcQ1QAHej9TkD9Q/QKPf//vsagAA==",
  "sh": "AV0AQAAAADKKQqAT2XwSGJ4cKRjGBFqPLKZksdUuVgi6nlBV2pBdNgPZVq6IxaiPjx62JauCmQ83yVVpw1jq0PP7QzlaxwOdT/Jn3FLdqwLi/cKZZlNHUFbQpV+o/aieyZBxMzz3wvQ45z0OPldCJMvfLexwZHvg4vgCy7w71lZC1EZzVeGbjUpJ1b91vh7dogybw7Ry1h0RTaxy9awxmlbS8UimBtbcO9l6F5zQtgqpyyih3GTMytXwAyQBDU4LUnX//yqAQAA=",
  "sz": "AV0AQAAAADKKQqAXLh4ZVSyQOAtv0ByyM9YKbIi14MIbLmZj9Ue3J+OV0+D78BhiDvI4O99M1Api6i6b2MWpCyyaciov4Xg8AG4oT9KTGk3RP6aPKZ+iN7EZ3v+2Mdi9sKcqTtSMajqlc/HAuLTyr6JEdW7DFK58DCxb32lhIQ7e//KpO1IF7e28hSFDhoyZHJ4gYjfmlG7uvIJMkxVFLd0fHuqhxK19Iajo6XHAwe6HD+6yRhfGMTJLvL+f9LES46HWbqugzII5A/sKilbNH3A+0XmxkN2/BJW/ET8l/lO3g094KbBzg9c9ZTU8pezGSPnY4WXGog515UR8M7T12EFNNHC/4UEYqI8foUrooq8DxQ8jJlowowDaA8OCywkzIWinJxlCapaMI+XfubBn2FriFa+oBRP5Q0ISlAMvfNXNXg5nlw+iy0SXZ9ieOhVJBOsoKH6V+8RzjkD/8/m9QA=="
}
const files = Object.fromEntries(Object.entries(packed).map(([k,v]) => [k, Buffer.from(v, 'base64')]))
const date = '2026-12-21'

test('skip non-trading days and reject pre-close execution before downloading', async () => {
  const read = async (_, parse) => parse([{ jyrq: date, jybz: '1' }])
  assert.equal((await screenDate(Date.parse('2026-12-20T08:00Z'), false, assert.fail)).date, null)
  await assert.rejects(screenDate(Date.parse('2026-12-21T06:59Z'), false, read), /尚未收盘/)
  assert.equal((await screenDate(Date.parse('2026-12-21T08:00Z'), false, read)).date, date)
  await assert.rejects(recentSessions(date, read), /日历/)
})

test('public downloads reject missing, oversized or malformed data', async () => {
  await assert.rejects(downloadArchive('sh', '20261221', async () => new Response('error', { status: 503 })), /503/)
  await assert.rejects(downloadArchive('sh', '20261221', async () => new Response('not data')), /格式/)
  await assert.rejects(downloadArchive('bk', '20261221', async () => new Response(new Uint8Array(600000))), /过大/)
  await assert.rejects(downloadArchive('../', '20261221', assert.fail), /无效/)
})

test('current day always downloads all three markets and never falls back to cached data on failure', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'strength-market-'))
  t.after(() => rm(directory, { force: true, recursive: true }))
  const calls = []
  const download = async (m, d) => { calls.push([m, d]); return files[m] }
  for (let n = 0; n < 2; n++) {
    const read = await dailyHistory([date], directory, { directory, download })
    assert.deepEqual(read('600000')[0], { date, close: 1.01, high: 1.02, low: 0.99, vol: 100000, cash: 102500 })
    assert.equal(read('BK1000')[0].vol, 1000)
    assert.equal(read('920000')[0].cash, 2000)
    assert.equal(read('300000')[0].close, 1.01)
  }
  assert.deepEqual(calls, [...Array(2)].flatMap(() => ['bk','sh','sz'].map(m => [m, '20261221'])))
  const cache = join(directory, date + '.json')
  const before = await readFile(cache)
  const {bars, opens} = JSON.parse(before)
  assert.equal(opens['600000'],1)
  assert.equal(bars['600000'].length,5)
  assert.deepEqual(decodeArchives('20261221',files),bars)
  await assert.rejects(dailyHistory([date], directory, { directory, download: async () => { throw Error('offline') } }), /offline/)
  assert.deepEqual(await readFile(cache), before)
  assert.throws(() => decodeArchives('20261222', files), /解析失败/)
  assert.throws(() => decodeArchives('20261221', { ...files, bk: files.bk.subarray(0, 16) }), /解析失败/)
})

test('coverage checks each exchange separately and de-duplicates members', () => {
  const boards = [{ members: ['600000','000001','920000','600000'] }]
  const read = () => [{ date, close: 1, vol: 50, cash: 50 }]
  assert.deepEqual(checkDownloadedShares(date, boards, read), ['上海 1/1', '深圳 1/1', '北京 1/1'])
  assert.throws(() => checkDownloadedShares(date, boards, x => x.code === '920000' ? [] : read()), /北京/)
})
