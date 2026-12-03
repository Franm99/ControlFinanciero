import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react'
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowRightLeft,
  ArrowUpRight,
  Check,
  Filter,
  LoaderCircle,
  Pencil,
  Rows2,
  Rows3,
  Trash2,
  UserRound,
  X,
} from 'lucide-react'
import { Modal } from '../../components/Modal'
import { CATEGORIES, SELECTABLE_CATEGORIES, TRANSFER_CATEGORY_ID, TRANSFER_SUBCATEGORY_ID } from '../../data/categories'
import { useApp } from '../../hooks/useApp'
import { useBackHandler } from '../../hooks/useBackHandler'
import { isAllowedSource, supportsOperationType, type Operation, type OperationType, type Subcategory, type OperationsViewFilters, type RecurrentFrequency, type RecurrentOperation, type Source } from '../../types'
import { nextOccurrence } from '../../utils/recurrence'
import { currentMonthRange, defaultOperationsFilters } from './filters'

const money = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })
const dateFormatter = new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', year: 'numeric' })
const TYPE_LABELS = { income: 'Ingreso', expense: 'Gasto', transfer: 'Transferencia' }
const nextChargeFormatter = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

function dateValue(value: string) {
  return value.slice(0, 10)
}

function numericId(value: string) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/** Chronological order: effective date, then registration time, then id. */
function compareOperations(a: Operation, b: Operation) {
  return dateValue(a.date).localeCompare(dateValue(b.date))
    || (a.creation_date ?? '').localeCompare(b.creation_date ?? '')
    || numericId(String(a.id)) - numericId(String(b.id))
    || String(a.id).localeCompare(String(b.id))
}

/** Effect of an operation on the balance of one of the accounts it touches. */
function balanceEffect(operation: Operation, sourceId: string) {
  const amount = Number(operation.amount)
  if (operation.type === 'income') return amount
  if (operation.type === 'expense') return -amount
  return String(operation.source_id) === sourceId ? -amount : amount
}

/**
 * Balance of every account right after each operation, keyed by operation id and then account id.
 * It starts from the current balance and undoes operations from the newest to the oldest.
 */
function balancesAfterOperations(operations: Operation[], sources: Source[]) {
  const bySource = new Map<string, Operation[]>()
  for (const operation of operations) {
    const touched = [String(operation.source_id)]
    if (operation.type === 'transfer' && operation.destination_source_id != null) touched.push(String(operation.destination_source_id))
    for (const sourceId of touched) bySource.set(sourceId, [...(bySource.get(sourceId) ?? []), operation])
  }
  const result = new Map<string, Map<string, number>>()
  for (const source of sources) {
    const sourceId = String(source.id)
    const sourceOperations = (bySource.get(sourceId) ?? []).sort((a, b) => compareOperations(b, a))
    let running = Number(source.balance)
    for (const operation of sourceOperations) {
      const operationId = String(operation.id)
      if (!result.has(operationId)) result.set(operationId, new Map())
      // "+ 0" turns a rounded -0 into 0, so it is never shown as "-0,00 €".
      result.get(operationId)!.set(sourceId, Math.round(running * 100) / 100 + 0)
      running -= balanceEffect(operation, sourceId)
    }
  }
  return result
}

function sameFilters(a: OperationsViewFilters, b: OperationsViewFilters) {
  return a.type === b.type && a.sourceId === b.sourceId && a.from === b.from && a.to === b.to
    && a.categoryId === b.categoryId && a.subcategoryId === b.subcategoryId
}

const TYPE_FILTER_LABELS = { all: 'Todos', income: 'Ingresos', expense: 'Gastos', transfer: 'Movimientos' }
/** Separates category and subcategory in the values of the grouped subcategory filter. */
const SUBCATEGORY_VALUE_SEPARATOR = '::'

/** Whether a subcategory can appear on operations of the type chosen in the filter. */
function subcategoryMatchesType(subcategory: Subcategory, type: 'all' | OperationType) {
  if (type === 'all') return true
  if (type === 'transfer') return subcategory.type === 'transfer'
  return subcategory.type === type || subcategory.type === 'both'
}

function categoryName(id: string) {
  return CATEGORIES.find((category) => category.id === id)?.name ?? id
}

function subcategoryName(categoryId: string, subcategoryId?: string) {
  if (!subcategoryId) return 'Sin subcategoría'
  return CATEGORIES.find((category) => category.id === categoryId)
    ?.subcategories.find((subcategory) => subcategory.id === subcategoryId)?.name ?? subcategoryId
}

function OneOffChip() {
  return <span className="shrink-0 rounded-full bg-black/[0.06] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-black/50">puntual</span>
}

function amountColor(operation: Operation) {
  return operation.type === 'income' ? 'text-moss' : operation.type === 'expense' ? 'text-coral' : 'text-blue-700'
}

function amountSign(operation: Operation) {
  return operation.type === 'income' ? '+' : operation.type === 'expense' ? '−' : ''
}

function TypeIcon({ operation, small = false }: { operation: Operation; small?: boolean }) {
  const className = operation.type === 'income'
    ? 'bg-moss/10 text-moss'
    : operation.type === 'expense'
      ? 'bg-coral/10 text-coral'
      : 'bg-blue-50 text-blue-700'
  const size = small ? 17 : 20
  return <span className={`flex shrink-0 items-center justify-center ${small ? 'h-8 w-8 rounded-xl' : 'h-10 w-10 rounded-2xl'} ${className}`}>
    {operation.type === 'income' ? <ArrowDownLeft size={size} /> : operation.type === 'expense' ? <ArrowUpRight size={size} /> : <ArrowRightLeft size={size} />}
  </span>
}

function EditOperationDialog({ operation, onClose }: { operation: Operation; onClose: () => void }) {
  const { updateOperation, createRecurrentOperation, recurrentOperations, sources, userId } = useApp()
  const isTransfer = operation.type === 'transfer'
  const allowedSources = useMemo(
    () => sources.filter((source) => isAllowedSource(source, userId)),
    [sources, userId],
  )
  const [amount, setAmount] = useState(String(operation.amount).replace('.', ','))
  const [sourceId, setSourceId] = useState(String(operation.source_id))
  const [destinationId, setDestinationId] = useState(operation.destination_source_id == null ? '' : String(operation.destination_source_id))

  // A transfer can never end in its own source: pick another destination if they collide.
  useEffect(() => {
    if (!isTransfer || destinationId !== sourceId) return
    setDestinationId(String(sources.find((source) => String(source.id) !== sourceId)?.id ?? ''))
  }, [destinationId, isTransfer, sourceId, sources])
  const [date, setDate] = useState(dateValue(operation.date))
  const [category, setCategory] = useState(operation.category)
  const [subcategory, setSubcategory] = useState(operation.subcategory ?? '')
  const [description, setDescription] = useState(operation.description ?? '')
  const [isOneOff, setIsOneOff] = useState(Boolean(operation.is_one_off))
  const [isRecurring, setIsRecurring] = useState(false)
  const [frequency, setFrequency] = useState<RecurrentFrequency>('monthly')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Set once the operation is saved but its recurrent operation could not be created, so a retry
  // only creates the recurrent operation.
  const [operationSaved, setOperationSaved] = useState(false)

  const recurrentDraft = (numericAmount: number): Omit<RecurrentOperation, 'id'> => ({
    user_id: userId ?? '',
    type: operation.type,
    amount: numericAmount,
    source_id: sourceId,
    destination_source_id: isTransfer ? destinationId : undefined,
    category: isTransfer ? TRANSFER_CATEGORY_ID : category,
    subcategory: isTransfer ? TRANSFER_SUBCATEGORY_ID : subcategory || undefined,
    description: description.trim(),
    frequency,
    // This operation is the first occurrence: it is already registered on its date.
    start_date: date,
    is_active: true,
    last_run_date: date,
  })
  const previewAmount = Number(amount.replace(',', '.'))
  const nextCharge = isRecurring && date ? nextOccurrence({ ...recurrentDraft(previewAmount), id: 'preview' }) : null
  // An active recurrent operation that already looks like this one (it may come from it).
  const similarRecurrent = isRecurring && recurrentOperations.some((item) => (
    item.is_active && !item.end_date && item.type === operation.type
    && String(item.source_id) === sourceId && Math.abs(Number(item.amount) - previewAmount) < 0.005
  ))
  const availableSubcategories = CATEGORIES.find((item) => item.id === category)?.subcategories
    .filter((item) => supportsOperationType(item, operation.type)) ?? []

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const numericAmount = Number(amount.replace(',', '.'))
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) return setError('Introduce una cantidad mayor que cero.')
    if (!allowedSources.some((source) => String(source.id) === sourceId)) return setError('Elige una cuenta válida.')
    if (isTransfer && (!destinationId || destinationId === sourceId)) return setError('Elige una cuenta de destino diferente.')
    setBusy(true)
    setError('')
    try {
      if (!operationSaved) await updateOperation(String(operation.id), {
        amount: numericAmount,
        source_id: sourceId,
        destination_source_id: isTransfer ? destinationId : undefined,
        date: new Date(`${date}T12:00:00`).toISOString(),
        category: isTransfer ? TRANSFER_CATEGORY_ID : category,
        subcategory: isTransfer ? TRANSFER_SUBCATEGORY_ID : subcategory || undefined,
        description: description.trim() || undefined,
        // A recurrent operation is by definition not a one-off.
        is_one_off: isTransfer || isRecurring ? false : isOneOff,
      })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo actualizar la operación.')
      setBusy(false)
      return
    }
    if (isRecurring) {
      try {
        const { last_run_date: _lastRun, ...draft } = recurrentDraft(numericAmount)
        await createRecurrentOperation(draft)
      } catch (reason) {
        setOperationSaved(true)
        setError(`La operación se guardó, pero no se pudo crear la recurrente: ${reason instanceof Error ? reason.message : 'error desconocido'}. Pulsa de nuevo para reintentarlo.`)
        setBusy(false)
        return
      }
    }
    onClose()
  }

  return <Modal onClose={onClose}>
    <div className="mb-5 flex items-center justify-between"><div><p className="text-xs font-bold uppercase tracking-[0.15em] text-moss">Editar</p><h2 className="font-display text-2xl font-extrabold">{TYPE_LABELS[operation.type]}</h2></div><button type="button" onClick={onClose} className="flex h-11 w-11 items-center justify-center rounded-full bg-black/5" aria-label="Cerrar"><X size={21} /></button></div>
    <form onSubmit={submit} className="space-y-4">
      <div><label className="label" htmlFor="edit-amount">Cantidad</label><input id="edit-amount" className="field" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} /></div>
      <div className={isTransfer ? 'grid grid-cols-2 gap-3' : ''}>
        <div><label className="label" htmlFor="edit-source">{isTransfer ? 'Cuenta origen' : 'Cuenta'}</label><select id="edit-source" className="field" value={sourceId} onChange={(event) => setSourceId(event.target.value)}>{allowedSources.map((source) => <option key={source.id} value={String(source.id)}>{source.name}</option>)}</select></div>
        {isTransfer && <div><label className="label" htmlFor="edit-destination">Cuenta destino</label><select id="edit-destination" className="field" value={destinationId} onChange={(event) => setDestinationId(event.target.value)}>{sources.filter((source) => String(source.id) !== sourceId).map((source) => <option key={source.id} value={String(source.id)}>{source.name}</option>)}</select></div>}
      </div>
      <div><label className="label" htmlFor="edit-date">Fecha</label><input id="edit-date" type="date" className="field" required value={date} onChange={(event) => setDate(event.target.value)} /></div>
      {!isTransfer && <div className="grid grid-cols-2 gap-3">
        <div><label className="label" htmlFor="edit-category">Categoría</label><select id="edit-category" className="field" value={category} onChange={(event) => { setCategory(event.target.value); setSubcategory('') }}>{SELECTABLE_CATEGORIES.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
        <div><label className="label" htmlFor="edit-subcategory">Subcategoría</label><select id="edit-subcategory" className="field" disabled={!availableSubcategories.length} value={subcategory} onChange={(event) => setSubcategory(event.target.value)}><option value="">Ninguna</option>{availableSubcategories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
      </div>}
      {!isTransfer && !isRecurring && <div className="rounded-2xl border border-black/[0.08] bg-white p-4">
          <label className="flex cursor-pointer items-center justify-between gap-4" htmlFor="edit-is-one-off">
            <span><span className="block font-semibold">{operation.type === 'expense' ? 'Gasto puntual' : 'Ingreso puntual'}</span><span className="block text-xs text-black/45">No cuenta en la previsión</span></span>
            <span className={`relative h-7 w-12 shrink-0 rounded-full transition ${isOneOff ? 'bg-moss' : 'bg-black/15'}`}>
              <input id="edit-is-one-off" type="checkbox" className="peer sr-only" checked={isOneOff} onChange={(event) => setIsOneOff(event.target.checked)} />
              <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition ${isOneOff ? 'left-6' : 'left-1'}`} />
            </span>
          </label>
      </div>}
      <div><label className="label" htmlFor="edit-description">Descripción</label><input id="edit-description" className="field" value={description} onChange={(event) => setDescription(event.target.value)} /></div>
      <div className="rounded-2xl border border-black/[0.08] bg-white p-4">
        <label className="flex cursor-pointer items-center justify-between gap-4" htmlFor="edit-is-recurring">
          <span><span className="block font-semibold">Hacer la operación recurrente</span><span className="block text-xs text-black/45">Esta operación será el primer cargo</span></span>
          <span className={`relative h-7 w-12 shrink-0 rounded-full transition ${isRecurring ? 'bg-moss' : 'bg-black/15'}`}>
            <input id="edit-is-recurring" type="checkbox" className="peer sr-only" checked={isRecurring} disabled={operationSaved} onChange={(event) => setIsRecurring(event.target.checked)} />
            <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition ${isRecurring ? 'left-6' : 'left-1'}`} />
          </span>
        </label>
        {isRecurring && <div className="mt-4 border-t border-black/[0.06] pt-4">
          <label className="label" htmlFor="edit-frequency">Frecuencia</label>
          <select id="edit-frequency" className="field" value={frequency} onChange={(event) => setFrequency(event.target.value as RecurrentFrequency)}>
            <option value="monthly">Mensual</option>
            <option value="weekly">Semanal</option>
            <option value="yearly">Anual</option>
          </select>
          {nextCharge && <p className="mt-2 text-xs text-black/45">Próximo cargo automático: {nextChargeFormatter.format(nextCharge)}</p>}
          {similarRecurrent && <p className="mt-2 rounded-xl bg-amber-50 p-2.5 text-xs font-semibold text-amber-800">Ya hay una operación recurrente activa con la misma cuenta e importe. Revisa Ajustes para no duplicarla.</p>}
        </div>}
      </div>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-coral">{error}</p>}
      <button disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-ink px-5 py-4 font-bold text-white disabled:opacity-60">{busy ? <LoaderCircle className="animate-spin" size={20} /> : <><Check size={20} /> Guardar cambios</>}</button>
    </form>
  </Modal>
}

export function OperationsView() {
  const {
    operations, sources, users, userId, navigate, deleteOperation, combineOperations,
    operationsFilters, setOperationsFilters, operationsDisplay, setOperationsDisplay,
  } = useApp()
  const monthRange = useMemo(currentMonthRange, [])
  const { type: typeFilter, sourceId: sourceFilter, from, to, categoryId: categoryFilter, subcategoryId: subcategoryFilter } = operationsFilters
  const updateFilters = (changes: Partial<OperationsViewFilters>) => setOperationsFilters((current) => ({ ...current, ...changes }))
  const filtersActive = !sameFilters(operationsFilters, defaultOperationsFilters())
  const detailed = operationsDisplay === 'detailed'
  const [showFilters, setShowFilters] = useState(false)
  const [actionOperation, setActionOperation] = useState<Operation | null>(null)
  const [editOperation, setEditOperation] = useState<Operation | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Operation | null>(null)
  const [confirmCombine, setConfirmCombine] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pressTimer = useRef<number | null>(null)
  const longPressTriggered = useRef(false)

  const allowedSources = useMemo(() => sources.filter((source) => source.owner == null || String(source.owner) === String(userId)), [sources, userId])
  const commonSources = useMemo(() => allowedSources.filter((source) => source.owner == null), [allowedSources])
  const personalSources = useMemo(() => allowedSources.filter((source) => String(source.owner) === String(userId)), [allowedSources, userId])
  const sourceMap = useMemo(() => new Map(sources.map((source) => [String(source.id), source.name])), [sources])
  const userMap = useMemo(() => new Map(users.map((user) => [String(user.id), user.name])), [users])
  const selected = useMemo(() => operations.filter((operation) => selectedIds.has(String(operation.id))), [operations, selectedIds])
  const balancesAfter = useMemo(() => balancesAfterOperations(operations, sources), [operations, sources])
  const balanceAfter = (operation: Operation, sourceId?: string | null) => (
    sourceId == null ? undefined : balancesAfter.get(String(operation.id))?.get(String(sourceId))
  )

  // Subcategories grouped by category, limited to the chosen category and operation type.
  const subcategoryGroups = useMemo(() => CATEGORIES
    .filter((category) => categoryFilter === 'all' || category.id === categoryFilter)
    .map((category) => ({ category, subcategories: category.subcategories.filter((item) => subcategoryMatchesType(item, typeFilter)) }))
    .filter((group) => group.subcategories.length > 0), [categoryFilter, typeFilter])
  const subcategoryValue = subcategoryFilter === 'all' || subcategoryFilter === 'none'
    ? subcategoryFilter
    : `${categoryFilter}${SUBCATEGORY_VALUE_SEPARATOR}${subcategoryFilter}`
  const changeSubcategory = (value: string) => {
    // A subcategory picked from the grouped list also selects its category.
    const [categoryId, subcategoryId] = value.split(SUBCATEGORY_VALUE_SEPARATOR)
    if (subcategoryId === undefined) updateFilters({ subcategoryId: value })
    else updateFilters({ categoryId, subcategoryId })
  }
  const changeType = (type: 'all' | OperationType) => {
    const current = CATEGORIES.find((category) => category.id === categoryFilter)
      ?.subcategories.find((item) => item.id === subcategoryFilter)
    // Drop a chosen subcategory that cannot appear on the new type.
    updateFilters(current && !subcategoryMatchesType(current, type) ? { type, subcategoryId: 'all' } : { type })
  }

  const filtered = useMemo(() => {
    const sourceIds = sourceFilter === 'all'
      ? new Set(allowedSources.map((source) => String(source.id)))
      : sourceFilter === 'common'
        ? new Set(commonSources.map((source) => String(source.id)))
        : sourceFilter === 'personal'
          ? new Set(personalSources.map((source) => String(source.id)))
          : new Set([sourceFilter])
    return operations.filter((operation) => {
      const operationDate = dateValue(operation.date)
      const touchesSource = sourceIds.has(String(operation.source_id))
        || (operation.destination_source_id != null && sourceIds.has(String(operation.destination_source_id)))
      return touchesSource
        && (typeFilter === 'all' || operation.type === typeFilter)
        && (!from || operationDate >= from)
        && (!to || operationDate <= to)
        && (categoryFilter === 'all' || operation.category === categoryFilter)
        && (subcategoryFilter === 'all'
          || (subcategoryFilter === 'none' ? !operation.subcategory : operation.subcategory === subcategoryFilter))
    }).sort((a, b) => compareOperations(b, a))
  }, [allowedSources, categoryFilter, commonSources, from, operations, personalSources, sourceFilter, subcategoryFilter, to, typeFilter])

  const combinationTotal = useMemo(() => selected.reduce((sum, operation) => (
    sum + (operation.type === 'income' ? operation.amount : -operation.amount)
  ), 0), [selected])
  const combinationIsZero = Math.abs(combinationTotal) < 0.005
  const combinationDominant = useMemo(() => {
    if (!selected.length || combinationIsZero) return null
    const resultType = combinationTotal > 0 ? 'income' : 'expense'
    return selected
      .filter((operation) => operation.type === resultType)
      .reduce((largest, operation) => operation.amount > largest.amount ? operation : largest)
  }, [combinationIsZero, combinationTotal, selected])

  const combineError = useMemo(() => {
    if (selected.length < 2) return 'Selecciona al menos dos operaciones.'
    const first = selected[0]
    if (selected.some((operation) => String(operation.created_by) !== String(userId))) return 'Solo puedes combinar tus propias operaciones.'
    if (selected.some((operation) => operation.type === 'transfer')) return 'Las transferencias no se pueden combinar.'
    if (selected.some((operation) => String(operation.source_id) !== String(first.source_id))) return 'Las operaciones deben pertenecer a la misma cuenta.'
    return ''
  }, [selected, userId])

  const selectionMode = selectedIds.size > 0

  // Android back button: close whatever is open before leaving the view.
  useBackHandler(() => {
    if (editOperation) { setEditOperation(null); return true }
    if (deleteTarget) { if (!busy) setDeleteTarget(null); return true }
    if (confirmCombine) { if (!busy) setConfirmCombine(false); return true }
    if (actionOperation) { setActionOperation(null); return true }
    if (selectedIds.size) { setSelectedIds(new Set()); return true }
    return false
  })
  const isOwned = (operation: Operation) => String(operation.created_by) === String(userId)
  const toggleSelection = (operation: Operation) => {
    if (!isOwned(operation)) return
    setActionOperation(null)
    setSelectedIds((current) => {
      const next = new Set(current)
      const id = String(operation.id)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }
  const startPress = (operation: Operation, event: ReactPointerEvent) => {
    if (!isOwned(operation) || event.pointerType === 'mouse' && event.button !== 0) return
    longPressTriggered.current = false
    pressTimer.current = window.setTimeout(() => {
      longPressTriggered.current = true
      toggleSelection(operation)
    }, 550)
  }
  const stopPress = () => {
    if (pressTimer.current != null) window.clearTimeout(pressTimer.current)
    pressTimer.current = null
  }
  const activate = (operation: Operation) => {
    if (longPressTriggered.current) { longPressTriggered.current = false; return }
    if (selectionMode) toggleSelection(operation)
    else setActionOperation(operation)
  }

  const runDelete = async () => {
    if (!deleteTarget) return
    setBusy(true); setError('')
    try {
      await deleteOperation(String(deleteTarget.id))
      setDeleteTarget(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo eliminar la operación.')
    } finally { setBusy(false) }
  }
  const runCombine = async () => {
    if (combineError) return
    setBusy(true); setError('')
    try {
      await combineOperations(selected.map((operation) => String(operation.id)))
      setSelectedIds(new Set()); setConfirmCombine(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudieron combinar las operaciones.')
    } finally { setBusy(false) }
  }

  const rowEvents = (operation: Operation) => ({
    onPointerDown: (event: ReactPointerEvent) => startPress(operation, event),
    onPointerUp: stopPress,
    onPointerCancel: stopPress,
    onPointerLeave: stopPress,
    onClick: () => activate(operation),
    onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
  })

  return <main className="safe-top min-h-screen bg-paper px-4 pb-32 sm:px-5">
    <div className="mx-auto max-w-6xl">
      <header className="flex items-center gap-3 pb-5 pt-1">
        <button type="button" onClick={() => navigate('dashboard')} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white shadow-card" aria-label="Volver al panel"><ArrowLeft size={21} /></button>
        <div className="min-w-0 flex-1"><p className="text-xs font-bold uppercase tracking-[0.18em] text-moss">Historial</p><h1 className="font-display text-3xl font-extrabold">Operaciones</h1></div>
        <button type="button" onClick={() => setOperationsDisplay(detailed ? 'compact' : 'detailed')} className="flex h-11 items-center gap-2 rounded-2xl bg-white px-3.5 text-sm font-bold shadow-card" aria-label={detailed ? 'Cambiar a formato compacto' : 'Cambiar a formato detallado'} title={detailed ? 'Formato detallado' : 'Formato compacto'}>{detailed ? <Rows2 size={18} /> : <Rows3 size={18} />}<span className="hidden sm:inline">{detailed ? 'Detallado' : 'Compacto'}</span></button>
        <button type="button" onClick={() => setShowFilters((current) => !current)} className={`relative flex h-11 items-center gap-2 rounded-2xl px-4 text-sm font-bold ${showFilters ? 'bg-ink text-white' : 'bg-white shadow-card'}`} aria-label="Filtros"><Filter size={18} /><span className="hidden sm:inline">Filtros</span>{filtersActive && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-coral" />}</button>
      </header>

      {showFilters && <section className="card mb-5 grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-3">
        <div><label className="label" htmlFor="filter-type">Tipo</label><select id="filter-type" className="field" value={typeFilter} onChange={(event) => changeType(event.target.value as 'all' | OperationType)}>{(Object.keys(TYPE_FILTER_LABELS) as Array<keyof typeof TYPE_FILTER_LABELS>).map((type) => <option key={type} value={type}>{TYPE_FILTER_LABELS[type]}</option>)}</select></div>
        <div><label className="label" htmlFor="filter-source">Fuente</label><select id="filter-source" className="field" value={sourceFilter} onChange={(event) => updateFilters({ sourceId: event.target.value })}><option value="all">Todas las cuentas</option><option value="common">Cuentas comunes</option><option value="personal">Cuentas personales</option>{allowedSources.map((source) => <option key={source.id} value={String(source.id)}>{source.name}</option>)}</select></div>
        <div><label className="label" htmlFor="filter-from">Desde</label><input id="filter-from" type="date" className="field" value={from} max={to || undefined} onChange={(event) => updateFilters({ from: event.target.value })} /></div>
        <div><label className="label" htmlFor="filter-to">Hasta</label><input id="filter-to" type="date" className="field" value={to} min={from || undefined} onChange={(event) => updateFilters({ to: event.target.value })} /></div>
        <div><label className="label" htmlFor="filter-category">Categoría</label><select id="filter-category" className="field" value={categoryFilter} onChange={(event) => updateFilters({ categoryId: event.target.value, subcategoryId: 'all' })}><option value="all">Todas</option>{CATEGORIES.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div>
        <div><label className="label" htmlFor="filter-subcategory">Subcategoría</label><select id="filter-subcategory" className="field" value={subcategoryValue} onChange={(event) => changeSubcategory(event.target.value)}>
          <option value="all">Todas</option>
          <option value="none">Sin subcategoría</option>
          {subcategoryGroups.map(({ category, subcategories }) => {
            const options = subcategories.map((subcategory) => <option key={`${category.id}-${subcategory.id}`} value={`${category.id}${SUBCATEGORY_VALUE_SEPARATOR}${subcategory.id}`}>{subcategory.name}</option>)
            // With every category listed, the subcategories are grouped under their category name.
            return categoryFilter === 'all' ? <optgroup key={category.id} label={category.name}>{options}</optgroup> : options
          })}
        </select></div>
        {filtersActive && <div className="sm:col-span-2 lg:col-span-3"><button type="button" onClick={() => setOperationsFilters(defaultOperationsFilters())} className="text-sm font-bold text-moss">Restablecer filtros</button></div>}
      </section>}

      <div className="mb-3 flex items-center justify-between px-1 text-sm text-black/45"><span>{filtered.length} {filtered.length === 1 ? 'operación' : 'operaciones'}</span><span>{from === monthRange.from && to === monthRange.to ? 'Mes actual' : 'Periodo personalizado'}</span></div>

      <section className={`md:hidden ${detailed ? 'space-y-3' : 'space-y-2'}`}>
        {filtered.map((operation) => {
          const chosen = selectedIds.has(String(operation.id))
          const isTransfer = operation.type === 'transfer'
          const sourceName = sourceMap.get(String(operation.source_id)) ?? 'Cuenta'
          const destinationName = operation.destination_source_id == null ? undefined : sourceMap.get(String(operation.destination_source_id)) ?? 'Cuenta'
          const sourceBalance = balanceAfter(operation, operation.source_id)
          const destinationBalance = balanceAfter(operation, operation.destination_source_id)
          return <button type="button" key={operation.id} {...rowEvents(operation)} className={`flex w-full touch-manipulation select-none flex-col rounded-[1.25rem] border border-black/[0.06] bg-white text-left shadow-card transition ${detailed ? 'px-4 py-3.5' : 'px-3.5 py-2.5'} ${chosen ? 'border-moss bg-moss/5 ring-2 ring-moss/20' : ''}`}>
            <span className="flex w-full items-center gap-3">
              {selectionMode && isOwned(operation) ? <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 ${chosen ? 'border-moss bg-moss text-white' : 'border-black/15'}`}>{chosen && <Check size={16} />}</span> : <TypeIcon operation={operation} small={!detailed} />}
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="flex min-w-0 flex-1 items-center gap-1.5"><span className="truncate font-bold">{operation.description || subcategoryName(operation.category, operation.subcategory)}</span>{operation.is_one_off && <OneOffChip />}</span>
                  <span className={`shrink-0 font-display text-base font-extrabold tabular-nums ${amountColor(operation)}`}>{amountSign(operation)}{money.format(operation.amount)}</span>
                </span>
                <span className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-black/45">
                  <span className="min-w-0 flex-1 truncate">{dateFormatter.format(new Date(`${dateValue(operation.date)}T12:00:00`))} · {isTransfer ? `${sourceName} → ${destinationName ?? 'Cuenta'}` : sourceName}</span>
                  {detailed && !isTransfer && sourceBalance != null && <span className="shrink-0 tabular-nums">{money.format(sourceBalance)}</span>}
                </span>
                {detailed && <span className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-black/45"><UserRound size={12} className="shrink-0" /><span className="truncate">{userMap.get(String(operation.created_by)) ?? 'Otro usuario'}</span></span>}
              </span>
            </span>
            {detailed && isTransfer && (sourceBalance != null || destinationBalance != null) && <span className="mt-2.5 grid w-full grid-cols-2 gap-3 border-t border-black/[0.06] pt-2 text-xs text-black/45">
              <span className="min-w-0"><span className="block truncate">{sourceName}</span><span className="block font-semibold tabular-nums text-black/60">{sourceBalance == null ? '—' : money.format(sourceBalance)}</span></span>
              <span className="min-w-0 text-right"><span className="block truncate">{destinationName}</span><span className="block font-semibold tabular-nums text-black/60">{destinationBalance == null ? '—' : money.format(destinationBalance)}</span></span>
            </span>}
          </button>
        })}
      </section>

      <section className="card hidden overflow-hidden md:block">
        <table className="w-full border-collapse text-left"><thead><tr className="border-b border-black/[0.06] text-xs uppercase tracking-wider text-black/40"><th className="px-5 py-4">Tipo</th><th className="px-4 py-4">Fecha</th><th className="px-4 py-4">Cuenta</th><th className="px-4 py-4">Categoría</th><th className="px-4 py-4">Descripción</th><th className="px-5 py-4 text-right">Cantidad</th>{detailed && <th className="px-5 py-4 text-right">Saldo</th>}</tr></thead><tbody>{filtered.map((operation) => {
          const chosen = selectedIds.has(String(operation.id))
          const isTransfer = operation.type === 'transfer'
          const sourceBalance = balanceAfter(operation, operation.source_id)
          const destinationBalance = balanceAfter(operation, operation.destination_source_id)
          const cell = detailed ? 'py-4' : 'py-2.5'
          return <tr key={operation.id} {...rowEvents(operation)} className={`cursor-pointer select-none border-b border-black/[0.05] transition last:border-0 hover:bg-black/[0.02] ${chosen ? 'bg-moss/10' : ''}`}><td className={`px-5 ${cell}`}><span className="flex items-center gap-3"><TypeIcon operation={operation} small={!detailed} /><span className="font-semibold">{TYPE_LABELS[operation.type]}</span></span></td><td className={`whitespace-nowrap px-4 ${cell} text-sm`}>{dateFormatter.format(new Date(`${dateValue(operation.date)}T12:00:00`))}</td><td className={`px-4 ${cell} text-sm`}>{sourceMap.get(String(operation.source_id))}{isTransfer && <span className="block text-xs text-black/40">→ {sourceMap.get(String(operation.destination_source_id))}</span>}</td><td className={`px-4 ${cell} text-sm`}>{categoryName(operation.category)}<span className="block text-xs text-black/40">{subcategoryName(operation.category, operation.subcategory)}</span></td><td className={`max-w-[16rem] px-4 ${cell} text-sm`}><span className="flex min-w-0 items-center gap-1.5"><span className="truncate">{operation.description || '—'}</span>{operation.is_one_off && <OneOffChip />}</span></td><td className={`whitespace-nowrap px-5 ${cell} text-right font-display font-extrabold tabular-nums ${amountColor(operation)}`}>{amountSign(operation)}{money.format(operation.amount)}</td>{detailed && <td className={`whitespace-nowrap px-5 ${cell} text-right text-sm tabular-nums text-black/45`}>{sourceBalance == null ? '—' : money.format(sourceBalance)}{isTransfer && <span className="block text-xs">→ {destinationBalance == null ? '—' : money.format(destinationBalance)}</span>}</td>}</tr>
        })}</tbody></table>
      </section>

      {!filtered.length && <div className="card py-16 text-center"><p className="font-display text-lg font-bold">No hay operaciones</p><p className="mt-1 text-sm text-black/40">Prueba a cambiar los filtros seleccionados.</p></div>}
      <p className="mt-4 text-center text-xs text-black/35 md:hidden">Mantén pulsada una operación propia para seleccionar varias.</p>
    </div>

    {selectionMode && <div className="safe-bottom fixed bottom-0 left-0 right-0 z-30 border-t border-black/10 bg-white/95 px-4 pt-3 backdrop-blur-xl"><div className="mx-auto flex max-w-lg items-center gap-3"><button type="button" onClick={() => setSelectedIds(new Set())} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-black/5" aria-label="Cancelar selección"><X size={21} /></button><div className="min-w-0 flex-1"><p className="font-bold">{selectedIds.size} seleccionadas</p>{combineError && <p className="truncate text-xs text-coral">{combineError}</p>}</div><button type="button" disabled={Boolean(combineError)} onClick={() => setConfirmCombine(true)} className="rounded-2xl bg-ink px-5 py-3 font-bold text-white disabled:opacity-35">Combinar</button></div></div>}

    {actionOperation && <Modal onClose={() => setActionOperation(null)}><div className="flex items-start gap-3"><TypeIcon operation={actionOperation} /><div className="min-w-0 flex-1"><p className="text-xs font-bold uppercase tracking-wider text-black/40">{TYPE_LABELS[actionOperation.type]}</p><h2 className="truncate font-display text-2xl font-extrabold">{actionOperation.description || subcategoryName(actionOperation.category, actionOperation.subcategory)}</h2><p className="mt-1 text-sm text-black/45">{dateFormatter.format(new Date(`${dateValue(actionOperation.date)}T12:00:00`))} · {sourceMap.get(String(actionOperation.source_id))}</p></div><button type="button" onClick={() => setActionOperation(null)} className="flex h-10 w-10 items-center justify-center rounded-full bg-black/5"><X size={20} /></button></div><p className={`mt-6 font-display text-4xl font-extrabold ${actionOperation.type === 'income' ? 'text-moss' : actionOperation.type === 'expense' ? 'text-coral' : 'text-blue-700'}`}>{money.format(actionOperation.amount)}</p>{isOwned(actionOperation) ? <div className="mt-6 grid grid-cols-2 gap-3"><button type="button" onClick={() => { setEditOperation(actionOperation); setActionOperation(null) }} className="flex items-center justify-center gap-2 rounded-2xl bg-ink px-4 py-4 font-bold text-white"><Pencil size={19} />Editar</button><button type="button" onClick={() => { setDeleteTarget(actionOperation); setActionOperation(null); setError('') }} className="flex items-center justify-center gap-2 rounded-2xl bg-red-50 px-4 py-4 font-bold text-coral"><Trash2 size={19} />Eliminar</button></div> : <p className="mt-6 rounded-2xl bg-black/[0.04] p-4 text-sm text-black/55">Esta operación pertenece a {userMap.get(String(actionOperation.created_by)) ?? 'otro usuario'} y solo su creador puede modificarla.</p>}</Modal>}
    {editOperation && <EditOperationDialog operation={editOperation} onClose={() => setEditOperation(null)} />}
    {deleteTarget && <Modal onClose={() => !busy && setDeleteTarget(null)}><h2 className="font-display text-2xl font-extrabold">Eliminar operación</h2><p className="mt-3 text-black/60">Se eliminará la operación y se revertirá su efecto sobre el saldo de la cuenta. Esta acción no se puede deshacer.</p>{error && <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm font-semibold text-coral">{error}</p>}<div className="mt-6 grid grid-cols-2 gap-3"><button type="button" disabled={busy} onClick={() => setDeleteTarget(null)} className="rounded-2xl bg-black/5 px-4 py-4 font-bold">Cancelar</button><button type="button" disabled={busy} onClick={runDelete} className="flex items-center justify-center gap-2 rounded-2xl bg-coral px-4 py-4 font-bold text-white disabled:opacity-60">{busy ? <LoaderCircle className="animate-spin" size={20} /> : <Trash2 size={19} />}Eliminar</button></div></Modal>}
    {confirmCombine && <Modal onClose={() => !busy && setConfirmCombine(false)}><h2 className="font-display text-2xl font-extrabold">Combinar {selected.length} operaciones</h2>{combinationIsZero ? <p className="mt-3 text-black/60">Los importes se cancelan entre sí. Las operaciones seleccionadas se eliminarán y no se creará una operación nueva.</p> : <><p className="mt-3 text-black/60">Las operaciones originales se sustituirán por una sola. Se usará la fecha más antigua y la descripción solo se conservará si todas coinciden.</p><div className="mt-4 rounded-2xl bg-white p-4"><p className="text-xs font-bold uppercase tracking-wider text-black/40">Resultado</p><p className={`mt-1 font-display text-2xl font-extrabold ${combinationTotal > 0 ? 'text-moss' : 'text-coral'}`}>{combinationTotal > 0 ? '+' : '−'}{money.format(Math.abs(combinationTotal))}</p>{combinationDominant && <p className="mt-1 text-sm text-black/50">{categoryName(combinationDominant.category)} · {subcategoryName(combinationDominant.category, combinationDominant.subcategory)}</p>}</div></>}{error && <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm font-semibold text-coral">{error}</p>}<div className="mt-6 grid grid-cols-2 gap-3"><button type="button" disabled={busy} onClick={() => setConfirmCombine(false)} className="rounded-2xl bg-black/5 px-4 py-4 font-bold">Cancelar</button><button type="button" disabled={busy || Boolean(combineError)} onClick={runCombine} className="flex items-center justify-center gap-2 rounded-2xl bg-ink px-4 py-4 font-bold text-white disabled:opacity-60">{busy ? <LoaderCircle className="animate-spin" size={20} /> : combinationIsZero ? <Trash2 size={19} /> : <ArrowRightLeft size={19} />}{combinationIsZero ? 'Eliminar seleccionadas' : 'Combinar'}</button></div></Modal>}
  </main>
}
