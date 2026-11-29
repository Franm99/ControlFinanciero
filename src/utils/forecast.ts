import type { Operation, RecurrentOperation } from '../types'
import { occurrencesBetween } from './recurrence'

/** How many past months (at most) feed the estimation of variable amounts. */
const HISTORY_MONTHS = 6
/** Months with fewer covered days than this are ignored (too little data to extrapolate). */
const MIN_COVERED_DAYS = 10
/** From this many months of history on, the median replaces the mean. */
const MEDIAN_FROM = 3

export interface FixedItem { name: string; amount: number; date: Date }
export interface MissingRecurrent { name: string; amount: number; date: Date; type: 'income' | 'expense' }

export interface MonthForecast {
  /** First day of the month. */
  month: Date
  fixedIncome: FixedItem[]
  estimatedIncome: number
  fixedExpenses: FixedItem[]
  estimatedExpensesByCategory: Map<string, number>
  income: number
  expenses: number
  savings: number
  /** Total balance of the selected accounts at the end of the month. */
  balance: number
}

export interface CurrentMonthForecast {
  month: Date
  day: number
  daysInMonth: number
  spent: number
  projectedExpenses: number
  incomeSoFar: number
  projectedIncome: number
  projectedSavings: number
  missing: MissingRecurrent[]
}

export interface Forecast {
  /** Months of history used, e.g. 1.5 (0 means there is nothing to estimate from). */
  historyMonths: number
  current: CurrentMonthForecast
  upcoming: MonthForecast[]
  oneOffCount: number
  oneOffTotal: number
}

export interface ForecastInput {
  /** Operations of the selected accounts. */
  operations: Operation[]
  /** Recurrent operations of the selected accounts. */
  recurrents: RecurrentOperation[]
  /** Current total balance of the selected accounts. */
  balance: number
  /** "YYYY-MM-DD" of the first operation ever registered (start of the history). */
  historyStart: string | null
  monthsAhead?: number
  today?: Date
}

const day = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate())
const addDays = (value: Date, days: number) => new Date(value.getFullYear(), value.getMonth(), value.getDate() + days)
const monthStart = (value: Date) => new Date(value.getFullYear(), value.getMonth(), 1)
const monthEnd = (value: Date) => new Date(value.getFullYear(), value.getMonth() + 1, 0)
const daysBetweenInclusive = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1
const toKey = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
const parseDate = (value: string) => {
  const [y, m, d] = value.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d)
}
const amountOf = (value: number | string) => Number(value) || 0
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

function estimate(values: number[]): number {
  if (!values.length) return 0
  if (values.length < MEDIAN_FROM) return sum(values) / values.length
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function inRange(operation: Operation, from: Date, to: Date) {
  const key = operation.date.slice(0, 10)
  return key >= toKey(from) && key <= toKey(to)
}

function matchesRecurrent(operation: Operation, recurrent: RecurrentOperation) {
  return operation.type === recurrent.type
    && String(operation.source_id) === String(recurrent.source_id)
    && Math.abs(amountOf(operation.amount) - amountOf(recurrent.amount)) < 0.005
}

function fixedItems(recurrents: RecurrentOperation[], type: 'income' | 'expense', from: Date, to: Date): FixedItem[] {
  return recurrents
    .filter((recurrent) => recurrent.is_active && recurrent.type === type)
    .flatMap((recurrent) => occurrencesBetween(recurrent, from, to, false).map((date) => ({
      name: recurrent.description || recurrent.category,
      amount: amountOf(recurrent.amount),
      date,
    })))
    .sort((a, b) => a.date.getTime() - b.date.getTime())
}

export function buildForecast({
  operations, recurrents, balance, historyStart, monthsAhead = 3, today = new Date(),
}: ForecastInput): Forecast {
  const todayDate = day(today)
  const currentStart = monthStart(todayDate)
  const currentEnd = monthEnd(todayDate)
  const usable = operations.filter((operation) => operation.type !== 'transfer' && !operation.is_one_off)

  // ---------- 1. History: variable amounts per month, extrapolated to a full month ----------
  const expenseSamples = new Map<string, number[]>()
  const incomeSamples: number[] = []
  let historyMonths = 0

  if (historyStart) {
    const firstDay = parseDate(historyStart)
    const months: Date[] = []
    for (let month = monthStart(firstDay); month <= currentStart; month = new Date(month.getFullYear(), month.getMonth() + 1, 1)) {
      months.push(month)
    }
    const categories = new Set(usable.filter((operation) => operation.type === 'expense').map((operation) => operation.category))
    recurrents.filter((recurrent) => recurrent.type === 'expense').forEach((recurrent) => categories.add(recurrent.category))

    for (const month of months.slice(-HISTORY_MONTHS)) {
      const from = firstDay > month ? firstDay : month
      const to = month.getTime() === currentStart.getTime() ? todayDate : monthEnd(month)
      const covered = daysBetweenInclusive(from, to)
      if (covered < MIN_COVERED_DAYS) continue
      const daysInMonth = monthEnd(month).getDate()
      const factor = daysInMonth / covered
      historyMonths += covered / daysInMonth

      const monthOperations = usable.filter((operation) => inRange(operation, from, to))
      // Recurrent amounts registered in this period are fixed, not variable: take them out.
      // Only occurrences that really have a matching operation count (a failed or missing
      // one was never registered, so there is nothing to remove).
      const recurrentTotal = (type: 'income' | 'expense', category?: string) => sum(recurrents
        .filter((recurrent) => recurrent.type === type && (category == null || recurrent.category === category))
        .map((recurrent) => {
          const due = occurrencesBetween(recurrent, from, to, true).length
          const registered = monthOperations.filter((operation) => matchesRecurrent(operation, recurrent)).length
          return Math.min(due, registered) * amountOf(recurrent.amount)
        }))

      for (const category of categories) {
        const registered = sum(monthOperations
          .filter((operation) => operation.type === 'expense' && operation.category === category)
          .map((operation) => amountOf(operation.amount)))
        const variable = Math.max(0, registered - recurrentTotal('expense', category)) * factor
        expenseSamples.set(category, [...(expenseSamples.get(category) ?? []), variable])
      }

      const registeredIncome = sum(monthOperations.filter((operation) => operation.type === 'income').map((operation) => amountOf(operation.amount)))
      incomeSamples.push(Math.max(0, registeredIncome - recurrentTotal('income')) * factor)
    }
  }

  const estimatedExpensesByCategory = new Map(
    [...expenseSamples.entries()]
      .map(([category, values]) => [category, estimate(values)] as const)
      .filter(([, value]) => value >= 0.5)
      .sort((a, b) => b[1] - a[1]),
  )
  const estimatedExpenses = sum([...estimatedExpensesByCategory.values()])
  const estimatedIncome = estimate(incomeSamples)

  // ---------- 2. Current month ----------
  const daysInMonth = currentEnd.getDate()
  const remainingShare = (daysInMonth - todayDate.getDate()) / daysInMonth
  const thisMonth = operations.filter((operation) => operation.type !== 'transfer' && inRange(operation, currentStart, todayDate))
  const spent = sum(thisMonth.filter((operation) => operation.type === 'expense').map((operation) => amountOf(operation.amount)))
  const incomeSoFar = sum(thisMonth.filter((operation) => operation.type === 'income').map((operation) => amountOf(operation.amount)))
  const tomorrow = addDays(todayDate, 1)
  const remainingFixedExpenses = sum(fixedItems(recurrents, 'expense', tomorrow, currentEnd).map((item) => item.amount))
  const remainingFixedIncome = sum(fixedItems(recurrents, 'income', tomorrow, currentEnd).map((item) => item.amount))
  const projectedExpenses = spent + remainingFixedExpenses + estimatedExpenses * remainingShare
  const projectedIncome = incomeSoFar + remainingFixedIncome + estimatedIncome * remainingShare

  // Recurrent operations that were due this month but have no matching operation.
  const missing: MissingRecurrent[] = recurrents
    .filter((recurrent) => recurrent.is_active && recurrent.type !== 'transfer')
    .flatMap((recurrent) => occurrencesBetween(recurrent, currentStart, todayDate, true)
      .filter(() => !thisMonth.some((operation) => matchesRecurrent(operation, recurrent)))
      .map((date) => ({
        name: recurrent.description || recurrent.category,
        amount: amountOf(recurrent.amount),
        date,
        type: recurrent.type as 'income' | 'expense',
      })))

  // ---------- 3. Upcoming months ----------
  let runningBalance = balance + (projectedIncome - incomeSoFar) - (projectedExpenses - spent)
  const upcoming: MonthForecast[] = Array.from({ length: monthsAhead }, (_, index) => {
    const month = new Date(currentStart.getFullYear(), currentStart.getMonth() + index + 1, 1)
    const fixedIncome = fixedItems(recurrents, 'income', month, monthEnd(month))
    const fixedExpenses = fixedItems(recurrents, 'expense', month, monthEnd(month))
    const income = sum(fixedIncome.map((item) => item.amount)) + estimatedIncome
    const expenses = sum(fixedExpenses.map((item) => item.amount)) + estimatedExpenses
    runningBalance += income - expenses
    return {
      month,
      fixedIncome,
      estimatedIncome,
      fixedExpenses,
      estimatedExpensesByCategory,
      income,
      expenses,
      savings: income - expenses,
      balance: runningBalance,
    }
  })

  const oneOffs = operations.filter((operation) => operation.is_one_off && operation.type === 'expense')

  return {
    historyMonths,
    current: {
      month: currentStart,
      day: todayDate.getDate(),
      daysInMonth,
      spent,
      projectedExpenses,
      incomeSoFar,
      projectedIncome,
      projectedSavings: projectedIncome - projectedExpenses,
      missing,
    },
    upcoming,
    oneOffCount: oneOffs.length,
    oneOffTotal: sum(oneOffs.map((operation) => amountOf(operation.amount))),
  }
}
