const DAY_MS = 24 * 60 * 60 * 1000

// Keep missing weekdays visible, but omit weekends without an actual record.
// Real weekend records, including confirmed zero income, retain their position.
export function chartDatePositions(records: ReadonlyArray<{ date: string }>): number[] {
  const times = records.map((record) => Date.parse(`${record.date}T00:00:00Z`))
  let omitted = 0
  return times.map((time, index) => {
    if (index > 0) {
      for (let day = times[index - 1] + DAY_MS; day < time; day += DAY_MS) {
        const weekday = new Date(day).getUTCDay()
        if (weekday === 0 || weekday === 6) omitted += DAY_MS
      }
    }
    return time - omitted
  })
}
