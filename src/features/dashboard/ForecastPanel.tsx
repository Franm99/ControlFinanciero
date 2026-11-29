import { useMemo, useState } from 'react'
import { AlertTriangle, FilterX } from 'lucide-react'
import { CATEGORIES } from '../../data/categories'
import type { Operation, RecurrentOperation } from '../../types'
import { buildForecast } from '../../utils/forecast'

const INCOME = '#2f6b4f'
const EXPENSE = '#bd6c61'
const money = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })
const roundMoney = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const monthName = new Intl.DateTimeFormat('es-ES', { month: 'long' })
const shortMonth = new Intl.DateTimeFormat('es-ES', { month: 'short' })
const shortDate = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'numeric' })
const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)
const categoryName = (id: string) => CATEGORIES.find((category) => category.id === id)?.name ?? id
const signed = (value: number) => `${value >= 0 ? '+' : '−'}${roundMoney.format(Math.abs(value))}`
const historyLabel = (months: number) => {
  const rounded = Math.round(months * 2) / 2
  return `${rounded.toLocaleString('es-ES')} ${rounded === 1 ? 'mes' : 'meses'}`
}

type Props = {
  operations: Operation[]
  recurrents: RecurrentOperation[]
  balance: number
  historyStart: string | null
}

export function ForecastPanel({ operations, recurrents, balance, historyStart }: Props) {
  const forecast = useMemo(
    () => buildForecast({ operations, recurrents, balance, historyStart }),
    [balance, historyStart, operations, recurrents],
  )
  const [selected, setSelected] = useState(0)
  const { current, upcoming } = forecast
  const month = upcoming[Math.min(selected, upcoming.length - 1)]
  const hasHistory = forecast.historyMonths > 0
  const spentShare = current.projectedExpenses > 0 ? Math.min(100, (current.spent / current.projectedExpenses) * 100) : 0
  const chartMax = Math.max(1, ...upcoming.flatMap((item) => [item.income, item.expenses]))

  return (
    <>
      <section className="card mt-5 p-5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-display text-lg font-extrabold">Este mes · {monthName.format(current.month)}</h2>
          <span className="shrink-0 rounded-full bg-black/[0.05] px-2.5 py-1 text-[11px] font-semibold text-black/50">día {current.day} de {current.daysInMonth}</span>
        </div>
        <div className="mt-4 flex h-2.5 overflow-hidden rounded-full bg-black/[0.05]">
          <span style={{ width: `${spentShare}%`, background: EXPENSE }} />
          <span style={{ width: `${100 - spentShare}%`, background: `${EXPENSE}55` }} />
        </div>
        <div className="mt-4 grid grid-cols-3 gap-3">
          <div><p className="text-xs text-black/45">Gastado</p><p className="font-display text-lg font-extrabold">{roundMoney.format(current.spent)}</p></div>
          <div><p className="text-xs text-black/45">Previsto a fin de mes</p><p className="font-display text-lg font-extrabold">{roundMoney.format(current.projectedExpenses)}</p></div>
          <div><p className="text-xs text-black/45">Ahorro previsto</p><p className="font-display text-lg font-extrabold" style={{ color: current.projectedSavings >= 0 ? INCOME : EXPENSE }}>{signed(current.projectedSavings)}</p></div>
        </div>
        <p className="mt-3 text-xs text-black/45">Ingresos registrados: {money.format(current.incomeSoFar)} · previstos: {money.format(current.projectedIncome)}</p>
        {current.missing.map((item) => (
          <p key={`${item.name}-${item.date.getTime()}`} className="mt-2 flex items-start gap-1.5 rounded-xl bg-amber-50 p-2.5 text-xs font-semibold text-amber-800">
            <AlertTriangle className="mt-px shrink-0" size={14} />
            <span>Falta registrar {item.type === 'income' ? 'el ingreso' : 'el pago'} «{item.name}» del {shortDate.format(item.date)} ({money.format(item.amount)}).</span>
          </p>
        ))}
      </section>

      <section className="card mt-5 p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-extrabold">Próximos meses</h2>
            <p className="text-xs text-black/40">{hasHistory ? `Basado en ${historyLabel(forecast.historyMonths)} de historial` : 'Aún no hay historial suficiente: solo se muestran los recurrentes'}</p>
          </div>
          <span className="shrink-0 rounded-full bg-black/[0.05] px-2.5 py-1 text-[11px] font-semibold text-black/50">Ahorro = ingresos − gastos</span>
        </div>

        <div className="mt-4 flex gap-2">
          {upcoming.map((item, index) => {
            const fixedIncome = item.income - item.estimatedIncome
            const fixedExpenses = item.fixedExpenses.reduce((total, fixed) => total + fixed.amount, 0)
            return (
              <button
                key={item.month.getTime()}
                type="button"
                onClick={() => setSelected(index)}
                aria-pressed={index === selected}
                className={`flex flex-1 flex-col items-center rounded-2xl px-1 py-2 transition ${index === selected ? 'bg-black/[0.05]' : ''}`}
              >
                <span className="flex h-36 items-end gap-1.5">
                  {[
                    { total: item.income, fixed: fixedIncome, color: INCOME },
                    { total: item.expenses, fixed: fixedExpenses, color: EXPENSE },
                  ].map((bar) => (
                    <span key={bar.color} className="flex w-6 flex-col-reverse overflow-hidden rounded-t-md" style={{ height: `${(bar.total / chartMax) * 100}%` }}>
                      <span style={{ height: `${bar.total > 0 ? (bar.fixed / bar.total) * 100 : 0}%`, background: bar.color }} />
                      <span className="flex-1" style={{ background: `${bar.color}66` }} />
                    </span>
                  ))}
                </span>
                <span className="mt-1.5 text-xs capitalize">{shortMonth.format(item.month).replace('.', '')}</span>
                <span className="text-xs font-bold" style={{ color: item.savings >= 0 ? INCOME : EXPENSE }}>{signed(item.savings)}</span>
              </button>
            )
          })}
        </div>

        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-black/50">
          {[['Ingreso fijo', INCOME], ['Ingreso estimado', `${INCOME}66`], ['Gasto fijo', EXPENSE], ['Gasto estimado', `${EXPENSE}66`]].map(([label, color]) => (
            <span key={label} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} />{label}</span>
          ))}
        </div>

        {month && <div className="mt-4 border-t border-black/[0.06] pt-4 text-[13px]">
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-display text-base font-extrabold">{capitalize(monthName.format(month.month))}</span>
            <span className="text-xs text-black/45">Saldo previsto: <span className="font-bold text-ink">{roundMoney.format(month.balance)}</span></span>
          </div>

          <p className="mb-1 mt-3 text-xs text-black/45">Ingresos · {money.format(month.income)}</p>
          {month.fixedIncome.map((item) => <Row key={`${item.name}-${item.date.getTime()}`} label={item.name} tag="fijo" value={item.amount} />)}
          {month.estimatedIncome >= 0.5 && <Row label="Otros ingresos" tag="estimado" value={month.estimatedIncome} />}

          <p className="mb-1 mt-3 text-xs text-black/45">Gastos fijos · {money.format(month.fixedExpenses.reduce((total, item) => total + item.amount, 0))}</p>
          {month.fixedExpenses.length ? month.fixedExpenses.map((item) => <Row key={`${item.name}-${item.date.getTime()}`} label={item.name} value={item.amount} />) : <p className="py-1 text-black/35">Sin pagos recurrentes</p>}

          {month.estimatedExpensesByCategory.size > 0 && <>
            <p className="mb-1 mt-3 text-xs text-black/45">Gastos estimados por categoría · {money.format([...month.estimatedExpensesByCategory.values()].reduce((total, value) => total + value, 0))}</p>
            {[...month.estimatedExpensesByCategory].map(([category, value]) => <Row key={category} label={categoryName(category)} value={value} />)}
          </>}
        </div>}

        {forecast.oneOffCount > 0 && (
          <p className="mt-4 flex items-center gap-1.5 text-xs text-black/45">
            <FilterX size={14} className="shrink-0" />
            Excluidos de la estimación: {forecast.oneOffCount} {forecast.oneOffCount === 1 ? 'gasto puntual' : 'gastos puntuales'} · {money.format(forecast.oneOffTotal)}
          </p>
        )}
        <p className="mt-2 text-[11px] text-black/35">Las transferencias entre cuentas no se incluyen en la previsión.</p>
      </section>
    </>
  )
}

function Row({ label, value, tag }: { label: string; value: number; tag?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate">{label}</span>
        {tag && <span className="shrink-0 rounded-full bg-black/[0.05] px-2 py-0.5 text-[10px] font-semibold text-black/50">{tag}</span>}
      </span>
      <span className="shrink-0 font-semibold">{money.format(value)}</span>
    </div>
  )
}
