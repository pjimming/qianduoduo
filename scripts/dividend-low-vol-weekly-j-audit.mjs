import assert from 'node:assert/strict'

// User-supplied backtest fills, oldest first. No account balances or personal trades.
export const referenceTrades = [
  ['2020-09-30', '2020-11-20', 1.287, 1.416, 9.96],
  ['2021-01-22', '2021-03-12', 1.316, 1.420, 7.84],
  ['2021-07-30', '2021-09-10', 1.421, 1.729, 21.60],
  ['2021-11-05', '2022-01-07', 0.742, 0.825, 11.12],
  ['2022-08-05', '2022-09-09', 0.799, 0.894, 11.82],
  ['2022-10-28', '2023-03-03', 0.792, 0.895, 12.94],
  ['2023-06-21', '2023-08-04', 0.906, 0.962, 6.12],
  ['2024-07-26', '2025-03-28', 1.016, 1.112, 9.38],
  ['2025-09-26', '2025-11-07', 1.149, 1.217, 5.85],
  ['2025-12-31', '2026-03-13', 1.176, 1.205, 2.40],
  ['2026-06-26', '2026-07-31', 1.081, 1.204, 11.31],
]

export function auditReferenceTrades(data) {
  const row = data.rows.find(r => r.code === '512890' && r.sample === '2020-01-10')
  assert(row, 'Missing aligned 512890 sample')
  assert.equal(row.fullCost3.rounds.length, referenceTrades.length)
  assert.equal(row.fullCost3.trades.length, referenceTrades.length * 2)
  const records = referenceTrades.map(([buyDate, sellDate, buyPrice, sellPrice, reported], i) => {
    const buy = row.fullCost3.trades[2 * i], sell = row.fullCost3.trades[2 * i + 1]
    assert.deepEqual([buy.side, sell.side, buy.date, sell.date, buy.price, sell.price], ['买入', '卖出', buyDate, sellDate, buyPrice, sellPrice])
    assert(buy.j <= 0 && sell.j >= 100)
    const net = sellPrice / buyPrice * (1 - 0.0003) / (1 + 0.0003) - 1
    assert.equal((100 * net).toFixed(2), reported.toFixed(2))
    assert(Math.abs(net - row.fullCost3.rounds[i].return) < 1e-12)
    return { buyDate, sellDate, buyPrice, sellPrice, buyJ: buy.j, sellJ: sell.j, reported, net }
  })
  const compounded = records.reduce((value, r) => value * (1 + r.net), 1) - 1
  assert(Math.abs(compounded - row.fullCost3.total) < 1e-12)
  return { row, records, compounded }
}
