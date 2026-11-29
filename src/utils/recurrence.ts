import type { RecurrentOperation } from '../types'

/** Parses "YYYY-MM-DD" (or a longer ISO string) as a local calendar date. */
function parseDate(value: string): Date {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number)
  return new Date(year, month - 1, day)
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

function daysBetween(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / 86_400_000)
}

function lastDayOfMonth(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
}

/**
 * Same rules as public.process_recurrent_operations():
 * - weekly: every 7 days from start_date
 * - monthly: same day as start_date, or the last day of shorter months
 * - yearly: same month and day (29 Feb -> 28 Feb on non-leap years)
 */
function isDue(operation: RecurrentOperation, date: Date, start: Date): boolean {
  const day = Math.min(start.getDate(), lastDayOfMonth(date))
  if (operation.frequency === 'weekly') return daysBetween(start, date) % 7 === 0
  if (operation.frequency === 'monthly') return date.getDate() === day
  if (operation.frequency === 'yearly') return date.getMonth() === start.getMonth() && date.getDate() === day
  return false
}

/** Next date on which the database will register this recurrent operation, or null. */
export function nextOccurrence(operation: RecurrentOperation, today = new Date()): Date | null {
  const start = parseDate(operation.start_date)
  const todayDate = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  // The app registers the first occurrence itself, so the database starts the day after start_date,
  // and never repeats a day it has already registered. The nightly job runs at 00:05 UTC, so by the
  // time anyone looks at the app today's run is already over: the earliest possible date is tomorrow.
  const candidates = [addDays(start, 1), addDays(todayDate, 1)]
  if (operation.last_run_date) candidates.push(addDays(parseDate(operation.last_run_date), 1))
  let date = candidates.reduce((latest, candidate) => (candidate > latest ? candidate : latest))

  for (let i = 0; i < 400; i += 1) {
    if (isDue(operation, date, start)) return date
    date = addDays(date, 1)
  }
  return null
}

/**
 * Dates between `from` and `to` (both inclusive) on which this recurrent operation happens.
 * `includeStart`: whether start_date itself counts (the app registers it when the operation is
 * created, so it counts for history but not for future projections).
 */
export function occurrencesBetween(
  operation: RecurrentOperation,
  from: Date,
  to: Date,
  includeStart: boolean,
): Date[] {
  const start = parseDate(operation.start_date)
  const first = includeStart ? start : addDays(start, 1)
  let date = from > first ? new Date(from.getFullYear(), from.getMonth(), from.getDate()) : first
  const result: Date[] = []
  while (date <= to) {
    if (isDue(operation, date, start)) result.push(date)
    date = addDays(date, 1)
  }
  return result
}
