import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { CATEGORIES } from '../../data/categories'
import type { Operation } from '../../types'

/** One fixed colour per category (same palette as the rest of the dashboard). */
const CATEGORY_COLORS = ['#2f6b4f', '#5376a6', '#8c789d', '#bd6c61', '#d5a85c', '#89aa8d']
const UNKNOWN_COLOR = '#9a9a94'
const NO_SUBCATEGORY = ''

const money = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })
const monthFormatter = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' })

/** "YYYY-MM" of a date string, without going through timezones. */
const monthKey = (date: string) => date.slice(0, 7)

function currentMonthKey() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

function monthLabel(key: string) {
  const [year, month] = key.split('-').map(Number)
  const label = monthFormatter.format(new Date(year, month - 1, 1))
  return label.charAt(0).toUpperCase() + label.slice(1)
}

/** Lighter tints of the category colour for its subcategories (index 0 = full colour). */
function shade(hex: string, index: number, count: number) {
  const ratio = count <= 1 ? 0 : (index / (count - 1)) * 0.65
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16)
    return Math.round(value + (255 - value) * ratio).toString(16).padStart(2, '0')
  }
  return `#${channel(1)}${channel(3)}${channel(5)}`
}

type SubcategoryTotal = { id: string; name: string; total: number; color: string }
type CategoryTotal = { id: string; name: string; total: number; color: string; subcategories: SubcategoryTotal[] }

export function MonthlyExpensesPanel({ operations }: { operations: Operation[] }) {
  const expenses = useMemo(() => operations.filter((operation) => operation.type === 'expense'), [operations])
  const [selectedMonth, setSelectedMonth] = useState(currentMonthKey)
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())

  // Months with registered expenses, plus the current one, newest first.
  const months = useMemo(() => {
    const keys = new Set(expenses.map((operation) => monthKey(operation.date)))
    keys.add(currentMonthKey())
    return [...keys].sort((a, b) => b.localeCompare(a))
  }, [expenses])
  const month = months.includes(selectedMonth) ? selectedMonth : currentMonthKey()

  const monthExpenses = useMemo(
    () => expenses.filter((operation) => monthKey(operation.date) === month),
    [expenses, month],
  )

  const categories = useMemo<CategoryTotal[]>(() => {
    const byCategory = new Map<string, Map<string, number>>()
    for (const operation of monthExpenses) {
      const subcategories = byCategory.get(operation.category) ?? new Map<string, number>()
      const subcategoryId = operation.subcategory || NO_SUBCATEGORY
      subcategories.set(subcategoryId, (subcategories.get(subcategoryId) ?? 0) + Number(operation.amount))
      byCategory.set(operation.category, subcategories)
    }

    return [...byCategory.entries()].map(([categoryId, subcategoryTotals]) => {
      const categoryIndex = CATEGORIES.findIndex((category) => category.id === categoryId)
      const definition = CATEGORIES[categoryIndex]
      const color = categoryIndex >= 0 ? CATEGORY_COLORS[categoryIndex % CATEGORY_COLORS.length] : UNKNOWN_COLOR
      const sorted = [...subcategoryTotals.entries()].sort((a, b) => b[1] - a[1])
      return {
        id: categoryId,
        name: definition?.name ?? categoryId,
        color,
        total: sorted.reduce((sum, [, total]) => sum + total, 0),
        subcategories: sorted.map(([id, total], index) => ({
          id,
          total,
          name: id === NO_SUBCATEGORY
            ? 'Sin subcategoría'
            : definition?.subcategories.find((subcategory) => subcategory.id === id)?.name ?? id,
          color: shade(color, index, sorted.length),
        })),
      }
    }).sort((a, b) => b.total - a.total)
  }, [monthExpenses])

  const total = categories.reduce((sum, category) => sum + category.total, 0)
  const percent = (value: number, of: number) => (of > 0 ? Math.round((value / of) * 100) : 0)

  const toggle = (id: string) => setExpanded((current) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })

  return (
    <section className="card mt-5 p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-extrabold">Gastos del mes</h2>
          <p className="text-xs text-black/40">Según el filtro de cuentas</p>
        </div>
        <select
          aria-label="Mes"
          className="rounded-xl border border-black/10 bg-paper px-3 py-2 text-xs font-semibold outline-none"
          value={month}
          onChange={(event) => setSelectedMonth(event.target.value)}
        >
          {months.map((key) => <option key={key} value={key}>{monthLabel(key)}</option>)}
        </select>
      </div>

      {categories.length ? <>
        <div className="mb-3 flex items-baseline gap-2">
          <span className="font-display text-2xl font-extrabold tracking-tight">{money.format(total)}</span>
          <span className="text-xs text-black/45">en {monthExpenses.length} {monthExpenses.length === 1 ? 'gasto' : 'gastos'}</span>
        </div>

        <div className="divide-y divide-black/[0.06]">
          {categories.map((category) => {
            const isOpen = expanded.has(category.id)
            const largest = category.subcategories[0]?.total ?? 0
            return (
              <div key={category.id} className="py-3">
                <button
                  type="button"
                  onClick={() => toggle(category.id)}
                  aria-expanded={isOpen}
                  className="w-full text-left"
                >
                  <span className="flex items-center justify-between gap-3 text-sm">
                    <span className="flex min-w-0 items-center gap-1.5 font-bold">
                      {isOpen ? <ChevronDown className="shrink-0 text-black/40" size={16} /> : <ChevronRight className="shrink-0 text-black/40" size={16} />}
                      <span className="truncate">{category.name}</span>
                    </span>
                    <span className="shrink-0 font-semibold">
                      {money.format(category.total)}
                      <span className="ml-1 text-xs font-medium text-black/40">· {percent(category.total, total)}%</span>
                    </span>
                  </span>
                  <span className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-black/[0.05]">
                    {category.subcategories.map((subcategory) => (
                      <span
                        key={subcategory.id}
                        title={`${subcategory.name}: ${money.format(subcategory.total)}`}
                        style={{ width: `${(subcategory.total / category.total) * 100}%`, background: subcategory.color }}
                      />
                    ))}
                  </span>
                </button>

                {isOpen && (
                  <ul className="mt-3 space-y-2 pl-1">
                    {category.subcategories.map((subcategory) => (
                      <li key={subcategory.id} className="grid grid-cols-[minmax(0,1fr)_auto_2.75rem] items-center gap-2 text-[13px]">
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5">
                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: subcategory.color }} />
                            <span className="truncate">{subcategory.name}</span>
                          </span>
                          <span className="mt-1 block h-1 overflow-hidden rounded-full bg-black/[0.05]">
                            <span className="block h-full rounded-full" style={{ width: `${largest > 0 ? (subcategory.total / largest) * 100 : 0}%`, background: subcategory.color }} />
                          </span>
                        </span>
                        <span className="text-right font-semibold">{money.format(subcategory.total)}</span>
                        <span className="text-right text-black/40">{percent(subcategory.total, category.total)}%</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
        </div>
      </> : (
        <div className="flex h-40 items-center justify-center text-center text-sm text-black/35">
          No hay gastos en {monthLabel(month).toLowerCase()}<br />para las cuentas seleccionadas
        </div>
      )}
    </section>
  )
}
