import { useMemo, useState } from 'react'
import { BarChart3, List, Plus, RefreshCw, Settings, WalletCards } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { CATEGORIES } from '../../data/categories'
import { useApp } from '../../hooks/useApp'
import { ForecastPanel } from './ForecastPanel'
import { MonthlyExpensesPanel } from './MonthlyExpensesPanel'

const COLORS = ['#2f6b4f', '#89aa8d', '#d5a85c', '#5376a6', '#bd6c61', '#8c789d']
const money = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })

export function Dashboard() {
  const { sources, operations, recurrentOperations, householdOperations, householdRecurrentOperations, navigate, userId, refresh, refreshing } = useApp()
  const [sourceFilter, setSourceFilter] = useState('all')

  const allowed_sources = useMemo(
    () => sources.filter((source) => source.owner === userId || source.owner == null),
    [sources, userId],
  )
  const common_sources = useMemo(
    () => sources.filter((source) => source.owner == null),
    [sources],
  )
  const personal_sources = useMemo(
    () => sources.filter((source) => source.owner === userId),
    [sources, userId],
  )

  const total_common = common_sources.reduce((sum, source) => sum + source.balance, 0)
  const pieData_common = common_sources.filter((source) => source.balance > 0).map((source) => ({ name: source.name, value: source.balance }))

  const total_personal = personal_sources.reduce((sum, source) => sum + source.balance, 0)
  const pieData_personal = personal_sources.filter((source) => source.balance > 0).map((source) => ({ name: source.name, value: source.balance }))

  const balanceSections = [
    { title: 'Cuentas comunes', total: total_common, sources: common_sources, pieData: pieData_common },
    { title: 'Cuentas personales', total: total_personal, sources: personal_sources, pieData: pieData_personal },
  ]

  const selectedSourceIds = useMemo(() => {
    const selectedSources = sourceFilter === 'common'
      ? common_sources
      : sourceFilter === 'personal'
        ? personal_sources
        : sourceFilter === 'all'
          ? allowed_sources
          : null
    return new Set(selectedSources?.map((source) => String(source.id)) ?? [sourceFilter])
  }, [allowed_sources, common_sources, personal_sources, sourceFilter])

  const filtered = useMemo(() => operations.filter((operation) => (
    selectedSourceIds.has(String(operation.source_id))
    || (operation.destination_source_id != null
      && selectedSourceIds.has(String(operation.destination_source_id)))
  )), [operations, selectedSourceIds])

  // "Ingresos vs. gastos", "Este mes" and the forecast. With "Todas las cuentas" they cover every
  // account of the household (including the other members' personal accounts, anonymised), so
  // every member sees the same figures. The monthly breakdown by category keeps using `filtered`.
  const householdView = sourceFilter === 'all'
  const chartOperations = useMemo(
    () => householdView ? [...operations, ...householdOperations] : filtered,
    [filtered, householdOperations, householdView, operations],
  )
  const chartRecurrents = useMemo(() => {
    if (!householdView) return recurrentOperations.filter((operation) => selectedSourceIds.has(String(operation.source_id)))
    // Other members' recurrent operations come without description: show their category instead.
    const anonymised = householdRecurrentOperations.map((operation) => ({
      ...operation,
      description: CATEGORIES.find((category) => category.id === operation.category)?.name ?? operation.category,
    }))
    return [...recurrentOperations, ...anonymised]
  }, [householdRecurrentOperations, householdView, recurrentOperations, selectedSourceIds])
  const chartBalance = useMemo(
    () => sources
      .filter((source) => householdView || selectedSourceIds.has(String(source.id)))
      .reduce((sum, source) => sum + Number(source.balance), 0),
    [householdView, selectedSourceIds, sources],
  )
  const historyStart = useMemo(
    () => [...operations, ...householdOperations].reduce<string | null>((first, operation) => {
      const date = operation.date.slice(0, 10)
      return first == null || date < first ? date : first
    }, null),
    [householdOperations, operations],
  )
  const monthly = useMemo(() => {
    const formatter = new Intl.DateTimeFormat('es-ES', { month: 'short' })
    const now = new Date()
    return Array.from({ length: 6 }, (_, index) => {
      // Always day 1 of the month: setMonth() on the 31st overflows into the next month.
      const date = new Date(now.getFullYear(), now.getMonth() - (5 - index), 1)
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
      // Compare the stored "YYYY-MM-DD" directly instead of parsing it as a UTC date.
      const inMonth = chartOperations.filter((operation) => operation.date.slice(0, 7) === key)
      return { month: formatter.format(date).replace('.', ''), Ingresos: inMonth.filter((item) => item.type === 'income').reduce((sum, item) => sum + Number(item.amount), 0), Gastos: inMonth.filter((item) => item.type === 'expense').reduce((sum, item) => sum + Number(item.amount), 0) }
    })
  }, [chartOperations])

  return (
    <main className="safe-top min-h-screen bg-paper px-5 pb-32">
      <div className="mx-auto max-w-4xl">
        <header className="flex items-center justify-between gap-3 pb-7 pt-2"><div><p className="text-xs font-bold uppercase tracking-[0.18em] text-moss">Panel general</p><h1 className="font-display text-3xl font-extrabold">Vuestra casa</h1></div><div className="flex items-center gap-2"><button type="button" onClick={() => void refresh().catch(() => undefined)} disabled={refreshing} className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-moss shadow-card disabled:opacity-60" aria-label="Actualizar datos"><RefreshCw className={refreshing ? 'animate-spin' : ''} size={19} /></button><button type="button" onClick={() => navigate('operations')} className="flex h-11 items-center justify-center gap-2 rounded-2xl bg-sage px-3 font-bold text-moss" aria-label="Ver operaciones"><List size={21} /><span className="hidden sm:inline">Operaciones</span></button></div></header>

        <section className="card grid grid-cols-2 divide-x divide-black/[0.06] overflow-hidden">
          {balanceSections.map(({ title, total, sources: sectionSources, pieData }) => (
            <div key={title} className="min-w-0 px-3 py-5 sm:p-6">
              <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-black/50 sm:text-sm"><WalletCards className="shrink-0" size={18} /> {title}</div>
              <p className="break-words font-display text-2xl font-extrabold tracking-tight sm:text-3xl md:text-4xl">{money.format(total)}</p>
              <p className="mt-2 text-xs text-black/45 sm:text-sm">En {sectionSources.length} fuentes de dinero</p>
              <div className="mt-3 h-36 sm:h-44"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={pieData} dataKey="value" nameKey="name" innerRadius="48%" outerRadius="72%" paddingAngle={3}>{pieData.map((_, index) => <Cell key={index} fill={COLORS[index % COLORS.length]} />)}</Pie><Tooltip formatter={(value) => money.format(Number(value))} /></PieChart></ResponsiveContainer></div>
              <div className="flex flex-wrap gap-x-3 gap-y-2">{pieData.map((item, index) => <div key={item.name} className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold sm:text-xs"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: COLORS[index % COLORS.length] }} /><span className="break-words">{item.name}</span></div>)}</div>
            </div>
          ))}
        </section>

        <section className="mt-5">
          <div className="card p-5">
            <div className="mb-5 flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-extrabold">Ingresos vs. gastos</h2>
                <p className="text-xs text-black/40">Últimos 6 meses{householdView ? ' · toda la casa' : ''}</p>
              </div>
              <select 
                aria-label="Filtrar por fuente" 
                className="rounded-xl border border-black/10 bg-paper px-3 py-2 text-xs font-semibold outline-none" 
                value={sourceFilter} 
                onChange={(e) => setSourceFilter(e.target.value)}
              >
                <option value="all">Todas las cuentas</option>
                <option value="common">Cuentas comunes</option>
                <option value="personal">Cuentas personales</option>
                {allowed_sources
                  .map((source) => 
                <option key={source.id} value={source.id}>{source.name}</option>)
                }
              </select>
              </div>
            <div className="h-64"><ResponsiveContainer width="100%" height="100%"><BarChart data={monthly} barGap={2}><CartesianGrid vertical={false} stroke="#e9e9e2" /><XAxis dataKey="month" axisLine={false} tickLine={false} fontSize={11} /><YAxis hide /><Tooltip formatter={(value) => money.format(Number(value))} cursor={{ fill: '#f7f7f2' }} /><Bar dataKey="Ingresos" fill="#4c8969" radius={[5, 5, 0, 0]} /><Bar dataKey="Gastos" fill="#db6c60" radius={[5, 5, 0, 0]} /></BarChart></ResponsiveContainer></div>
          </div>

        </section>

        <MonthlyExpensesPanel operations={filtered} />

        <ForecastPanel operations={chartOperations} recurrents={chartRecurrents} balance={chartBalance} historyStart={historyStart} />
      </div>

      <nav className="safe-bottom fixed bottom-0 left-0 right-0 z-20 border-t border-black/[0.06] bg-white/90 px-5 pt-3 backdrop-blur-xl"><div className="relative mx-auto flex max-w-lg items-center justify-around"><button className="flex flex-col items-center gap-1 text-[11px] font-bold text-moss"><BarChart3 size={21} />Panel</button><button onClick={() => navigate('selector')} className="-mt-8 flex h-16 w-16 items-center justify-center rounded-full bg-ink text-white shadow-xl" aria-label="Nueva operación"><Plus size={30} /></button><button onClick={() => navigate('settings')} className="flex flex-col items-center gap-1 text-[11px] font-bold text-black/35"><Settings size={21} />Ajustes</button></div></nav>
    </main>
  )
}
