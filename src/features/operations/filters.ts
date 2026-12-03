import type { OperationsViewFilters } from '../../types'

function localDate(value: Date) {
  return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

export function currentMonthRange() {
  const now = new Date()
  return {
    from: localDate(new Date(now.getFullYear(), now.getMonth(), 1)),
    to: localDate(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
  }
}

/** Filters of the operations history when nothing has been chosen yet: every account, current month. */
export function defaultOperationsFilters(): OperationsViewFilters {
  return { type: 'all', sourceId: 'all', categoryId: 'all', subcategoryId: 'all', ...currentMonthRange() }
}
